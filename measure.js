// Zakładka "Odcinkowy pomiar": GPS, automatyczny zapis jazdy, pomiar odcinków i mapa.
(function (root) {
  'use strict';

  const STALE_MS = 5000;      // po tylu ms bez odczytu prędkość znika z ekranu
  const AUTOSAVE_MS = 5000;   // co ile zapisywać trwający pomiar (długą trasę rzadziej)
  const MAX_AUTOSAVE_MS = 30000;
  const IDLE_MS = 5 * 60000;  // po tylu minutach postoju ekran może zgasnąć
  const MIN_TRIP_M = 100;     // krótsze przejazdy (np. przestawienie auta) pomijamy

  const GAUGE_MAX = 180;      // km/h
  const GAUGE_ARC = 414.7;    // długość łuku 270° o promieniu 88
  const SECTIONS_RADIUS_M = 25000;   // tylko takie odcinki rysujemy na mapie
  const SECTIONS_STEP_M = 5000;      // po takiej drodze wybieramy je od nowa

  const { el } = UI;
  const tracker = Tracker.createTracker();        // bieżąca prędkość i pozycja
  const drive = Drive.createDetector(() => Storage_.settings().stopMinutes * 60000);
  const watcher = Sections.createWatcher();
  let course = null;       // kierunek jazdy w stopniach
  let courseFrom = null;
  let sections = [];
  let sectionLayer = null;
  let watchId = null;
  let receivedAt = 0;      // kiedy przyszedł ostatni dobry odczyt (zegar telefonu)
  let wakeLock = null;
  let movedAt = Date.now();    // ostatni ruch lub dotknięcie ekranu
  let trip = null;         // zapisywana jazda: { id, startedAt, points, sections }
  let tripTracker = null;  // średnia z całej jazdy
  let tripStats = null;    // wynik do ostatniego ruchu, bez końcowego postoju
  let section = null;      // trwający pomiar odcinkowy: { info, tracker }
  let lastSection = null;  // wynik ostatniego pomiaru odcinkowego
  let savedAt = 0;
  let correction = Storage_.loadCorrection();
  let ready = false;       // GPS rusza dopiero po ekranie startowym
  let zone = { inside: null, upcoming: null };   // położenie względem odcinków pomiarowych

  const maps = new Map();  // element mapy na ekranie → mapa Leaflet i jej stan
  let status = { text: 'Szukam sygnału GPS…', error: false };

  // Wpisuje wartość we wszystkie egzemplarze modułu
  function each(m, selector, apply) {
    for (const box of Dashboard.all(m)) apply(box.querySelector(selector));
  }

  // Zapis tylko przy zmianie — bez niej przeglądarka nie przelicza ekranu
  const put = (element, text) => {
    if (element.textContent !== String(text)) element.textContent = text;
  };
  const write = (m, selector, text) => each(m, selector, (element) => put(element, text));

  function showStatus() {
    each('speed', '.status', (element) => {
      put(element, status.text);
      element.classList.toggle('error', status.error);
    });
  }

  function setStatus(text, isError) {
    status = { text, error: Boolean(isError) };
    showStatus();
  }

  function render() {
    // Postój bez nowych odczytów też kończy jazdę
    if (!section && drive.expired(Date.now())) finishTrip();
    Alerts.tick();
    const fresh = Date.now() - receivedAt < STALE_MS;
    const speed = fresh ? Route.corrected(tracker.speedKmh(), correction) : null;
    write('speed', '.speed-value', UI.speed(speed));
    if (!fresh) SpeedLimit.clear();
    SpeedLimit.check(speed);
    if (receivedAt && !fresh) {
      setStatus('Brak sygnału GPS', true);
      Alerts.hideSections();
      zone = { ...zone, upcoming: null };
    }
    // Sygnały działają zawsze, ale niewidocznego ekranu nie odrysowujemy
    if (document.visibilityState !== 'visible' || el('view-measure').hidden) return;
    if (Black.active()) {
      const mean = averages();
      Black.paint({
        speed: UI.speed(speed),
        trip: mean.trip,
        section: mean.section,
        sectionLabel: mean.sectionLabel,
        over: SpeedLimit.current().over,
        status: fresh ? '' : status.text,
        guide: Navigation.compact(),
      });
      return;
    }
    showLimit();
    showAssistant(fresh);
    // Łuk zegara: pełny przy GAUGE_MAX km/h
    const part = Math.min(1, (speed || 0) / GAUGE_MAX);
    each('speed', '.gauge-value', (arc) => {
      const dash = (part * GAUGE_ARC).toFixed(1) + ' 1000';
      if (arc.dataset.dash === dash) return;
      arc.dataset.dash = dash;
      arc.style.strokeDasharray = dash;
      arc.style.opacity = part > 0 ? 1 : 0;
    });

    showAverages();
  }

  // Dwie niezależne średnie: z całej jazdy i z odcinka pomiarowego
  function averages() {
    const shown = (kmh) => UI.speed(Route.corrected(kmh, correction));
    const part = section ? section.tracker.section() : lastSection;
    // Po zakończeniu jazdy zostaje jej wynik do rozpoczęcia następnej
    const whole = tripStats;
    return {
      trip: shown(whole ? whole.averageKmh : null),
      section: shown(part ? part.averageKmh : null),
      sectionLabel: section ? 'Odcinek' : lastSection ? 'Ostatni odcinek' : 'Odcinek',
      distanceM: whole ? whole.distanceM : 0,
      seconds: whole ? whole.seconds : 0,
    };
  }

  function showAverages() {
    const now = averages();
    write('average', '.trip-average-value', now.trip);
    write('average', '.average-value', now.section);
    write('average', '.section-label', now.sectionLabel);
    write('average', '.distance', UI.km(now.distanceM));
    write('average', '.time', UI.duration(now.seconds));
    for (const box of Dashboard.all('average')) {
      box.classList.toggle('recording', Boolean(trip));
      box.classList.toggle('measuring', Boolean(section));
    }
  }

  // Znak ograniczenia: w module ograniczenia i w rogu prędkości; czerwone cyfry po przekroczeniu
  function showLimit() {
    const { enabled, limit, over } = SpeedLimit.current();
    const paint = (sign, visible) => {
      sign.hidden = !visible;
      put(sign, limit ?? '?');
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
      if (box.dataset.state !== view.state) box.dataset.state = view.state;
      for (const key of ['title', 'value', 'label', 'details']) {
        put(box.querySelector('.assistant-' + key), view[key]);
      }
    }
  }

  // ---------- Mapa ----------

  function layoutChanged() {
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
    const live = LiveMap.create(box);
    const { map } = live;
    const state = {
      live,
      sectionLayer: L.layerGroup().addTo(map),
      navLayer: L.layerGroup().addTo(map),       // trasa nawigacji pod zapisem przejazdu
      marker: UI.dot('#1565c0'),
    };
    maps.set(box, state);
    drawSections(state);
    Navigation.draw(state.navLayer);
    return state;
  }

  // Kafelki pobieramy tylko dla mapy, którą widać
  function updateMap() {
    const box = Dashboard.current('map');
    if (!box) return;
    const state = maps.get(box) || createMap(box);
    // Śladu jazdy nie rysujemy na bieżąco (oszczędność energii) — jest w Historii
    const { live, marker } = state;
    const fix = tracker.lastFix();
    if (fix) {
      const place = fix.lat + ',' + fix.lon;
      if (state.place !== place) {
        state.place = place;
        marker.setLatLng([fix.lat, fix.lon]).addTo(live.map);
      }
      if (!state.drawnAt || Sections.distance(state.drawnAt, fix) > SECTIONS_STEP_M) drawSections(state);
    }
    live.show(fix);
  }

  // Punkty odcinków: pomarańczowy — początek, fioletowy — koniec
  // Setki punktów z całego kraju przeliczane przy każdym ruchu mapy grzeją telefon,
  // więc w czasie jazdy rysujemy tylko te z okolicy
  function drawSections(state) {
    const { sectionLayer } = state;
    const here = tracker.lastFix();
    state.drawnAt = here;
    sectionLayer.clearLayers();
    const near = here
      ? sections.filter((s) => Sections.distance(here, s.start) < SECTIONS_RADIUS_M ||
        Sections.distance(here, s.end) < SECTIONS_RADIUS_M)
      : sections;
    for (const s of near) {
      for (const [point, color, label] of [[s.start, '#ef6c00', 'Początek'], [s.end, '#6a1b9a', 'Koniec']]) {
        const text = document.createElement('span');
        text.textContent = label + ': ' + s.name + (s.limit ? ' (' + s.limit + ' km/h)' : '');
        L.circleMarker([point.lat, point.lon], {
          radius: 6, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1,
        }).bindPopup(text).addTo(sectionLayer);
      }
    }
  }

  // Po zmianie trasy nawigacji rysujemy ją od nowa
  function drawNavigation() {
    for (const { navLayer } of maps.values()) {
      navLayer.clearLayers();
      Navigation.draw(navLayer);
    }
  }

  // Znów śledzimy pozycję: na jednej mapie albo na wszystkich
  function followAgain(only) {
    for (const [box, { live }] of maps) {
      if (!only || box === only) live.follow();
    }
  }

  // ---------- Zapis jazdy ----------

  function recordPoint(fix, kmh) {
    Route.addPoint(trip.points, {
      t: fix.t,
      lat: fix.lat,
      lon: fix.lon,
      speed: kmh === null ? null : Math.round(kmh * 10) / 10,
      accuracy: Math.round(fix.accuracy),
    }, Tracker.distanceM);
  }

  // Jazda zaczyna się od pierwszego odczytu ruchu, jeszcze przed jej wykryciem
  function startTrip(fixes) {
    followAgain();
    tripTracker = Tracker.createTracker();
    tripTracker.start(fixes[0].t);
    trip = { id: String(fixes[0].t), startedAt: fixes[0].t, points: [], sections: [] };
    for (const fix of fixes) {
      tripTracker.update(fix);
      recordPoint(fix, tripTracker.speedKmh());
    }
    tripStats = tripTracker.section();
    savedAt = 0;
    UI.toast('Jazda wykryta — zapisuję trasę');
  }

  function continueTrip(fix, moving) {
    tripTracker.update(fix);
    if (moving) {
      recordPoint(fix, tripTracker.speedKmh());
      tripStats = tripTracker.section();
    }
    const every = Math.min(MAX_AUTOSAVE_MS, AUTOSAVE_MS + trip.points.length * 5);
    if (Date.now() - savedAt >= every) autosave();
  }

  function snapshot(finished) {
    return {
      ...trip,
      finished,
      endedAt: trip.points[trip.points.length - 1]?.t || trip.startedAt,
      distanceM: tripStats.distanceM,
      seconds: tripStats.seconds,
      averageKmh: tripStats.averageKmh,
      correction,
    };
  }

  function autosave() {
    if (!trip || trip.points.length < 2) return;
    savedAt = Date.now();
    Storage_.saveTrip(snapshot(false)).catch((err) => {
      console.error(err);
      UI.toast('Nie można zapisać trasy w pamięci telefonu');
    });
  }

  async function finishTrip() {
    if (!trip) return;
    const done = snapshot(true);
    trip = null;
    tripTracker = null;
    try {
      if (done.points.length < 2 || done.distanceM < MIN_TRIP_M) {
        await Storage_.deleteTrip(done.id);
        return;
      }
      try {
        await Storage_.saveTrip(done);
      } catch (err) {
        // Trasa jest ważniejsza niż najstarsze nagranie w pętli
        if (!await Recorder.freeSpace()) throw err;
        await Storage_.saveTrip(done);
      }
      UI.toast('Jazda zakończona — trasa jest w Historii');
    } catch (err) {
      console.error(err);
      UI.toast('Błąd zapisu — trasa nie trafiła do Historii');
    }
  }

  // ---------- Odcinki ----------

  // Pomiar odcinkowy ma własny licznik, niezależny od średniej z jazdy
  function startSection(event) {
    const meter = Tracker.createTracker();
    meter.update(event.at);
    meter.start(event.at.t);
    section = { info: event.section, tracker: meter };
  }

  function endSection(event) {
    if (!section || section.info.id !== event.section.id) return;
    if (event.type === 'end') section.tracker.update(event.at);
    const result = section.tracker.section();
    lastSection = {
      name: section.info.name,
      limit: section.info.limit,
      averageKmh: result.averageKmh,
      distanceM: result.distanceM,
      seconds: result.seconds,
      ...(event.estimated && { estimated: true }),
      ...(event.type === 'abandon' && { incomplete: true }),
    };
    section = null;
    if (trip && result.distanceM > 0) trip.sections.push(lastSection);
  }

  // Sygnały oraz początek i koniec pomiaru. Punkt minięcia leży między odczytami,
  // więc trafia do licznika przed bieżącym odczytem.
  function watchSections(fix) {
    const result = watcher.update(fix, Storage_.settings().approachM);
    // Odczyt bez ruchu nie mówi nic o odcinku przed nami
    zone = { inside: result.inside, upcoming: result.idle ? zone.upcoming : result.upcoming };
    for (const event of result.events) {
      if (event.type === 'start') startSection(event);
      else if (event.type === 'end' || event.type === 'abandon') endSection(event);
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
      section?.tracker.update(fix);
      if ((tracker.speedKmh() || 0) >= 3) {
        movedAt = Date.now();
        keepScreenOn();
      }
      receivedAt = Date.now();
      Theme.setPosition(fix.lat, fix.lon);
      SpeedLimit.update(fix, course, tracker.speedKmh());
      // Błąd w nawigacji nie może przerwać zapisu pomiaru
      try {
        Navigation.update(fix);
      } catch (err) {
        console.error(err);
      }
      // Kierunek z GPS jest dokładniejszy niż liczony z przemieszczenia, gdy jedziemy
      const heading = c.speed > 1.5 && Number.isFinite(c.heading) ? c.heading : course;
      LiveMap.update({
        t: fix.t, speedKmh: tracker.speedKmh() || 0, course: heading, toTurnM: Navigation.toTurn(),
      });
      setStatus('GPS: dokładność ±' + Math.round(c.accuracy) + ' m');
      const step = drive.update(fix, tracker.speedKmh());
      if (step.stop) finishTrip();
      else if (step.start) startTrip(step.start);
      else if (trip) continueTrip(fix, step.moving);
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

  // Po włączeniu opcji ekran może zgasnąć na długim postoju, gdy nic się nie dzieje
  function idle() {
    return Storage_.settings().sleepIdle && !trip && !Recorder.showing() && !Navigation.active() &&
      Date.now() - movedAt > IDLE_MS;
  }

  // Blokada wygaszania ekranu — po wygaszeniu przeglądarka wstrzymuje GPS
  async function keepScreenOn() {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || idle()) return;
    if (wakeLock && !wakeLock.released) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) {
      // np. tryb oszczędzania baterii — aplikacja działa dalej
    }
  }

  function checkIdle() {
    if (idle() && wakeLock && !wakeLock.released) wakeLock.release().catch(() => {});
  }

  // W tle GPS pracuje tylko w czasie jazdy lub nawigacji
  function pauseGps() {
    if (trip || Navigation.active() || watchId === null) return;
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  // ---------- Zdarzenia ----------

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
      movedAt = Date.now();
      if (!ready) return;
      keepScreenOn();
      watchGps();
    } else {
      autosave();
      pauseGps();
    }
  });
  document.addEventListener('pointerdown', () => {
    movedAt = Date.now();
    if (ready) keepScreenOn();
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
      setInterval(checkIdle, 30000);
    },
    // Zapisuje trwającą jazdę i wyłącza GPS
    async shutdown() {
      ready = false;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      drive.reset();
      await finishTrip();
      if (wakeLock && !wakeLock.released) await wakeLock.release().catch(() => {});
    },
    // Natychmiastowe odświeżenie po przełączeniu widoku
    refresh: render,
    correction: () => correction,
    setCorrection(value) {
      correction = Route.clampCorrection(value);
      Storage_.saveCorrection(correction);
      render();
    },
    // Teksty nanoszone na nagranie wideo
    overlay() {
      const now = Date.now();
      const fresh = now - receivedAt < STALE_MS;
      const fix = fresh ? tracker.lastFix() : null;
      const { limit } = SpeedLimit.current();
      const mean = averages();
      return {
        speed: UI.speed(fresh ? Route.corrected(tracker.speedKmh(), correction) : null),
        average: mean.trip,
        section: section ? 'odcinek ' + mean.section : '',
        measurement: [
          trip ? 'Jazda: ' + UI.km(mean.distanceM) + ' · ' + UI.duration(mean.seconds) : '',
          section ? section.info.name : '',
        ].filter(Boolean).join(' · '),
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
