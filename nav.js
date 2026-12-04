// Nawigacja: adresy zapytań, odczyt odpowiedzi, polskie wskazówki i postęp
// na trasie — bez dostępu do DOM.
(function (root) {
  'use strict';

  const SEARCH = 'https://photon.komoot.io/api/';
  const ROUTER = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/';
  const SECTION_RADIUS_M = 60;   // tak blisko trasy muszą być oba punkty odcinka
  const SECTION_ANGLE = 60;
  const PASSED_M = 15;           // po tylu metrach za manewrem pokazujemy następny
  const WINDOW_BACK_M = 150;     // najpierw szukamy w pobliżu poprzedniego miejsca
  const WINDOW_AHEAD_M = 2000;
  const LOST_M = 60;
  const MIN_ROUTE_M = 20;

  const RAD = Math.PI / 180;
  const METERS_LAT = RAD * 6371000;

  const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

  // Położenie podajemy z dokładnością ok. 1 km — do ustawienia podpowiedzi wystarcza
  function searchUrl(text, near) {
    const params = new URLSearchParams({ q: text, limit: '6', lang: 'default' });
    if (near) {
      params.set('lat', near.lat.toFixed(2));
      params.set('lon', near.lon.toFixed(2));
    }
    return SEARCH + '?' + params;
  }

  function places(data) {
    return (Array.isArray(data?.features) ? data.features : []).map((feature) => {
      const p = feature.properties || {};
      const [lon, lat] = feature.geometry?.coordinates || [];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      const street = [p.street || (p.housenumber ? p.city : ''), p.housenumber].filter(Boolean).join(' ');
      const name = p.name || street || p.city || 'Miejsce';
      const details = [p.name ? street : '', p.district, p.city, p.state, p.country === 'Polska' ? '' : p.country]
        .filter((part, i, all) => part && part !== name && all.indexOf(part) === i);
      return { name, details: details.join(', '), lat, lon };
    }).filter(Boolean)
      // Ta sama ulica bywa w danych kilka razy — pokazujemy ją raz
      .filter((item, i, all) => all.findIndex((o) => o.name === item.name && o.details === item.details) === i);
  }

  // course: kierunek jazdy, żeby trasa nie zaczynała się od zawracania
  function routeUrl(from, to, course) {
    const point = (p) => p.lon.toFixed(5) + ',' + p.lat.toFixed(5);
    return ROUTER + point(from) + ';' + point(to) + '?overview=full&geometries=geojson&steps=true' +
      (Number.isFinite(course) ? '&bearings=' + Math.round(course) % 360 + ',60;' : '');
  }

  const SIDES = {
    right: 'w prawo', 'slight right': 'lekko w prawo', 'sharp right': 'ostro w prawo',
    left: 'w lewo', 'slight left': 'lekko w lewo', 'sharp left': 'ostro w lewo',
  };
  const ARROWS = {
    right: '→', 'slight right': '↗', 'sharp right': '↘',
    left: '←', 'slight left': '↖', 'sharp left': '↙', straight: '↑', uturn: '↶',
  };

  // { arrow, text } albo null, gdy nie ma czego zapowiadać
  function instruction(step) {
    const { type, modifier, exit } = step.maneuver || {};
    const road = step.name || step.ref || '';
    const side = SIDES[modifier];
    const hand = /left/.test(modifier) ? 'lewej' : 'prawej';
    const say = (text, arrow = ARROWS[modifier] || '↑') => ({ arrow, text: road ? text + ' — ' + road : text });

    if (type === 'arrive') return { arrow: '⚑', text: 'Cel podróży' };
    if (['depart', 'notification', 'exit roundabout', 'exit rotary'].includes(type)) return null;
    if (type === 'roundabout' || type === 'rotary') {
      return say(exit ? 'Na rondzie zjazd nr ' + exit : 'Wjedź na rondo', '↺');
    }
    if (modifier === 'uturn') return say('Zawróć');
    if (type === 'merge') return say('Włącz się do ruchu');
    // Bez wyraźnej strony (np. "straight") nie zgadujemy, po której jest zjazd
    const sided = /left|right/.test(modifier);
    if (type === 'fork') return sided ? say('Trzymaj się ' + hand + ' strony') : say('Na rozwidleniu jedź prosto');
    if (type === 'off ramp') return say(sided ? 'Zjedź z drogi po ' + hand + ' stronie' : 'Zjedź z drogi');
    if (type === 'on ramp') return say('Wjedź na łącznicę' + (side ? ' ' + side : ''));
    if (type === 'end of road' && side) return say('Na końcu drogi skręć ' + side);
    if (side) return say('Skręć ' + side);
    // Jazda prosto bez zmiany drogi nie wymaga zapowiedzi
    return type === 'new name' || type === 'continue' ? null : say('Jedź prosto');
  }

  // Kąt zjazdu względem wjazdu: od wjazdu przeciwnie do ruchu wskazówek (0–360).
  // heading: kierunek jazdy przy wjeździe, bearing: kierunek drogi wyjazdowej
  const ringAngle = (heading, bearing) => (((180 - (bearing - heading)) % 360) + 360) % 360;

  // Mijane i wybrany zjazd ronda z danych serwera albo null, gdy geometrii brakuje.
  // Serwer podaje skrzyżowania tylko do wybranego zjazdu, więc dalszych nie znamy.
  function roundaboutRing(step, exitStep) {
    const { exit, bearing_before: heading } = step.maneuver || {};
    const bearing = exitStep?.maneuver?.bearing_after;
    if (!(exit >= 1) || !Number.isFinite(heading) || !Number.isFinite(bearing)) return null;
    const skipped = [];
    for (const junction of (step.intersections || []).slice(1)) {
      junction.bearings.forEach((b, i) => {
        // Droga, którą można zjechać, inna niż pierścień
        if (junction.entry?.[i] && i !== junction.in && i !== junction.out) skipped.push(ringAngle(heading, b));
      });
    }
    // Brak któregoś z mijanych zjazdów to niepełna geometria
    if (skipped.length !== exit - 1) return null;
    return {
      n: exit,
      skipped: skipped.sort((a, b) => a - b).map(Math.round),
      chosen: Math.round(ringAngle(heading, bearing)),
    };
  }

  // Długości liczone od początku trasy do każdego jej punktu
  function measure(points) {
    const along = [0];
    for (let i = 1; i < points.length; i++) {
      const [lat1, lon1] = points[i - 1];
      const [lat2, lon2] = points[i];
      along.push(along[i - 1] + Math.hypot((lat2 - lat1) * METERS_LAT,
        (lon2 - lon1) * METERS_LAT * Math.cos(lat1 * RAD)));
    }
    return along;
  }

  // Zwraca trasę w postaci używanej przez aplikację albo null
  function route(data, destination) {
    const found = data?.code === 'Ok' && data.routes?.[0];
    const coordinates = found?.geometry?.coordinates;
    if (!coordinates || coordinates.length < 2) return null;
    const points = coordinates.map(([lon, lat]) => [lat, lon]);
    const length = measure(points)[points.length - 1];
    // Cel tam, gdzie stoimy, to nie trasa
    if (length < MIN_ROUTE_M) return null;
    const steps = found.legs.flatMap((leg) => leg.steps);
    // Długości kroków skalujemy do długości liczonej z punktów trasy
    const scale = found.distance > 0 ? length / found.distance : 1;
    let at = 0;
    let time = 0;
    const maneuvers = [];
    for (const [index, step] of steps.entries()) {
      const text = instruction(step);
      const ring = ['roundabout', 'rotary'].includes(step.maneuver?.type)
        ? roundaboutRing(step, steps[index + 1]) : null;
      if (text) maneuvers.push({ ...text, ...(ring && { ring }), at: Math.round(at * scale), time: Math.round(time) });
      at += step.distance;
      time += step.duration;
    }
    return {
      destination, points, maneuvers,
      distanceM: Math.round(length),
      seconds: Math.round(found.duration),
    };
  }

  // Najbliższe miejsce trasy: { along, off, direction }
  function project(points, along, fix, from = 0, to = Infinity) {
    const scale = Math.cos(fix.lat * RAD) * METERS_LAT;
    let best = null;
    for (let i = 0; i + 1 < points.length; i++) {
      if (along[i + 1] < from || along[i] > to) continue;
      const ax = (points[i][1] - fix.lon) * scale;
      const ay = (points[i][0] - fix.lat) * METERS_LAT;
      const dx = (points[i + 1][1] - fix.lon) * scale - ax;
      const dy = (points[i + 1][0] - fix.lat) * METERS_LAT - ay;
      const length2 = dx * dx + dy * dy;
      // Powtórzony punkt trasy to odcinek o zerowej długości — liczy się jako punkt
      const k = length2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2)) : 0;
      const off = Math.hypot(ax + k * dx, ay + k * dy);
      if (!best || off < best.off) {
        best = {
          off,
          along: along[i] + k * (along[i + 1] - along[i]),
          direction: (Math.atan2(dx, dy) / RAD + 360) % 360,
        };
      }
    }
    return best;
  }

  // previous: ostatnie miejsce na trasie (m); dzięki niemu pętle nie mylą postępu
  function progress(trip, along, fix, previous) {
    let place = Number.isFinite(previous)
      ? project(trip.points, along, fix, previous - WINDOW_BACK_M, previous + WINDOW_AHEAD_M)
      : null;
    if (!place || place.off > LOST_M) place = project(trip.points, along, fix);
    const total = along[along.length - 1];
    const next = trip.maneuvers.find((m) => m.at > place.along - PASSED_M) ||
      trip.maneuvers[trip.maneuvers.length - 1];
    // Czas do celu: czas kroków przed nami i proporcjonalna część bieżącego
    let i = trip.maneuvers.indexOf(next);
    const before = i > 0 ? trip.maneuvers[i - 1] : { at: 0, time: 0 };
    const part = next.at > before.at ? Math.min(1, Math.max(0, (next.at - place.along) / (next.at - before.at))) : 0;
    const seconds = trip.seconds - next.time + part * (next.time - before.time);
    return {
      along: place.along,
      off: place.off,
      remainingM: Math.max(0, total - place.along),
      remainingS: Math.max(0, seconds),
      next,
      toNextM: Math.max(0, next.at - place.along),
    };
  }

  // Odcinki pomiarowe leżące na trasie w kierunku jazdy: [{ section, from, to }]
  function onRoute(trip, along, sections) {
    const result = [];
    const lats = trip.points.map((p) => p[0]);
    const lons = trip.points.map((p) => p[1]);
    const box = [Math.min, Math.max].flatMap((f) => [lats, lons].map((l) => l.reduce((a, b) => f(a, b))));
    const near = (p) => p.lat > box[0] - 0.001 && p.lon > box[1] - 0.002 &&
      p.lat < box[2] + 0.001 && p.lon < box[3] + 0.002;
    const place = (point, from) => {
      const found = project(trip.points, along, point, from);
      return found && found.off <= SECTION_RADIUS_M &&
        angle(found.direction, point.heading) <= SECTION_ANGLE ? found : null;
    };
    for (const section of sections) {
      if (!near(section.start) || !near(section.end)) continue;
      const start = place(section.start, 0);
      const end = start && place(section.end, start.along);
      if (end && end.along > start.along) result.push({ section, from: start.along, to: end.along });
    }
    return result.sort((a, b) => a.from - b.from);
  }

  // ---------- Ulubione i ostatnie cele ----------

  const MAX_RECENT = 8;
  const MAX_FAVORITES = 20;
  const SPECIAL = ['Dom', 'Praca'];     // po jednym miejscu, zawsze na początku

  const samePlace = (a, b) => Math.abs(a.lat - b.lat) < 0.0002 && Math.abs(a.lon - b.lon) < 0.0003;

  const plain = ({ name, details, lat, lon }) => ({ name, details: details || '', lat, lon });

  // Z zapisanych danych bierzemy tylko poprawne wpisy
  function cleanPlaces(saved) {
    const list = (items, max) => (Array.isArray(items) ? items : [])
      .filter((p) => p && typeof p.name === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lon))
      .slice(0, max)
      .map((p) => ({ ...plain(p), ...(SPECIAL.includes(p.label) && { label: p.label }) }));
    return { favorites: list(saved?.favorites, MAX_FAVORITES), recent: list(saved?.recent, MAX_RECENT) };
  }

  const addRecent = (places, place) => ({
    ...places,
    recent: [plain(place), ...places.recent.filter((p) => !samePlace(p, place))].slice(0, MAX_RECENT),
  });

  const findFavorite = (places, place) => places.favorites.find((p) => samePlace(p, place)) || null;

  const removeFavorite = (places, place) => ({
    ...places, favorites: places.favorites.filter((p) => !samePlace(p, place)),
  });

  // label: 'Dom', 'Praca' albo '' dla zwykłego ulubionego. Zwraca null, gdy brak miejsca.
  function addFavorite(places, place, label) {
    const others = places.favorites.filter((p) => !samePlace(p, place) && !(label && p.label === label));
    if (others.length >= MAX_FAVORITES) return null;
    const rank = (p) => (p.label ? SPECIAL.indexOf(p.label) : SPECIAL.length);
    const favorites = [...others, { ...plain(place), ...(label && { label }) }];
    return { ...places, favorites: favorites.sort((a, b) => rank(a) - rank(b)) };
  }

  // Ostatnie cele bez tych, które i tak są w ulubionych
  const recentOnly = (places) => places.recent.filter((p) => !findFavorite(places, p));

  // ---------- Komunikaty głosowe ----------

  const FAST_KMH = 70;           // od tej prędkości zapowiadamy wcześniej
  const STRAIGHT_M = 3000;       // dalej niż tyle mówimy "jedź prosto"
  const SECTION_VOICE_M = 1000;

  // Odległość słownie: "500 metrów", "1,5 kilometra", "2 kilometry"
  function spokenDistance(meters) {
    if (meters < 975) return Math.max(50, Math.round(meters / 50) * 50) + ' metrów';
    const km = meters < 10000 ? Math.round(meters / 500) / 2 : Math.round(meters / 1000);
    if (km === 1) return '1 kilometr';
    if (!Number.isInteger(km)) return String(km).replace('.', ',') + ' kilometra';
    const few = km % 10 >= 2 && km % 10 <= 4 && (km % 100 < 12 || km % 100 > 14);
    return km + (few ? ' kilometry' : ' kilometrów');
  }

  const phrase = (text) => text.replace(' — ', ', ').replace(' nr ', ' numer ');
  const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);

  // Decyduje, kiedy i co powiedzieć. Każdy manewr ma trzy progi: daleko, blisko, teraz.
  // sections: odcinki już zapowiedziane — po przeliczeniu trasy ich nie powtarzamy
  function createAnnouncer(sections = new Set()) {
    const spoken = new Map();      // miejsce manewru → najwyższy wypowiedziany próg

    function maneuver(place, speedKmh) {
      const { next, toNextM } = place;
      const fast = speedKmh >= FAST_KMH;
      const now = Math.min(200, Math.max(40, speedKmh / 3.6 * 6));
      const limits = [fast ? 2000 : 700, fast ? 500 : 300, now];
      let tier = -1;
      limits.forEach((limit, i) => { if (toNextM <= limit) tier = i; });
      const arrive = next.arrow === '⚑';
      const before = spoken.get(next.at);
      // Pierwszy raz widzimy ten manewr, a jest jeszcze daleko
      if (before === undefined && tier < 0) {
        spoken.set(next.at, -1);
        if (toNextM >= STRAIGHT_M) return 'Jedź prosto przez ' + spokenDistance(toNextM);
        return 'Za ' + spokenDistance(toNextM) + ' ' + lower(phrase(next.text));
      }
      if (tier < 0 || tier <= (before ?? -1)) return null;
      // Gdy następny próg jest tuż-tuż, nie powtarzamy się
      spoken.set(next.at, tier < 1 && toNextM < limits[tier + 1] * 1.5 ? tier + 1 : tier);
      // Dojazd do celu potwierdzamy osobno
      if (tier === 2) return arrive ? null : phrase(next.text);
      return 'Za ' + spokenDistance(toNextM) + ' ' + lower(phrase(next.text));
    }

    return {
      // measured: odcinki pomiarowe na trasie z onRoute()
      update(place, speedKmh, measured = []) {
        const parts = [];
        const text = maneuver(place, speedKmh || 0);
        if (text) parts.push(text);
        for (const { section, from } of measured) {
          const distance = from - place.along;
          if (distance <= 0 || distance > SECTION_VOICE_M || sections.has(section.id)) continue;
          sections.add(section.id);
          parts.push('Za ' + spokenDistance(distance) + ' odcinkowy pomiar prędkości' +
            (section.limit ? ', ograniczenie ' + section.limit : ''));
        }
        return parts.length ? parts.join('. ') + '.' : null;
      },
    };
  }

  const api = {
    roundaboutRing,
    cleanPlaces, addRecent, addFavorite, removeFavorite, findFavorite, recentOnly, samePlace,
    spokenDistance, createAnnouncer, searchUrl, places, routeUrl, instruction, route, measure, progress, onRoute, LOST_M,
  };

  if (typeof module !== 'undefined') module.exports = api;
  else root.Nav = api;
})(this);
