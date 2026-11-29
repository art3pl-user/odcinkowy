// Baza odcinków i wykrywanie ich początku oraz końca — bez dostępu do DOM.
(function (root) {
  'use strict';

  const PASS_RADIUS_M = 60;      // w takiej odległości uznajemy punkt za miniony
  const MAX_GAP_S = 15;          // dłuższa przerwa w GPS — kierunek liczymy od nowa
  const MAX_ESTIMATE_S = 180;    // po dłuższej przerwie nie szacujemy chwili minięcia końca
  const GAP_ANGLE = 75;          // zgodność prostej przez przerwę z kierunkiem na końcu
  const GAP_MIN_MS = 3;          // wolniej lub szybciej (m/s) oszacowanie byłoby zmyśleniem
  const GAP_MAX_MS = 70;
  const GAP_MAX_OFF_M = 400;     // droga w tunelu może odbiegać od prostej
  const BEHIND_ANGLE = 120;      // koniec za plecami
  const BEHIND_M = 200;
  const BEHIND_SHARE = 0.8;      // tyle odcinka trzeba mieć za sobą
  const MIN_MOVE_M = 15;         // mniejszy ruch nie wyznacza pewnie kierunku jazdy
  const PASS_ANGLE = 60;         // zgodność kierunku jazdy przy mijaniu punktu
  const AHEAD_ANGLE = 45;        // punkt musi być przed nami
  const APPROACH_ANGLE = 75;     // luźniej przed punktem, bo droga może skręcać
  const SAME_START_M = 120;      // tak bliskie początki to jeden punkt pomiaru
  const REPEAT_S = 120;          // ten sam punkt nie zadziała ponownie przez tyle sekund
  const REARM_M = 500;           // po oddaleniu się ostrzegamy od nowa
  const ODOMETER_STEP_M = 30;    // krok licznika drogi (odporny na drgania GPS)

  const MIN_ADVICE = 0.6;        // niższej części limitu nie podpowiadamy
  const MIN_SAMPLE_S = 5;        // wcześniej średnia jest przypadkowa

  const RAD = Math.PI / 180;

  // Położenie punktu b względem a w metrach (x na wschód, y na północ)
  function offset(a, b) {
    return {
      x: (b.lon - a.lon) * RAD * Math.cos((a.lat + b.lat) / 2 * RAD) * 6371000,
      y: (b.lat - a.lat) * RAD * 6371000,
    };
  }

  function distance(a, b) {
    const o = offset(a, b);
    return Math.hypot(o.x, o.y);
  }

  function bearing(a, b) {
    const o = offset(a, b);
    return (Math.atan2(o.x, o.y) / RAD + 360) % 360;
  }

  const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

  // Czy między odczytami a i b minęliśmy punkt? Zwraca miejsce i chwilę minięcia.
  function passing(a, b, point) {
    const ab = offset(a, b);
    const ap = offset(a, point);
    const length2 = ab.x ** 2 + ab.y ** 2;
    const raw = (ap.x * ab.x + ap.y * ab.y) / length2;
    if (raw >= 1) return null;                       // punkt wciąż przed nami
    const k = Math.max(0, raw);
    if (Math.hypot(ap.x - k * ab.x, ap.y - k * ab.y) > PASS_RADIUS_M) return null;
    return {
      ...b,
      lat: a.lat + (b.lat - a.lat) * k,
      lon: a.lon + (b.lon - a.lon) * k,
      t: Math.round(a.t + (b.t - a.t) * k),
    };
  }

  function validPoint(p) {
    return Boolean(p) && Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
      Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 &&
      (p.heading === undefined || p.heading === null || Number.isFinite(p.heading));
  }

  // Sprawdza i uzupełnia wpis z bazy; błędny wpis daje null
  function normalize(s) {
    if (!s || typeof s.id !== 'string' || !s.id || !validPoint(s.start) || !validPoint(s.end)) return null;
    if (distance(s.start, s.end) < 50) return null;
    const direct = bearing(s.start, s.end);
    const point = (p) => ({ lat: p.lat, lon: p.lon, heading: Number.isFinite(p.heading) ? p.heading : direct });
    return {
      id: s.id,
      name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : 'Odcinek',
      limit: Number.isFinite(s.limit) && s.limit > 0 ? s.limit : null,
      lengthM: Number.isFinite(s.lengthM) && s.lengthM > 0 ? s.lengthM : null,
      start: point(s.start),
      end: point(s.end),
    };
  }

  function createWatcher() {
    let sections = [];
    let previous = null;             // punkt, od którego liczymy kierunek i przejazd
    let lastT = null;                // czas ostatniego odczytu
    let seen = null;                 // ostatni odczyt, także bez wyraźnego ruchu
    let inside = null;               // { section, travelled, anchor, endWarned }
    const warned = new Set();        // odcinki, przed którymi już ostrzegliśmy
    const passed = new Map();        // punkt -> czas ostatniego minięcia

    function recently(key, t) {
      return passed.has(key) && t - passed.get(key) < REPEAT_S * 1000;
    }

    // Znacznie dłuższa droga niż odcinek oznacza, że zjechaliśmy z trasy
    function limitM(s) {
      return s.lengthM ? s.lengthM * 1.3 + 1000 : distance(s.start, s.end) * 2 + 2000;
    }

    function checkPoints(a, b, course, events) {
      // Najpierw koniec — tam może zaczynać się następny odcinek
      if (inside) {
        const s = inside.section;
        const at = passing(a, b, s.end);
        if (at && angle(course, s.end.heading) <= PASS_ANGLE) {
          events.push({ type: 'end', section: s, at });
          inside = null;
        }
      }
      let best = null;
      for (const s of sections) {
        if (distance(b, s.start) > 2000 || recently(s.id, b.t)) continue;
        const at = passing(a, b, s.start);
        if (!at) continue;
        const difference = angle(course, s.start.heading);
        const off = distance(at, s.start);
        if (difference <= PASS_ANGLE && (!best || off < best.off)) best = { section: s, at, off };
      }
      if (best) {
        if (inside) events.push({ type: 'abandon', section: inside.section, at: best.at });
        // Powtórzone wpisy o tym samym początku nie mogą zaraz przejąć pomiaru
        for (const s of sections) {
          if (distance(s.start, best.section.start) <= SAME_START_M &&
              angle(s.start.heading, best.section.start.heading) <= PASS_ANGLE) passed.set(s.id, b.t);
        }
        inside = {
          section: best.section, enteredAt: best.at.t, travelled: 0, anchor: best.at, endWarned: false,
        };
        events.push({ type: 'start', section: best.section, at: best.at });
      }
    }

    function checkOverrun(b, events) {
      if (!inside) return;
      const step = distance(inside.anchor, b);
      if (step >= ODOMETER_STEP_M) {
        inside.travelled += step;
        inside.anchor = b;
      }
      if (inside.travelled > limitM(inside.section)) {
        events.push({ type: 'abandon', section: inside.section, at: b });
        inside = null;
      }
    }

    // Koniec minięty w czasie przerwy w sygnale (np. wyjazd z tunelu): jeśli leży
    // między ostatnim a pierwszym odczytem, chwilę minięcia szacujemy z proporcji
    function checkGap(from, to, events) {
      if (!inside) return;
      inside.lostSignal = true;
      const s = inside.section;
      const length = distance(from, to);
      const seconds = (to.t - from.t) / 1000;
      if (seconds > MAX_ESTIMATE_S || length / seconds < GAP_MIN_MS || length / seconds > GAP_MAX_MS) return;
      const ab = offset(from, to);
      const ap = offset(from, s.end);
      const k = (ap.x * ab.x + ap.y * ab.y) / length ** 2;
      if (k < 0 || k >= 1) return;
      const off = Math.hypot(ap.x - k * ab.x, ap.y - k * ab.y);
      if (off > Math.min(GAP_MAX_OFF_M, Math.max(PASS_RADIUS_M, length / 4))) return;
      if (angle(bearing(from, to), s.end.heading) > GAP_ANGLE) return;
      const first = distance(from, s.end);
      const share = first / (first + distance(s.end, to));
      const at = { ...to, lat: s.end.lat, lon: s.end.lon, t: Math.round(from.t + (to.t - from.t) * share) };
      events.push({ type: 'end', section: s, at, estimated: true });
      inside = null;
    }

    // Po przerwie w sygnale koniec został wyraźnie za nami, ale nie wiadomo kiedy —
    // pomiar kończymy jako niepełny, zamiast ciągnąć go dalej
    function checkBehind(b, course, events) {
      if (!inside?.lostSignal) return;
      const s = inside.section;
      const d = distance(b, s.end);
      const length = s.lengthM || distance(s.start, s.end);
      if (d < BEHIND_M || inside.travelled < length * BEHIND_SHARE) return;
      if (angle(course, bearing(b, s.end)) <= BEHIND_ANGLE) return;
      events.push({ type: 'abandon', section: s, at: b, gap: true });
      inside = null;
    }

    function findUpcoming(b, course, approachM) {
      let nearest = null;
      for (const s of sections) {
        const d = distance(b, s.start);
        if (d > approachM + REARM_M) warned.delete(s.id);
        if (d > approachM || (nearest && d >= nearest.distance) || recently(s.id, b.t)) continue;
        if (angle(course, bearing(b, s.start)) > AHEAD_ANGLE) continue;
        if (angle(course, s.start.heading) > APPROACH_ANGLE) continue;
        nearest = { section: s, distance: d };
      }
      return nearest;
    }

    return {
      setSections(list) {
        sections = list;
      },

      // fix: { lat, lon, t (ms), ... } — kolejne dokładne odczyty GPS
      update(fix, approachM) {
        const events = [];
        if (lastT !== null && fix.t <= lastT) return { events, upcoming: null, inside: status(fix), idle: true };
        // Po przerwie w sygnale zaczynamy od nowa
        const a = lastT !== null && (fix.t - lastT) / 1000 <= MAX_GAP_S ? previous : null;
        lastT = fix.t;
        if (!a && seen) checkGap(seen, fix, events);
        seen = fix;
        // Przy powolnej jeździe czekamy, aż uzbiera się wyraźne przemieszczenie
        if (a && distance(a, fix) < MIN_MOVE_M) {
          return { events, upcoming: null, inside: status(fix), idle: true };
        }
        previous = fix;
        let upcoming = null;
        if (a) {
          const course = bearing(a, fix);
          checkPoints(a, fix, course, events);
          upcoming = findUpcoming(fix, course, approachM);
          if (upcoming && !warned.has(upcoming.section.id)) {
            warned.add(upcoming.section.id);
            events.push({ type: 'approach', section: upcoming.section, distance: upcoming.distance });
          }
          if (inside && !inside.endWarned) {
            const d = distance(fix, inside.section.end);
            if (d <= approachM && angle(course, bearing(fix, inside.section.end)) <= AHEAD_ANGLE) {
              inside.endWarned = true;
              events.push({ type: 'approachEnd', section: inside.section, distance: d });
            }
          }
        }
        checkOverrun(fix, events);
        if (a) checkBehind(fix, bearing(a, fix), events);
        return { events, upcoming, inside: status(fix) };
      },
    };

    function status(fix) {
      if (!inside) return null;
      const distanceToEnd = distance(fix, inside.section.end);
      const travelled = inside.travelled + distance(inside.anchor, fix);
      // Długość z bazy uwzględnia zakręty; w linii prostej to tylko dolna granica
      const { lengthM } = inside.section;
      return {
        section: inside.section,
        distanceToEnd,
        travelled,
        remaining: lengthM ? Math.max(lengthM - travelled, distanceToEnd) : distanceToEnd,
        estimated: !lengthM,
        seconds: Math.max(0, (fix.t - inside.enteredAt) / 1000),
      };
    }
  }

  // Jak jechać do końca odcinka, żeby średnia zmieściła się w limicie.
  // status: ok (z limitem), slow (wolniej), lost (nie da się wyrównać), nolimit.
  // Podpowiadana prędkość nigdy nie przekracza limitu.
  function advice({ limit, travelled, remaining, seconds }) {
    const averageKmh = seconds >= MIN_SAMPLE_S ? travelled / seconds * 3.6 : null;
    if (!limit) return { status: 'nolimit', averageKmh, targetKmh: null };
    const left = (travelled + remaining) / (limit / 3.6) - seconds;
    // left <= 0: minęło już tyle czasu, że średnia zmieści się przy każdej prędkości
    const needed = left > 0 ? remaining / left * 3.6 : Infinity;
    if (averageKmh === null || needed >= limit) return { status: 'ok', averageKmh, targetKmh: limit };
    if (needed >= limit * MIN_ADVICE) return { status: 'slow', averageKmh, targetKmh: Math.floor(needed) };
    return { status: 'lost', averageKmh, targetKmh: null };
  }

  const api = { advice, createWatcher, normalize, distance, bearing, angle, PASS_RADIUS_M };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Sections = api;
})(this);
