// Menu, przełączanie zakładek i konfiguracja.
(function () {
  'use strict';

  const { el } = UI;
  const menu = el('menu');
  const backdrop = el('backdrop');
  const titles = {
    measure: 'Odcinkowy pomiar',
    navigation: 'Nawigacja',
    history: 'Historia',
    replay: 'Trasa',
    recordings: 'Nagrania',
    database: 'Baza odcinków',
    settings: 'Konfiguracja',
  };

  function setMenu(open) {
    menu.classList.toggle('open', open);
    backdrop.hidden = !open;
    for (const button of document.querySelectorAll('[data-action="menu"]')) {
      button.setAttribute('aria-expanded', String(open));
    }
  }

  // Przyciski menu są w nagłówku i na ekranach pomiaru
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="menu"]')) setMenu(!menu.classList.contains('open'));
  });
  backdrop.addEventListener('click', () => setMenu(false));
  menu.addEventListener('click', (e) => {
    if (e.target.closest('a, [data-action="black"]')) setMenu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setMenu(false);
  });

  // Zakładki są w adresie (#historia), więc działa przycisk "wstecz" telefonu
  function route() {
    const [tab, id] = location.hash.slice(1).split('/');
    let view = 'measure';
    if (tab === 'nawigacja') view = 'navigation';
    else if (tab === 'historia') view = id ? 'replay' : 'history';
    else if (tab === 'nagrania') view = 'recordings';
    else if (tab === 'odcinki') view = 'database';
    else if (tab === 'konfiguracja') view = 'settings';

    History_.leave();
    Recordings.leave();
    if (view !== 'measure') Recorder.minimize();
    for (const name of Object.keys(titles)) el('view-' + name).hidden = name !== view;
    el('title').textContent = titles[view];
    document.body.dataset.view = view;
    for (const link of menu.querySelectorAll('a')) {
      const active = link.dataset.tab === (view === 'replay' ? 'history' : view);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    setMenu(false);

    Dashboard.show();
    // Po wejściu na ekran pomiaru belka pokazuje się na chwilę
    showHeader(view === 'measure');
    if (view === 'navigation') Navigation.show();
    if (view === 'history') History_.showList();
    if (view === 'replay') History_.showTrip(id);
    if (view === 'recordings') Recordings.refresh();
    if (view === 'database') Database.render();
    if (view === 'settings') {
      showSettingsTab(id);
      renderSettings();
    }
  }

  // ---------- Belka menu na ekranie pomiaru ----------

  const BAR_MS = 5000;           // tyle belka zostaje po dotknięciu
  const TAP_PX = 12;             // dalszy ruch palcem to przesuwanie, nie dotknięcie
  const measureView = el('view-measure');
  let barTimer = null;
  let pressed = null;

  function showHeader(visible) {
    clearTimeout(barTimer);
    document.body.classList.toggle('bar-shown', visible);
    if (visible) barTimer = setTimeout(() => showHeader(false), BAR_MS);
  }

  function setAutoHide() {
    document.body.classList.toggle('autohide', Boolean(Storage_.settings().autoHide));
  }

  measureView.addEventListener('pointerdown', (e) => {
    pressed = [e.clientX, e.clientY];
  });
  measureView.addEventListener('click', (e) => {
    // Przyciski, odnośniki i podgląd kamery mają własne działanie
    if (e.target.closest('button, a, input, .camera')) return;
    if (pressed && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > TAP_PX) return;
    showHeader(!document.body.classList.contains('bar-shown'));
  });
  // Dotknięcie belki przedłuża jej wyświetlanie
  document.querySelector('header').addEventListener('click',
    (e) => showHeader(!e.target.closest('[data-action="black"]')));
  setAutoHide();

  // ---------- Zakładki Konfiguracji ----------

  const settingsTabs = document.querySelectorAll('[data-settings-tab]');
  function showSettingsTab(tab) {
    const camera = tab === 'kamera';
    el('settings-general').hidden = camera;
    el('settings-camera').hidden = !camera;
    for (const button of settingsTabs) {
      button.setAttribute('aria-pressed', String((button.dataset.settingsTab === 'kamera') === camera));
    }
  }
  for (const button of settingsTabs) {
    // replace: przełączanie zakładek nie zapełnia historii przycisku "wstecz"
    button.addEventListener('click', () => location.replace('#konfiguracja' +
      (button.dataset.settingsTab === 'kamera' ? '/kamera' : '')));
  }

  // ---------- Konfiguracja ----------

  function renderSettings() {
    // Do pętli dochodzi trwający klip
    const { clipMinutes, loopClips } = Storage_.settings();
    const gigabytes = (loopClips + 1) * clipMinutes * Recorder.megabytesPerMinute() / 1000;
    el('loop-size').textContent = 'Pętla zajmie maksymalnie około ' +
      gigabytes.toFixed(1).replace('.', ',') + ' GB pamięci telefonu.';
    el('limits-state').textContent = SpeedLimit.describe();
    el('impact-state').textContent = Motion.describe();
    const correction = Measure.correction();
    el('correction').textContent = (correction > 0 ? '+' : '') + correction;
    el('correction-minus').disabled = correction <= -Route.MAX_CORRECTION;
    el('correction-plus').disabled = correction >= Route.MAX_CORRECTION;
    const gps = Measure.gpsSpeed();
    el('correction-preview').textContent = gps === null
      ? 'Brak sygnału GPS'
      : 'GPS: ' + UI.speed(gps) + ' km/h → na ekranie: ' +
        UI.speed(Route.corrected(gps, correction)) + ' km/h';
  }

  function changeCorrection(value) {
    Measure.setCorrection(value);
    renderSettings();
  }

  el('correction-minus').addEventListener('click', () => changeCorrection(Measure.correction() - 1));
  el('correction-plus').addEventListener('click', () => changeCorrection(Measure.correction() + 1));
  el('correction-reset').addEventListener('click', () => changeCorrection(0));
  const applySaving = () => document.body.classList.toggle('saving', Boolean(Storage_.settings().saving));
  applySaving();
  for (const name of ['sound', 'mapRotate', 'mapAutoZoom', 'autoHide', 'saving', 'sleepIdle', 'overlay']) {
    const box = el('setting-' + name);
    box.checked = Boolean(Storage_.settings()[name]);
    box.addEventListener('change', () => {
      Storage_.setSetting(name, box.checked);
      if (name === 'autoHide') setAutoHide();
      if (name === 'saving' || name === 'overlay') {
        applySaving();
        Recorder.restart();
        renderSettings();
      }
    });
  }
  const limits = el('setting-limits');
  limits.checked = Boolean(Storage_.settings().limits);
  limits.addEventListener('change', () => {
    SpeedLimit.setEnabled(limits.checked);
    renderSettings();
  });
  const tolerance = el('setting-tolerance');
  tolerance.value = String(Storage_.settings().limitTolerance);
  tolerance.addEventListener('change', () => Storage_.setSetting('limitTolerance', Number(tolerance.value)));

  const stopMinutes = el('setting-stop');
  stopMinutes.value = String(Storage_.settings().stopMinutes);
  stopMinutes.addEventListener('change', () => Storage_.setSetting('stopMinutes', Number(stopMinutes.value)));
  for (const [id, name] of [['setting-resolution', 'resolution'], ['setting-fps', 'fps']]) {
    const select = el(id);
    select.value = String(Storage_.settings()[name]);
    select.addEventListener('change', () => {
      Storage_.setSetting(name, Number(select.value));
      Recorder.restart();
      renderSettings();
    });
  }

  const edge = el('setting-edge');
  edge.value = String(Storage_.settings().edge);
  Fit.setEdge(Storage_.settings().edge);
  edge.addEventListener('change', () => {
    Storage_.setSetting('edge', Number(edge.value));
    Fit.setEdge(Number(edge.value));
  });

  const approach = el('setting-approach');
  approach.value = String(Storage_.settings().approachM);
  approach.addEventListener('change', () => Storage_.setSetting('approachM', Number(approach.value)));
  el('alert-test').addEventListener('click', Alerts.test);

  const recording = el('setting-recording');
  recording.checked = Boolean(Storage_.settings().recording);
  recording.addEventListener('change', () => {
    Recorder.setEnabled(recording.checked);
    Motion.update(true);
    renderSettings();
  });
  // Krótsza pętla usuwa starsze nagrania, więc przed zmianą pytamy
  function loopSetting(id, name) {
    const select = el(id);
    const show = () => {
      select.value = String(Storage_.settings()[name]);
      select.dispatchEvent(new Event('change'));
    };
    const apply = (value) => {
      Storage_.setSetting(name, value);
      show();
      renderSettings();
    };
    select.value = String(Storage_.settings()[name]);
    select.addEventListener('change', async () => {
      const value = Number(select.value);
      if (value === Storage_.settings()[name]) return;
      // Do czasu decyzji obowiązuje i jest widoczne dotychczasowe ustawienie
      select.value = String(Storage_.settings()[name]);
      let lost;
      try {
        lost = await Recorder.excess({ ...Storage_.settings(), [name]: value });
      } catch (err) {
        console.error(err);
        UI.toast('Nie można sprawdzić nagrań — ustawienie bez zmian');
        return;
      }
      if (!lost.length) {
        apply(value);
        return;
      }
      const size = Math.round(lost.reduce((sum, c) => sum + c.size, 0) / 1e6);
      Sheet.choose('Nagrania, które nie zmieszczą się w nowej pętli: ' + lost.length + ' (' + size + ' MB)', [
        { value: 'keep', label: 'Zachowaj je w „Zapisanych”' },
        { value: 'delete', label: 'Usuń je z telefonu' },
        { value: 'cancel', label: 'Anuluj zmianę' },
      ], async (choice) => {
        if (choice === 'cancel') return;
        try {
          if (choice === 'keep') {
            for (const clip of lost) await VideoStore.update(clip.id, { saved: true });
          }
          apply(value);
          await Recorder.prune();
        } catch (err) {
          console.error(err);
          UI.toast('Nie udało się zmienić nagrań');
        }
      });
    });
    show();
  }
  loopSetting('setting-clip', 'clipMinutes');
  loopSetting('setting-loop', 'loopClips');

  const impact = el('setting-impact');
  impact.value = String(Storage_.settings().impactG);
  impact.addEventListener('change', () => {
    Storage_.setSetting('impactG', Number(impact.value));
    Motion.resetPeak();
    Motion.update(true);
    renderSettings();
  });
  el('impact-info').addEventListener('click', () => Sheet.info('Wykrywanie uderzenia',
    'Po wykryciu uderzenia trwające nagranie jest automatycznie zachowywane. ' +
    'Im wyższa czułość, tym słabszy wstrząs wystarczy. ' +
    'Jeśli zapisują się nagrania po dziurach i progach, zmniejsz czułość.'));
  el('impact-reset').addEventListener('click', () => {
    Motion.resetPeak();
    renderSettings();
  });

  setInterval(() => {
    if (!el('view-settings').hidden) renderSettings();
  }, 1000);

  el('about-version').textContent = 'Wersja ' + RELEASE.version + ' z ' + RELEASE.date;
  el('about-news').addEventListener('click',
    () => Sheet.list('Co nowego w wersji ' + RELEASE.version, RELEASE.notes));
  // Sprawdzenie odbywa się na ekranie startowym, więc uruchamiamy aplikację od nowa
  // Trwająca jazda zapisze się przy przeładowaniu
  el('about-update').addEventListener('click', () => location.reload());

  // Listy w stylu aplikacji — po ustawieniu wartości początkowych
  for (const select of document.querySelectorAll('select')) Sheet.enhance(select);

  window.addEventListener('hashchange', route);
  // Układ widać od razu, także pod ekranem startowym
  Dashboard.render();
  // Najpierw ekran startowy (aktualizacje) i porządek w przerwanych pomiarach,
  // dopiero potem GPS i kamera
  route();
  Startup.run()
    // Pomiar i kamera ruszają tylko w jednym oknie; przejęcie najpierw je zatrzymuje
    .then(() => Instance.acquire(() => Promise.all([Measure.shutdown(), Recorder.shutdown()])))
    .then(() => Storage_.recoverTrips())
    .catch(console.error)
    .then(() => {
      Database.load().catch(console.error);
      Measure.init();
      Navigation.init();
      route();
      Recorder.init();
      showHeader(true);
      Motion.update(false);
      if (Motion.needsTap()) UI.toast('Dotknij ekranu, aby włączyć wykrywanie uderzeń');
    });
})();
