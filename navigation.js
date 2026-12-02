// Nawigacja: cel, trasa, pasek i moduły wskazówek, głos i przeliczanie po zjechaniu.
(function (root) {
  'use strict';

  const { el } = UI;
  const KEY = 'odcinkowy.route';
  const SEARCH_DELAY_MS = 600;     // czekamy, aż użytkownik przestanie pisać
  const MIN_QUERY = 3;
  const REQUEST_GAP_MS = 1200;     // serwer tras: najwyżej jedno zapytanie na sekundę
  const TIMEOUT_MS = 20000;
  const OFF_FIXES = 4;             // tyle kolejnych odczytów poza trasą to zjazd z niej
  const ARRIVE_M = 40;
  const COURSE_KMH = 10;           // szybciej kierunek jazdy jest wiarygodny
  const SECTION_NOTICE_M = 20000;
  const AUTO_GAP_MS = 15000;       // odstęp między automatycznymi przeliczeniami
  const MAX_AUTO_GAP_MS = 2 * 60000;
  const BACK_FIXES = 5;            // tyle odczytów na trasie przywraca krótki odstęp
  const ROUTE_AGE_MS = 24 * 3600000; // starszej trasy nie przywracamy

  const overlay = el('search-overlay');
  const view = el('view-measure');
  const bar = el('nav-bar');

  let trip = null;                 // wybrana trasa
  let along = [];                  // długości do kolejnych punktów trasy
  let measured = [];               // odcinki pomiarowe na trasie
  let allSections = [];
  let place = null;                // ostatni postęp
  let offCount = 0;
  let arrived = false;
  let confirmClose = false;        // czy "✕" czeka na drugie dotknięcie
  let closeTimer = null;
  let routing = null;              // trwające zapytanie o trasę
  const warnedSections = new Set();
  let announcer = Nav.createAnnouncer(warnedSections);
  let autoAt = 0;                  // kiedy wolno przeliczyć automatycznie
  let autoGap = AUTO_GAP_MS;
  let onCount = 0;
  let offAnnounced = false;
  let requestedAt = 0;
  let preview = null;              // mapa w zakładce Nawigacja
  const listeners = [];

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  const distance = UI.distance;

  function duration(seconds) {
    const minutes = Math.max(1, Math.round(seconds / 60));
    return minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min';
  }

  const arrival = (seconds) => new Date(Date.now() + seconds * 1000)
    .toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

  const message = (text) => { el('nav-state').textContent = text; };

  // ---------- Trasa ----------

  function speak(text) {
    if (Storage_.settings().voice) Speech.say(text);
  }

  function forget() {
    try { localStorage.removeItem(KEY); } catch (e) { /* pamięć niedostępna */ }
  }

  function setTrip(next) {
    // Nowy cel zaczyna zapowiedzi od zera, przeliczenie tej samej trasy już nie
    if (!next || !trip || !Nav.samePlace(trip.destination, next.destination)) warnedSections.clear();
    announcer = Nav.createAnnouncer(warnedSections);
    offAnnounced = false;
    onCount = 0;
    trip = next;
    along = trip ? Nav.measure(trip.points) : [];
    measured = trip ? Nav.onRoute(trip, along, allSections) : [];
    place = null;
    offCount = 0;
    arrived = false;
    confirmClose = false;
    if (trip) Storage_.write(KEY, { ...trip, savedAt: trip.savedAt || (trip.savedAt = Date.now()) });
    else forget();
    const fix = Measure.position();
    if (trip && fix) place = Nav.progress(trip, along, fix, 0);
    changed();
  }

  // Odświeża pasek, opis trasy i mapy
  function changed() {
    showGuidance();
    showSummary();
    drawPreview();
    for (const listener of listeners) listener();
  }

  async function getJson(url, signal) {
    const response = await fetch(url, { signal: signal || AbortSignal.timeout(TIMEOUT_MS) });
    // Serwer tras przy błędzie 400 opisuje powód w treści
    if (!response.ok && response.status !== 400) throw new Error('Serwer: ' + response.status);
    return response.json();
  }

  // Porzuca trwające zapytanie o trasę
  function cancelRouting() {
    routing?.abort();
    routing = null;
    el('nav-recalculate').disabled = false;
    message('');
  }

  // auto: przeliczenie po zjechaniu z trasy, bez komunikatów o błędach na ekranie.
  // Wybór użytkownika zawsze zastępuje trwające zapytanie.
  async function plan(destination, auto = false) {
    if (routing && auto) return;
    const fix = Measure.position();
    if (!fix) {
      message('Brak sygnału GPS — nie wiadomo, skąd wyznaczyć trasę.');
      if (!auto) UI.toast('Brak sygnału GPS');
      return;
    }
    cancelRouting();
    const request = new AbortController();
    routing = request;
    const timeout = setTimeout(() => request.abort(), TIMEOUT_MS);
    message('Wyznaczam trasę…');
    el('nav-recalculate').disabled = true;
    showGuidance();
    try {
      await new Promise((r) => setTimeout(r, Math.max(0, requestedAt + REQUEST_GAP_MS - Date.now())));
      if (routing !== request) return;
      requestedAt = Date.now();
      const course = fix.speedKmh >= COURSE_KMH ? fix.course : null;
      const next = Nav.route(await getJson(Nav.routeUrl(fix, destination, course), request.signal), destination);
      if (routing !== request) return;
      if (!next) {
        const text = 'Nie znaleziono trasy do tego miejsca (albo już tam jesteś).';
        message(text);
        if (!auto) UI.toast(text);
        return;
      }
      message('');
      setTrip(next);
      if (!auto) Places.visited(destination);
    } catch (err) {
      if (routing !== request) return;
      console.error(err);
      message('Nie udało się wyznaczyć trasy. Sprawdź internet i spróbuj ponownie.');
      if (!auto) UI.toast('Nie udało się wyznaczyć trasy');
    } finally {
      clearTimeout(timeout);
      if (routing === request) {
        routing = null;
        el('nav-recalculate').disabled = false;
        showGuidance();
      }
    }
  }

  // ---------- Wyszukiwanie ----------

  // Pole z podpowiedziami: w zakładce Nawigacja i w oknie otwieranym z ekranu pomiaru
  function createSearch({ input, results, home, say, pick }) {
    let timer = null;
    let current = null;            // trwające zapytanie

    function reset() {
      clearTimeout(timer);
      current?.abort();
      current = null;
      results.replaceChildren();
      home.hidden = false;
      say('');
    }

    async function search(text) {
      current?.abort();
      const abort = new AbortController();
      current = abort;
      const timeout = setTimeout(() => abort.abort(), TIMEOUT_MS);
      say('Szukam…');
      try {
        const found = Nav.places(await getJson(Nav.searchUrl(text, Measure.position()), abort.signal));
        if (current !== abort) return;
        home.hidden = found.length > 0;
        say(found.length ? '' : 'Nic nie znaleziono.');
        results.replaceChildren(...found.map((item) => {
          const button = node('button', 'trip');
          button.type = 'button';
          button.append(node('strong', '', item.name), node('span', 'trip-average', '›'),
            node('span', 'trip-details', item.details));
          button.addEventListener('click', () => {
            input.value = '';
            reset();
            input.blur();
            pick({ name: item.name, details: item.details, lat: item.lat, lon: item.lon });
          });
          const row = node('li');
          row.append(button);
          return row;
        }));
      } catch (err) {
        if (current !== abort) return;
        console.warn(err);
        say('Nie można wyszukać. Sprawdź internet.');
      } finally {
        clearTimeout(timeout);
      }
    }

    input.addEventListener('input', () => {
      const text = input.value.trim();
      if (text.length < MIN_QUERY) {
        reset();
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => search(text), SEARCH_DELAY_MS);
    });
    input.form.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(timer);
      if (input.value.trim().length >= MIN_QUERY) search(input.value.trim());
    });
    return { reset };
  }

  createSearch({
    input: el('nav-query'), results: el('nav-results'), home: el('nav-places'), say: message, pick: plan,
  });


  const quick = createSearch({
    input: el('so-query'),
    results: el('so-results'),
    home: el('so-places'),
    say: (text) => { el('so-state').textContent = text; },
    pick: driveTo,
  });

  // Cel wybrany z ekranu pomiaru
  function driveTo(destination) {
    closeSearch();
    UI.toast('Wyznaczam trasę…');
    plan(destination);
  }

  // W module wystarczy jedno dotknięcie, więc przed zmianą trwającej trasy pytamy
  function pickFromModule(destination) {
    if (!trip || arrived || Nav.samePlace(trip.destination, destination)) {
      driveTo(destination);
      return;
    }
    Sheet.choose('Zmienić cel na: ' + (destination.label || destination.name) + '?',
      [{ value: 'yes', label: 'Zmień cel' }], () => driveTo(destination));
  }

  function showPlaces() {
    // Z listy w zakładce i w oknie wybór jest świadomy, więc od razu wyznaczamy trasę
    Places.render(el('nav-places'), plan, { clearable: true });
    Places.render(el('so-places'), driveTo);
    showPlaceModules();
  }

  function showPlaceModules() {
    for (const box of Dashboard.all('places')) {
      Places.render(box.querySelector('.places-list'), pickFromModule);
    }
  }

  function openSearch() {
    el('so-query').value = '';
    quick.reset();
    overlay.hidden = false;
    // Od razu, w czasie dotknięcia — inaczej telefon nie otworzy klawiatury
    el('so-query').focus();
  }

  function closeSearch() {
    quick.reset();
    el('so-query').blur();
    overlay.hidden = true;
  }

  // ---------- Widok ----------

  function showSummary() {
    el('nav-trip').hidden = !trip;
    if (!trip) return;
    el('nav-destination').textContent = trip.destination.name;
    el('nav-details').textContent = trip.destination.details;
    const meters = place ? place.remainingM : trip.distanceM;
    const seconds = place ? place.remainingS : trip.seconds;
    el('nav-summary').textContent = distance(meters) + ' · ' + duration(seconds) + ' · na miejscu ok. ' + arrival(seconds);
    el('nav-sections').textContent = measured.length
      ? 'Odcinkowe pomiary na trasie: ' + measured.length + ' (' +
        measured.map((m) => m.section.name + ' — od ' + distance(m.from) + ' trasy').join('; ') + ')'
      : 'Na trasie nie ma odcinkowych pomiarów z bazy.';
    el('nav-favorite').textContent = Places.isFavorite(trip.destination)
      ? '★ W ulubionych' : '☆ Dodaj do ulubionych';
    const dashboardHasMap = ['portrait', 'landscape'].every((key) =>
      Dashboard.screens(key).some((tree) => Layout.modules(tree).includes('map')));
    el('nav-add-map').hidden = dashboardHasMap;
  }

  function drawPreview() {
    if (!trip || el('view-navigation').hidden) return;
    if (!preview) {
      const map = UI.createMap(el('nav-map'));
      preview = { map, layer: L.layerGroup().addTo(map) };
    }
    preview.map.invalidateSize();
    preview.layer.clearLayers();
    draw(preview.layer);
    preview.map.fitBounds(L.latLngBounds(trip.points), { padding: [20, 20], animate: false });
  }

  // Trasa, odcinki pomiarowe na niej (czerwone) i cel
  function draw(layer) {
    if (!trip) return;
    L.polyline(trip.points, { color: '#7b2ff7', weight: 6, opacity: 0.75 }).addTo(layer);
    for (const m of measured) {
      const part = trip.points.filter((_, i) => along[i] >= m.from && along[i] <= m.to);
      L.polyline(part, { color: '#d4202c', weight: 6 }).addTo(layer);
    }
    L.circleMarker([trip.destination.lat, trip.destination.lon],
      { radius: 9, color: '#fff', weight: 3, fillColor: '#d4202c', fillOpacity: 1 }).addTo(layer);
  }

  // Co pokazać w pasku i w module wskazówki
  function guidance() {
    const state = { arrow: '…', distance: '', text: 'Czekam na GPS', details: trip.destination.name, off: false };
    if (arrived) return { ...state, arrow: '⚑', text: 'Cel osiągnięty' };
    if (offCount >= OFF_FIXES) {
      return {
        ...state,
        arrow: '!',
        text: routing ? 'Przeliczam trasę…' : 'Poza trasą',
        details: distance(place.off) + ' od trasy',
        off: true,
      };
    }
    if (!place) return state;
    const ahead = measured.find((m) => m.to > place.along);
    const toSection = ahead ? ahead.from - place.along : Infinity;
    return {
      ...state,
      arrow: place.next.arrow,
      ring: place.next.ring || null,
      distance: distance(place.toNextM),
      text: place.next.text,
      details: distance(place.remainingM) + ' · ' + duration(place.remainingS) + ' · ' + arrival(place.remainingS) +
        (toSection > 0 && toSection <= SECTION_NOTICE_M ? ' · pomiar za ' + distance(toSection) : ''),
    };
  }

  // Pasek wskazówek nad ekranami oraz moduły "Wskazówka skrętu" i "Szukaj celu"
  function showGuidance() {
    const state = trip ? guidance() : null;
    // Na ekranie z modułem wskazówki pasek byłby powtórzeniem
    bar.hidden = !trip || Boolean(Dashboard.current('turn'));
    bar.classList.toggle('off', Boolean(state?.off));
    if (state) {
      el('nav-bar-arrow').textContent = state.arrow;
      // Nazwa ulicy w osobnym, wyraźnym wierszu; w tytule tylko odległość i manewr
      const [action, ...road] = state.text.split(' — ');
      // Rondo: krótko, żeby tytuł zmieścił się w jednym wierszu
      const maneuver = state.ring ? state.ring.n + '. zjazd z ronda' : action;
      el('nav-bar-title').textContent = [state.distance, state.distance ? maneuver : state.text].filter(Boolean).join(' · ');
      el('nav-bar-street').textContent = state.distance ? road.join(' — ') : '';
      el('nav-bar-details').textContent = state.details;
    }
    for (const box of Dashboard.all('turn')) {
      box.classList.toggle('empty', !state);
      box.classList.toggle('off', Boolean(state?.off));
      for (const key of ['distance', 'text', 'details']) {
        box.querySelector('.turn-' + key).textContent = state ? state[key] : '';
      }
      // Rondo z odnogami zamiast jednego znaku
      const arrow = box.querySelector('.turn-arrow');
      const key = state?.ring ? JSON.stringify(state.ring) : state?.arrow || '';
      if (arrow.dataset.key !== key) {
        arrow.dataset.key = key;
        arrow.replaceChildren();
        if (state?.ring) arrow.append(Roundabout.icon(state.ring));
        else arrow.textContent = state ? state.arrow : '';
      }
      if (!state) box.querySelector('.turn-text').textContent = 'Brak trasy';
    }
    for (const box of Dashboard.all('search')) {
      box.querySelector('.search-current').textContent = trip ? 'Cel: ' + trip.destination.name : '';
    }
    const voice = Storage_.settings().voice;
    for (const button of view.querySelectorAll('.nav-voice')) {
      button.textContent = voice ? '🔊' : '🔇';
      button.setAttribute('aria-pressed', String(voice));
    }
    for (const button of view.querySelectorAll('.nav-recalculate')) button.hidden = !state?.off || Boolean(routing);
    for (const button of view.querySelectorAll('.nav-close')) button.textContent = confirmClose ? 'Zakończ?' : '✕';
  }

  // Zjazd z trasy: przeliczamy sami (coraz rzadziej, jeśli to nie pomaga) albo informujemy
  function leftRoute(speedKmh) {
    const auto = Storage_.settings().reroute;
    if (auto && speedKmh >= COURSE_KMH && !routing && Date.now() >= autoAt && navigator.onLine) {
      autoAt = Date.now() + autoGap;
      autoGap = Math.min(MAX_AUTO_GAP_MS, autoGap * 2);
      if (!offAnnounced) speak('Przeliczam trasę.');
      offAnnounced = true;
      plan(trip.destination, true);
    } else if (!auto && !offAnnounced) {
      offAnnounced = true;
      speak('Poza trasą.');
    }
  }

  function setVoice(on) {
    Storage_.setSetting('voice', on);
    el('setting-voice').checked = on;
    if (on) Speech.say('Komunikaty głosowe włączone.');
    else Speech.stop();
    showGuidance();
    showVoiceState();
  }

  const showVoiceState = () => {
    el('voice-state').textContent = Storage_.settings().voice ? Speech.problem() : '';
  };

  // Zakończenie przez użytkownika ucisza też trwający komunikat
  function end() {
    cancelRouting();
    Speech.stop();
    setTrip(null);
  }

  // Zakończenie z ekranu pomiaru wymaga drugiego dotknięcia, żeby nie przerwać trasy przypadkiem
  function askToEnd() {
    clearTimeout(closeTimer);
    const confirmed = confirmClose || arrived;
    confirmClose = !confirmed;
    if (confirmed) {
      end();
      return;
    }
    closeTimer = setTimeout(() => {
      confirmClose = false;
      showGuidance();
    }, 4000);
    showGuidance();
  }

  // ---------- Zdarzenia ----------

  const recalculate = () => trip && plan(trip.destination);
  // Moduły powstają od nowa przy zmianie układu, więc kliknięcia łapiemy wyżej
  view.addEventListener('click', (e) => {
    if (e.target.closest('.nav-recalculate')) recalculate();
    else if (e.target.closest('.nav-voice')) setVoice(!Storage_.settings().voice);
    else if (e.target.closest('.nav-close')) askToEnd();
    else if (e.target.closest('.search-open, .turn-empty')) openSearch();
  });
  el('so-close').addEventListener('click', closeSearch);
  window.addEventListener('hashchange', closeSearch);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSearch();
  });
  el('nav-recalculate').addEventListener('click', recalculate);
  el('nav-end').addEventListener('click', end);
  el('nav-favorite').addEventListener('click', () => trip && Places.toggle(trip.destination));
  Places.onChange(() => {
    showPlaces();
    showSummary();
  });
  Dashboard.onChange(showPlaceModules);
  el('setting-voice').addEventListener('change', (e) => setVoice(e.target.checked));
  el('setting-reroute').addEventListener('change', (e) => {
    Storage_.setSetting('reroute', e.target.checked);
    autoAt = 0;
    autoGap = AUTO_GAP_MS;
  });
  el('voice-test').addEventListener('click', () => {
    Speech.say('Za 500 metrów skręć w prawo.');
    el('voice-state').textContent = Speech.problem();
  });
  Dashboard.onChange(showGuidance);
  // Dopisuje ekran z mapą i przyciskami tam, gdzie mapy jeszcze nie ma
  el('nav-add-map').addEventListener('click', () => {
    let added = 0;
    for (const key of ['portrait', 'landscape']) {
      const screens = Dashboard.screens(key);
      if (screens.some((tree) => Layout.modules(tree).includes('map'))) continue;
      const next = Layout.addScreen(screens);
      if (next === screens) continue;
      Dashboard.save(key, Layout.addBeside(next, next.length - 1, '', 'col', 'map'));
      added++;
    }
    UI.toast(added ? 'Dodano ekran z mapą — przewiń do niego na ekranie pomiaru'
      : 'Brak miejsca na nowy ekran');
    showSummary();
  });

  root.Navigation = {
    init() {
      showPlaces();
      el('setting-voice').checked = Boolean(Storage_.settings().voice);
      el('setting-reroute').checked = Boolean(Storage_.settings().reroute);
      Database.onChange((list) => {
        allSections = list;
        if (trip) measured = Nav.onRoute(trip, along, allSections);
        changed();
      });
      const saved = Storage_.read(KEY, null);
      const usable = saved?.points?.length > 1 && saved.maneuvers?.length && saved.destination &&
        saved.distanceM > 0 && Date.now() - (saved.savedAt || 0) < ROUTE_AGE_MS;
      if (usable) setTrip(saved);
      else forget();
    },
    // fix: dobry odczyt GPS
    update(fix) {
      if (!trip || arrived) return;
      place = Nav.progress(trip, along, fix, place?.along);
      offCount = place.off > Math.max(Nav.LOST_M, fix.accuracy) ? offCount + 1 : 0;
      arrived = offCount === 0 && place.remainingM <= ARRIVE_M;
      showGuidance();
      if (!el('view-navigation').hidden) showSummary();
      const speedKmh = Measure.position()?.speedKmh || 0;
      if (arrived) {
        // Po dojechaniu trasa nie wraca przy następnym uruchomieniu
        forget();
        speak('Cel osiągnięty.');
      } else if (offCount >= OFF_FIXES) {
        onCount = 0;
        leftRoute(speedKmh);
      } else if (offCount === 0) {
        if (++onCount >= BACK_FIXES) {
          autoGap = AUTO_GAP_MS;
          offAnnounced = false;
        }
        const text = announcer.update(place, speedKmh, measured);
        if (text) speak(text);
      }
    },
    show() {
      showVoiceState();
      showSummary();
      drawPreview();
    },
    draw,
    // Skrót wskazówki dla czarnego ekranu albo null, gdy nie ma trasy
    compact() {
      if (!trip) return null;
      const state = guidance();
      return {
        arrow: state.arrow,
        ring: state.ring || null,
        distance: state.distance,
        // Nazwa lub numer drogi, na którą prowadzi manewr (po myślniku w opisie)
        street: state.distance ? state.text.split(' — ').slice(1).join(' — ') : '',
        // Opis tylko wtedy, gdy sama strzałka z odległością nie wystarcza
        note: state.distance ? (state.ring ? state.ring.n + '. zjazd' : '') : state.text,
        exit: state.arrow === '↺' ? /nr (\d+)/.exec(state.text)?.[1] || '' : '',
      };
    },
    active: () => Boolean(trip) && !arrived,
    // Odległość do najbliższego manewru albo null, gdy nie prowadzimy
    toTurn: () => (trip && place && !arrived && offCount < OFF_FIXES ? place.toNextM : null),
    onChange: (listener) => listeners.push(listener),
  };
})(this);
