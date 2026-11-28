// Zakładka "Nawigacja": cel, trasa, pasek wskazówek, głos i przeliczanie po zjechaniu.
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

  const input = el('nav-query');
  const results = el('nav-results');
  const bar = el('nav-bar');

  let trip = null;                 // wybrana trasa
  let along = [];                  // długości do kolejnych punktów trasy
  let measured = [];               // odcinki pomiarowe na trasie
  let allSections = [];
  let place = null;                // ostatni postęp
  let offCount = 0;
  let arrived = false;
  let searchTimer = null;
  let searchAbort = null;
  let routing = false;
  let version = 0;                 // numer trasy; spóźnione odpowiedzi pomijamy
  let announcer = Nav.createAnnouncer();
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

  const distance = (m) => (m >= 10000 ? Math.round(m / 1000) + ' km'
    : m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km'
      : Math.round(m / 10) * 10 + ' m');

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

  function setTrip(next) {
    version++;
    announcer = Nav.createAnnouncer();
    offAnnounced = false;
    onCount = 0;
    trip = next;
    along = trip ? Nav.measure(trip.points) : [];
    measured = trip ? Nav.onRoute(trip, along, allSections) : [];
    place = null;
    offCount = 0;
    arrived = false;
    if (trip) Storage_.write(KEY, trip);
    else {
      try { localStorage.removeItem(KEY); } catch (e) { /* pamięć niedostępna */ }
    }
    const fix = Measure.position();
    if (trip && fix) place = Nav.progress(trip, along, fix, 0);
    changed();
  }

  // Odświeża pasek, opis trasy i mapy
  function changed() {
    showBar();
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

  // auto: przeliczenie po zjechaniu z trasy, bez komunikatów o błędach na ekranie
  async function plan(destination, auto = false) {
    if (routing) return;
    const fix = Measure.position();
    if (!fix) {
      message('Brak sygnału GPS — nie wiadomo, skąd wyznaczyć trasę.');
      if (!auto) UI.toast('Brak sygnału GPS');
      return;
    }
    routing = true;
    const started = version;
    message('Wyznaczam trasę…');
    el('nav-recalculate').disabled = true;
    showBar();
    try {
      await new Promise((r) => setTimeout(r, Math.max(0, requestedAt + REQUEST_GAP_MS - Date.now())));
      requestedAt = Date.now();
      const course = fix.speedKmh >= COURSE_KMH ? fix.course : null;
      const next = Nav.route(await getJson(Nav.routeUrl(fix, destination, course)), destination);
      // W międzyczasie nawigację zakończono albo zmieniono
      if (version !== started) return;
      if (!next) {
        message('Nie znaleziono trasy do tego miejsca.');
        return;
      }
      message('');
      setTrip(next);
    } catch (err) {
      console.error(err);
      message('Nie udało się wyznaczyć trasy. Sprawdź internet i spróbuj ponownie.');
      if (!auto) UI.toast('Nie udało się wyznaczyć trasy');
    } finally {
      routing = false;
      el('nav-recalculate').disabled = false;
      showBar();
    }
  }

  // ---------- Wyszukiwanie ----------

  async function search(text) {
    searchAbort?.abort();
    const abort = new AbortController();
    searchAbort = abort;
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    message('Szukam…');
    try {
      const found = Nav.places(await getJson(Nav.searchUrl(text, Measure.position()), abort.signal));
      if (searchAbort !== abort) return;
      message(found.length ? '' : 'Nic nie znaleziono.');
      results.replaceChildren(...found.map((item) => {
        const button = node('button', 'trip');
        button.type = 'button';
        button.append(node('strong', '', item.name), node('span', 'trip-average', '›'),
          node('span', 'trip-details', item.details));
        button.addEventListener('click', () => {
          results.replaceChildren();
          input.blur();
          plan({ name: item.name, details: item.details, lat: item.lat, lon: item.lon });
        });
        const row = node('li');
        row.append(button);
        return row;
      }));
    } catch (err) {
      if (searchAbort !== abort) return;
      console.warn(err);
      message('Nie można wyszukać. Sprawdź internet.');
    } finally {
      clearTimeout(timer);
    }
  }

  function typed() {
    clearTimeout(searchTimer);
    const text = input.value.trim();
    if (text.length < MIN_QUERY) {
      searchAbort?.abort();
      searchAbort = null;
      results.replaceChildren();
      message('');
      return;
    }
    searchTimer = setTimeout(() => search(text), SEARCH_DELAY_MS);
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

  // Pasek wskazówek nad ekranami pomiaru
  function showBar() {
    bar.hidden = !trip;
    if (!trip) return;
    const off = offCount >= OFF_FIXES;
    bar.classList.toggle('off', off);
    el('nav-bar-recalculate').hidden = !off || routing;
    const voice = Storage_.settings().voice;
    el('nav-bar-voice').textContent = voice ? '🔊' : '🔇';
    el('nav-bar-voice').setAttribute('aria-pressed', String(voice));
    let arrow = '…';
    let title = 'Czekam na GPS';
    let details = trip.destination.name;
    if (arrived) {
      arrow = '⚑';
      title = 'Cel osiągnięty';
    } else if (off) {
      arrow = '!';
      title = routing ? 'Przeliczam trasę…' : 'Poza trasą';
      details = distance(place.off) + ' od trasy';
    } else if (place) {
      arrow = place.next.arrow;
      title = distance(place.toNextM) + ' · ' + place.next.text;
      const ahead = measured.find((m) => m.to > place.along);
      const toSection = ahead ? ahead.from - place.along : Infinity;
      details = distance(place.remainingM) + ' · ' + duration(place.remainingS) + ' · ' + arrival(place.remainingS) +
        (toSection > 0 && toSection <= SECTION_NOTICE_M ? ' · pomiar za ' + distance(toSection) : '');
    }
    el('nav-bar-arrow').textContent = arrow;
    el('nav-bar-title').textContent = title;
    el('nav-bar-details').textContent = details;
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
    showBar();
    showVoiceState();
  }

  const showVoiceState = () => {
    el('voice-state').textContent = Storage_.settings().voice ? Speech.problem() : '';
  };

  // ---------- Zdarzenia ----------

  input.addEventListener('input', typed);
  el('nav-form').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(searchTimer);
    if (input.value.trim().length >= MIN_QUERY) search(input.value.trim());
  });
  for (const id of ['nav-recalculate', 'nav-bar-recalculate']) {
    el(id).addEventListener('click', () => trip && plan(trip.destination));
  }
  // Zakończenie przez użytkownika ucisza też trwający komunikat
  function end() {
    Speech.stop();
    setTrip(null);
  }
  el('nav-end').addEventListener('click', end);
  el('nav-bar-voice').addEventListener('click', () => setVoice(!Storage_.settings().voice));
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
  // Zakończenie z paska wymaga drugiego dotknięcia, żeby nie przerwać trasy przypadkiem
  const close = el('nav-bar-close');
  let closeTimer = null;
  close.addEventListener('click', () => {
    clearTimeout(closeTimer);
    const confirmed = close.dataset.confirm || arrived;
    delete close.dataset.confirm;
    close.textContent = '✕';
    if (confirmed) {
      end();
    } else {
      close.dataset.confirm = '1';
      close.textContent = 'Zakończ?';
      closeTimer = setTimeout(() => {
        delete close.dataset.confirm;
        close.textContent = '✕';
      }, 4000);
    }
  });
  // Dopisuje ekran z mapą i przyciskami tam, gdzie mapy jeszcze nie ma
  el('nav-add-map').addEventListener('click', () => {
    let added = 0;
    for (const key of ['portrait', 'landscape']) {
      const screens = Dashboard.screens(key);
      if (screens.some((tree) => Layout.modules(tree).includes('map'))) continue;
      const next = Layout.addScreen(screens);
      if (next === screens) continue;
      // Nowy ekran ma tylko przyciski; mapę wstawiamy nad nimi
      const index = next.length - 1;
      const withMap = Layout.addBeside(next, index, '', 'col', 'map');
      Dashboard.save(key, Layout.setRatio(Layout.flip(withMap, index, ''), index, '', 0.85));
      added++;
    }
    UI.toast(added ? 'Dodano ekran z mapą — przewiń do niego na ekranie pomiaru'
      : 'Brak miejsca na nowy ekran');
    showSummary();
  });

  root.Navigation = {
    init() {
      el('setting-voice').checked = Boolean(Storage_.settings().voice);
      el('setting-reroute').checked = Boolean(Storage_.settings().reroute);
      Database.onChange((list) => {
        allSections = list;
        if (trip) measured = Nav.onRoute(trip, along, allSections);
        changed();
      });
      const saved = Storage_.read(KEY, null);
      if (saved?.points?.length > 1 && saved.maneuvers?.length && saved.destination) setTrip(saved);
    },
    // fix: dobry odczyt GPS
    update(fix) {
      if (!trip || arrived) return;
      place = Nav.progress(trip, along, fix, place?.along);
      offCount = place.off > Math.max(Nav.LOST_M, fix.accuracy) ? offCount + 1 : 0;
      arrived = offCount === 0 && place.remainingM <= ARRIVE_M;
      showBar();
      const speedKmh = Measure.position()?.speedKmh || 0;
      if (arrived) {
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
    onChange: (listener) => listeners.push(listener),
  };
})(this);
