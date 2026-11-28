// Zakładka "Odcinkowy pomiar": GPS, pomiar, zapis trasy i mapa na żywo.
(function (root) {
  'use strict';

  const STALE_MS = 5000;      // po tylu ms bez odczytu prędkość znika z ekranu
  const AUTOSAVE_MS = 5000;   // co ile zapisywać trwający pomiar

  const GAUGE_MAX = 180;      // km/h
  const GAUGE_ARC = 414.7;    // długość łuku 270° o promieniu 88

  const { el } = UI;
  const tracker = Tracker.createTracker();
  const watcher = Sections.createWatcher();
  let course = null;       // kierunek jazdy w stopniach
  let courseFrom = null;
  let sections = [];
  let sectionLayer = null;
  let watchId = null;
  let receivedAt = 0;      // kiedy przyszedł ostatni dobry odczyt (zegar telefonu)
  let startedAt = null;    // do płynnego licznika czasu
  let wakeLock = null;
  let trip = null;         // nagrywana trasa
  let savedAt = 0;
  let correction = Storage_.loadCorrection();
  let ready = false;       // START działa dopiero po ekranie startowym
  let zone = { inside: null, upcoming: null };   // położenie względem odcinków pomiarowych

  const maps = new Map();  // element mapy na ekranie → mapa Leaflet i jej stan
  let routeOnMap = [];     // punkty ostatniego pomiaru pokazane na mapie
  let status = { text: 'Szukam sygnału GPS…', error: false };

  // Wpisuje wartość we wszystkie egzemplarze modułu
  function each(m, selector, apply) {
    for (const box of Dashboard.all(m)) apply(box.querySelector(selector));
  }

  const write = (m, selector, text) => each(m, selector, (element) => { element.textContent = text; });

  function showStatus() {
    each('speed', '.status', (element) => {
      element.textContent = status.text;
      element.classList.toggle('error', status.error);
    });
  }

  function setStatus(text, isError) {
    status = { text, error: Boolean(isError) };
    showStatus();
  }

  function render() {
    Alerts.tick();
    const fresh = Date.now() - receivedAt < STALE_MS;
    const speed = fresh ? Route.corrected(tracker.speedKmh(), correction) : null;
    write('speed', '.speed-value', UI.speed(speed));
    if (!fresh) SpeedLimit.clear();
    SpeedLimit.check(speed);
    showLimit();
    showAssistant(fresh);
    // Łuk zegara: pełny przy GAUGE_MAX km/h
    const part = Math.min(1, (speed || 0) / GAUGE_MAX);
    each('speed', '.gauge-value', (arc) => {
      arc.style.strokeDasharray = (part * GAUGE_ARC).toFixed(1) + ' 1000';
      arc.style.opacity = part > 0 ? 1 : 0;
    });

    const s = tracker.section();
    write('average', '.average-value', UI.speed(s ? Route.corrected(s.averageKmh, correction) : null));
    write('average', '.distance', UI.km(s ? s.distanceM : 0));

    let seconds = s ? s.seconds : 0;
    if (s && s.running && !s.waiting) {
      if (startedAt === null) startedAt = Date.now() - s.seconds * 1000;
      seconds = (Date.now() - startedAt) / 1000;
    }
    write('average', '.time', UI.duration(seconds));

    if (receivedAt && !fresh) {
      setStatus('Brak sygnału GPS', true);
      Alerts.hideSections();
      zone = { ...zone, upcoming: null };
    }
  }

  // Znak ograniczenia: w module ograniczenia i w rogu prędkości; czerwone cyfry po przekroczeniu
  function showLimit() {
    const { enabled, limit, over } = SpeedLimit.current();
    const paint = (sign, visible) => {
      sign.hidden = !visible;
      sign.textContent = limit ?? '?';
      sign.classList.toggle('unknown', limit === null);
      sign.classList.toggle('over', over);
      sign.setAttribute('aria-label', 'Ograniczenie prędkości ' + (limit === null ? 'nieznane' : limit + ' km/h'));
    };
    // Gdy ekran ma osobny moduł ograniczenia, nie powtarzamy znaku przy prędkości
    each('speed', '.limit-sign', (sign) => paint(sign,
      enabled && !sign.closest('.screen').querySelector('[data-instance="limit"]')));
    each('limit', '.limit-sign', (sign) => paint(sign, enabled));
    each('limit', '.limit-off', (link) => { link.hidden = enabled; });
    each('speed', '.speed-value', (value) => value.classList.toggle('over', over));
  }

  // Moduł "Asystent odcinka": ile do końca i jak jechać, by średnia zmieściła się w limicie
  function showAssistant(fresh) {
    const boxes = Dashboard.all('assistant');
    if (!boxes.length) return;
    const view = { state: 'idle', title: 'Asystent odcinka', value: '', label: 'Poza odcinkiem pomiarowym', details: '' };
    const { inside, upcoming } = zone;
    const shown = (kmh) => UI.speed(Route.corrected(kmh, correction));
    if (!fresh) {
      view.label = 'Brak sygnału GPS';
    } else if (inside) {
      const { limit } = inside.section;
      const { status, averageKmh, targetKmh } = Sections.advice({ ...inside, limit });
      view.state = status;
      view.title = 'Do końca ' + (inside.estimated ? 'ok. ' : '') + UI.distance(inside.remaining);
      view.details = 'Średnia ' + (averageKmh === null ? '--' : shown(averageKmh)) +
        (limit ? ' · limit ' + limit : '');
      if (status === 'ok') {
        view.value = String(limit);
        view.label = 'Jedź zgodnie z limitem';
      } else if (status === 'slow') {
        view.value = shown(targetKmh);
        view.label = 'Jedź najwyżej';
      } else if (status === 'lost') {
        view.value = '!';
        view.label = 'Średnia powyżej limitu — nie da się jej już wyrównać. Zwolnij do przepisowej prędkości.';
      } else {
        view.value = averageKmh === null ? '--' : shown(averageKmh);
        view.label = 'Brak limitu w bazie — Twoja średnia';
      }
    } else if (upcoming) {
      view.state = 'ahead';
      view.title = 'Odcinek za ' + UI.distance(upcoming.distance);
      view.value = upcoming.section.limit ? String(upcoming.section.limit) : '';
      view.label = upcoming.section.limit ? 'Limit na odcinku' : upcoming.section.name;
    }
    for (const box of boxes) {
      box.dataset.state = view.state;
      for (const key of ['title', 'value', 'label', 'details']) {
        box.querySelector('.assistant-' + key).textContent = view[key];
      }
    }
  }

  // ---------- Mapa ----------

  // Przyciski START/STOP są na kilku ekranach i powstają przy zmianie układu
  function showControls() {
    for (const button of document.querySelectorAll('.toggle')) {
      button.disabled = !ready;
      button.textContent = trip ? 'STOP' : 'START';
      button.classList.toggle('running', Boolean(trip));
    }
  }

  function layoutChanged() {
    showControls();
    showStatus();
    // Asystent pokazuje to samo co stały baner na odcinku
    document.body.classList.toggle('assistant-shown', Boolean(Dashboard.current('assistant')));
    render();
    // Na ekranie bez kamery przycisk "Zapisz" leży na mapie
    for (const box of Dashboard.all('map')) {
      box.querySelector('.map-save').hidden = !Recorder.showing() ||
        Boolean(box.closest('.screen').querySelector('[data-instance="camera"]'));
    }
    requestAnimationFrame(updateMap);
  }

  function createMap(box) {
    const map = UI.createMap(box.querySelector('.map'));
    const state = {
      map,
      navLayer: L.layerGroup().addTo(map),       // trasa nawigacji pod zapisem przejazdu
      line: L.polyline(routeOnMap, { color: '#1565c0', weight: 5 }).addTo(map),
      sectionLayer: L.layerGroup().addTo(map),
      marker: UI.dot('#1565c0'),
      follow: true,
    };
    map.on('dragstart', () => {
      state.follow = false;
      box.querySelector('.map-center').hidden = false;
    });
    maps.set(box, state);
    drawSections(state);
    Navigation.draw(state.navLayer);
    return state;
  }

  // Kafelki pobieramy tylko dla mapy, którą widać
  function updateMap() {
    const box = Dashboard.current('map');
    if (!box) return;
    const { map, line, marker, follow } = maps.get(box) || createMap(box);
    map.invalidateSize();
    line.setLatLngs(routeOnMap);
    const fix = tracker.lastFix();
    if (!fix) return;
    const position = [fix.lat, fix.lon];
    const first = !map.hasLayer(marker);
    marker.setLatLng(position).addTo(map);
    if (follow) map.setView(position, first ? 16 : map.getZoom(), { animate: false });
  }

  // Punkty odcinków: pomarańczowy — początek, fioletowy — koniec
  function drawSections({ sectionLayer }) {
    sectionLayer.clearLayers();
    for (const s of sections) {
      for (const [point, color, label] of [[s.start, '#ef6c00', 'Początek'], [s.end, '#6a1b9a', 'Koniec']]) {
        const text = document.createElement('span');
        text.textContent = label + ': ' + s.name + (s.limit ? ' (' + s.limit + ' km/h)' : '');
        L.circleMarker([point.lat, point.lon], {
          radius: 6, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1,
        }).bindPopup(text).addTo(sectionLayer);
      }
    }
  }

  // Po zmianie trasy rysujemy ją od nowa; zapis przejazdu zostaje na wierzchu
  function drawNavigation() {
    for (const { navLayer, line } of maps.values()) {
      navLayer.clearLayers();
      Navigation.draw(navLayer);
      line.bringToFront();
    }
  }

  // Znów śledzimy pozycję: na jednej mapie albo na wszystkich
  function followAgain(only) {
    for (const [box, state] of maps) {
      if (only && box !== only) continue;
      state.follow = true;
      box.querySelector('.map-center').hidden = true;
    }
  }

  // ---------- Zapis trasy ----------

  function recordPoint() {
    const fix = tracker.lastFix();
    const kmh = tracker.speedKmh();
    const added = Route.addPoint(trip.points, {
      t: fix.t,
      lat: fix.lat,
      lon: fix.lon,
      speed: kmh === null ? null : Math.round(kmh * 10) / 10,
      accuracy: Math.round(fix.accuracy),
    }, Tracker.distanceM);
    if (added) routeOnMap.push([fix.lat, fix.lon]);
  }

  function snapshot(finished) {
    const s = tracker.section();
    return {
      ...trip,
      finished,
      endedAt: Date.now(),
      distanceM: s.distanceM,
      seconds: s.seconds,
      averageKmh: s.averageKmh,
      correction,
    };
  }

  function autosave() {
    if (!trip || !trip.points.length) return;
    savedAt = Date.now();
    Storage_.saveTrip(snapshot(false)).catch((err) => {
      console.error(err);
      UI.toast('Nie można zapisać trasy w pamięci telefonu');
    });
  }

  // now: chwila startu; section: odcinek przy starcie automatycznym
  function start(now = Date.now(), section = null) {
    startedAt = null;
    savedAt = 0;
    routeOnMap = [];
    followAgain();
    tracker.start(now);
    trip = { id: String(now), startedAt: now, points: [] };
    if (section) {
      trip.auto = true;
      trip.sectionId = section.id;
      trip.sectionName = section.name;
    }
    // Świeży odczyt sprzed naciśnięcia START to pierwszy punkt trasy
    if (!tracker.section().waiting) recordPoint();
    showControls();
    if (watchId === null) watchGps();
  }

  async function stop(extra) {
    tracker.stop();
    const done = { ...snapshot(true), ...extra };
    trip = null;
    showControls();
    try {
      if (done.points.length < 2) {
        await Storage_.deleteTrip(done.id);
        UI.toast('Za mało danych GPS — pomiaru nie zapisano');
      } else {
        await Storage_.saveTrip(done);
        UI.toast('Zapisano w Historii');
      }
    } catch (err) {
      console.error(err);
      UI.toast('Błąd zapisu — pomiar nie trafił do Historii');
    }
  }

  // ---------- Odcinki ----------

  // Sygnały i automatyczny start/stop. Punkt minięcia leży między odczytami,
  // więc dopisujemy go do pomiaru przed bieżącym odczytem.
  function watchSections(fix) {
    const result = watcher.update(fix, Storage_.settings().approachM);
    // Odczyt bez ruchu nie mówi nic o odcinku przed nami
    zone = { inside: result.inside, upcoming: result.idle ? zone.upcoming : result.upcoming };
    for (const event of result.events) {
      if (event.type === 'start' && Storage_.settings().auto) {
        if (trip) {
          UI.toast('Pomiar już trwa — nie uruchamiam nowego');
        } else {
          tracker.update(event.at);
          start(event.at.t, event.section);
          render();
        }
      }
      const ours = trip && trip.auto && trip.sectionId === event.section.id;
      if (ours && event.type === 'end') {
        tracker.update(event.at);
        recordPoint();
        stop();
      } else if (ours && event.type === 'abandon') {
        stop({ incomplete: true });
      }
    }
    Alerts.handle(result);
  }

  function updateCourse(fix) {
    if (courseFrom && Sections.distance(courseFrom, fix) < 10) return;
    if (courseFrom) course = Sections.bearing(courseFrom, fix);
    courseFrom = fix;
  }

  // ---------- GPS ----------

  function onPosition(pos) {
    const c = pos.coords;
    const fix = {
      lat: c.latitude,
      lon: c.longitude,
      accuracy: c.accuracy,
      speed: Number.isFinite(c.speed) ? c.speed : null,
      t: pos.timestamp,
    };
    // Najpierw odcinki: pomiar może zacząć się lub skończyć tuż przed tym odczytem
    const usable = fix.accuracy <= Tracker.MAX_ACCURACY_M;
    if (usable) {
      updateCourse(fix);
      watchSections(fix);
    }
    const accepted = tracker.update(fix);
    if (accepted) {
      receivedAt = Date.now();
      Theme.setPosition(fix.lat, fix.lon);
      SpeedLimit.update(fix, course, tracker.speedKmh());
      Navigation.update(fix);
      setStatus('GPS: dokładność ±' + Math.round(c.accuracy) + ' m');
      if (trip) {
        recordPoint();
        if (Date.now() - savedAt >= AUTOSAVE_MS) autosave();
      }
      updateMap();
    } else {
      setStatus('Słaby sygnał GPS (±' + Math.round(c.accuracy) + ' m)', true);
    }
    render();
  }

  function onError(err) {
    if (err.code === err.PERMISSION_DENIED) {
      setStatus('Brak zgody na lokalizację. Włącz ją w ustawieniach i dotknij tego napisu.', true);
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    } else {
      setStatus('Szukam sygnału GPS…', true);
    }
  }

  function watchGps() {
    if (!window.isSecureContext) {
      setStatus('GPS działa tylko przez HTTPS', true);
      return;
    }
    if (!('geolocation' in navigator)) {
      setStatus('Ta przeglądarka nie obsługuje GPS', true);
      return;
    }
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = navigator.geolocation.watchPosition(onPosition, onError, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 10000,
    });
  }

  // Blokada wygaszania ekranu — po wygaszeniu przeglądarka wstrzymuje GPS
  async function keepScreenOn() {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    if (wakeLock && !wakeLock.released) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) {
      // np. tryb oszczędzania baterii — aplikacja działa dalej
    }
  }

  // ---------- Zdarzenia ----------

  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-action="toggle"]')) return;
    if (trip) {
      stop();
    } else {
      start();
    }
    keepScreenOn();
    render();
    updateMap();
  });

  // Ekrany powstają od nowa przy zmianie układu, więc kliknięcia łapiemy wyżej
  el('screens').addEventListener('click', (e) => {
    if (e.target.closest('.status')) watchGps();
    if (e.target.closest('.map-center')) {
      followAgain(e.target.closest('[data-instance="map"]'));
      updateMap();
    }
  });
  Dashboard.onChange(layoutChanged);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      keepScreenOn();
      watchGps();
    } else {
      autosave();
    }
  });
  window.addEventListener('pagehide', autosave);

  root.Measure = {
    init() {
      ready = true;
      Navigation.onChange(drawNavigation);
      Dashboard.render();
      Database.onChange((list) => {
        sections = list;
        watcher.setSections(list);
        maps.forEach(drawSections);
      });
      watchGps();
      keepScreenOn();
      render();
      setInterval(render, 500);
    },
    correction: () => correction,
    setCorrection(value) {
      correction = Route.clampCorrection(value);
      Storage_.saveCorrection(correction);
      render();
    },
    measuring: () => Boolean(trip),
    // Teksty nanoszone na nagranie wideo
    overlay() {
      const now = Date.now();
      const fresh = now - receivedAt < STALE_MS;
      const s = tracker.section();
      const fix = fresh ? tracker.lastFix() : null;
      const { limit } = SpeedLimit.current();
      let measurement = '';
      if (s) {
        const seconds = s.running && startedAt !== null ? (now - startedAt) / 1000 : s.seconds;
        measurement = (s.running ? 'Pomiar: ' : 'Ostatni pomiar: ') + UI.km(s.distanceM) +
          ' · ' + UI.duration(seconds) + (trip && trip.sectionName ? ' · ' + trip.sectionName : '');
      }
      return {
        speed: UI.speed(fresh ? Route.corrected(tracker.speedKmh(), correction) : null),
        average: UI.speed(s ? Route.corrected(s.averageKmh, correction) : null),
        measurement,
        limit: limit === null ? '' : 'ograniczenie ' + limit,
        date: UI.date(now) + ' ' + UI.clock(now),
        position: fix ? fix.lat.toFixed(5) + ', ' + fix.lon.toFixed(5) : '',
      };
    },
    // Aktualne położenie (do dodawania odcinków)
    position() {
      const fix = tracker.lastFix();
      if (!fix || Date.now() - receivedAt >= STALE_MS) return null;
      return { ...fix, course, speedKmh: tracker.speedKmh() || 0 };
    },
    // Surowa prędkość z GPS (do podglądu w Konfiguracji)
    gpsSpeed: () => (Date.now() - receivedAt < STALE_MS ? tracker.speedKmh() : null),
  };
})(this);
