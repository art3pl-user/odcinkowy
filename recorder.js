// Wideorejestrator: obraz z kamery z naniesionymi pomiarami, nagrywany w pętli.
(function (root) {
  'use strict';

  // Rozdzielczości (16:9) i przepływność przy 24 klatkach na sekundę
  const SIZES = {
    480: { width: 854, height: 480, bitrate: 1000000 },
    540: { width: 960, height: 540, bitrate: 1400000 },
    720: { width: 1280, height: 720, bitrate: 2500000 },    // ok. 19 MB/min
    1080: { width: 1920, height: 1080, bitrate: 5000000 },
  };
  const CHUNK_MS = 2000;         // co tyle obraz trafia do pamięci telefonu
  const DATA_MS = 500;           // tak często odświeżamy napisy na obrazie
  const NEAR_START_S = 30;       // "Zapisz" tuż po zmianie klipu zachowuje też poprzedni
  const AFTER_IMPACT_S = 30;     // tyle nagrania po uderzeniu zachowujemy co najmniej
  const IMPACT_LABEL_MS = 5000;  // napis o uderzeniu na obrazie
  const TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm'];

  const { el } = UI;
  const canvas = el('camera-canvas');
  const context = canvas.getContext('2d');
  const video = el('camera-video');
  const portrait = window.matchMedia('(orientation: portrait)');
  let stream = null;
  let output = null;             // strumień z płótna
  let current = null;            // trwający klip
  let previous = null;           // poprzedni klip
  let timer = null;
  let generation = 0;            // unieważnia spóźnione uruchomienia kamery
  let starting = false;
  let ready = false;             // po uporządkowaniu przerwanych nagrań
  let keepUntil = 0;             // klipy zaczęte przed tą chwilą są zachowywane
  let impactLabel = { text: '', until: 0 };
  let showing = false;           // czy okna kamery mają obraz
  let full = false;              // podgląd na pełnym ekranie
  let stateText = '● REC';
  let mode = null;               // ustawienia trwającego nagrywania
  let overlay = null;            // napisy na obrazie i chwila ich odczytu
  let overlayAt = 0;
  let previewAt = 0;
  let freeing = null;            // trwające zwalnianie miejsca

  const settings = () => Storage_.settings();
  function wantedMode() {
    const { resolution, fps, overlay: captions, saving } = settings();
    const size = SIZES[resolution] || SIZES[540];
    return {
      ...size,
      fps,
      captions,
      // Mniej klatek to mniej danych
      bitrate: Math.round(size.bitrate * (fps < 24 ? 0.75 : 1)),
      previewFps: Math.min(fps, saving ? 5 : 12),
    };
  }
  // Z zapasem 2 s, bo klip bywa o ułamek sekundy dłuższy lub krótszy od ustawionego
  const loopMs = ({ clipMinutes, loopClips } = settings()) => loopClips * (clipMinutes * 60000 - 2000);

  const boxes = () => Dashboard.all('camera');

  function message(text) {
    stateText = text;
    if (Black.active()) return;          // pod czarnym ekranem nic nie odrysowujemy
    for (const box of boxes()) {
      const state = box.querySelector('.camera-state');
      if (state.textContent !== text) state.textContent = text;
    }
  }

  // ---------- Obraz z pomiarami ----------

  // data = null: sam obraz, bez napisów
  function render(target, data, showSpeed) {
    const { width, height } = target.canvas;
    // Wypełniamy cały poziomy kadr; z obrazu pionowego bierzemy środkowy pas
    const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
    const cropWidth = width / scale;
    const cropHeight = height / scale;
    target.drawImage(video,
      (video.videoWidth - cropWidth) / 2, (video.videoHeight - cropHeight) / 2, cropWidth, cropHeight,
      0, 0, width, height);
    if (!data) return;

    const unit = Math.min(width, height) / 18;
    const lines = [
      { size: unit * 1.2, text: Date.now() < impactLabel.until ? impactLabel.text : '' },
      { size: unit * 0.75, text: data.measurement },
      { size: unit * 0.75, text: [
        showSpeed ? data.speed + ' km/h' : '',
        showSpeed ? 'średnia ' + data.average + ' km/h' : '',
        showSpeed ? data.section : '',
        showSpeed ? data.limit : '',
        data.date,
        data.position,
      ].filter(Boolean).join('    ') },
    ].filter((line) => line.text);
    const barHeight = lines.reduce((sum, line) => sum + line.size * 1.25, unit * 0.5);

    target.fillStyle = 'rgba(0, 0, 0, 0.55)';
    target.fillRect(0, height - barHeight, width, barHeight);
    target.fillStyle = '#fff';
    target.textBaseline = 'top';
    let y = height - barHeight + unit * 0.35;
    for (const line of lines) {
      target.font = '600 ' + Math.round(line.size) + 'px system-ui, sans-serif';
      target.fillText(line.text, unit * 0.5, y, width - unit);
      y += line.size * 1.25;
    }
  }

  // Podgląd odświeżamy rzadziej niż nagranie i tylko wtedy, gdy go widać
  function drawPreview(now) {
    if (now - previewAt < 1000 / mode.previewFps - 5) return;
    const box = Dashboard.current('camera');
    if (!box) return;
    previewAt = now;
    const target = box.querySelector('.camera-preview');
    const context2d = target.getContext('2d');
    // W pionie prędkość i średnia są duże na ekranie, więc podgląd ich nie powtarza;
    // w poziomie wystarczy pomniejszyć gotową klatkę nagrania
    if (!mode.captions) render(context2d, null);
    else if (portrait.matches) render(context2d, overlay, false);
    else context2d.drawImage(canvas, 0, 0, target.width, target.height);
  }

  // Nagranie zawsze ma komplet pomiarów
  function draw() {
    const now = Date.now();
    // Bez napisów nagrywamy prosto z kamery — nie przerysowujemy każdej klatki
    if (!mode.captions) {
      drawPreview(now);
      return;
    }
    if (!overlay || now - overlayAt >= DATA_MS) {
      overlay = Measure.overlay();
      overlayAt = now;
    }
    render(context, overlay, true);
    drawPreview(now);
  }

  // ---------- Klipy ----------

  function beginClip() {
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const media = new MediaRecorder(output, {
      ...(type && { mimeType: type }),
      videoBitsPerSecond: mode.bitrate,
      // Bez częstych klatek kluczowych MP4 oddaje dane dopiero co kilka sekund
      videoKeyFrameIntervalDuration: CHUNK_MS,
    });
    const now = Date.now();
    const clip = {
      id: String(now), startedAt: now, endedAt: now, size: 0,
      mime: (media.mimeType || type || 'video/webm').split(';')[0],
      width: mode.captions ? canvas.width : video.videoWidth,
      height: mode.captions ? canvas.height : video.videoHeight,
      saved: now < keepUntil, finished: false,
    };
    const entry = { media, clip, seq: 0, queue: Promise.resolve() };

    media.ondataavailable = (event) => {
      if (!event.data.size) return;
      const seq = entry.seq++;
      clip.size += event.data.size;
      clip.endedAt = Date.now();
      entry.queue = entry.queue
        .then(() => VideoStore.addChunk({ ...clip }, seq, event.data))
        .catch(storageFailed);
    };
    entry.done = new Promise((resolve) => {
      media.onstop = () => {
        entry.queue = entry.queue.then(async () => {
          if (!clip.size) return;
          clip.finished = true;
          await VideoStore.put({ ...clip });
          await VideoStore.prune(loopMs());
          root.Recordings?.refresh();
        }).catch(storageFailed).then(resolve);
      };
    });
    media.onerror = (event) => {
      console.error(event.error || event);
      if (current === entry) fail('Błąd nagrywania');
    };
    media.start(CHUNK_MS);
    return entry;
  }

  function endClip(entry) {
    if (!entry) return;
    previous = entry;
    if (entry.media.state !== 'inactive') entry.media.stop();
  }

  // Nowy klip startuje przed zatrzymaniem starego, żeby nie było przerwy
  function nextClip() {
    const old = current;
    try {
      current = beginClip();
      endClip(old);
    } catch (err) {
      endClip(old);
      current = beginClip();
    }
    showSaved();
  }

  function showSaved() {
    const text = current?.clip.saved ? '✓ Zachowane' : 'Zapisz';
    for (const button of document.querySelectorAll('#screens .camera-save, #screens .map-save')) {
      button.textContent = text;
    }
  }

  function tick() {
    if (!current || !video.videoWidth) return;
    draw();
    const seconds = (Date.now() - current.clip.startedAt) / 1000;
    try {
      if (seconds >= settings().clipMinutes * 60) nextClip();
    } catch (err) {
      console.error(err);
      fail('Błąd nagrywania');
      return;
    }
    message('● REC ' + UI.duration((Date.now() - current.clip.startedAt) / 1000));
  }

  // Pełna pamięć: pętla oddaje najstarsze niezapisane nagranie i nagrywa dalej
  async function freeSpace() {
    const oldest = (await VideoStore.all())
      .filter((c) => c.finished && !c.saved && c.id !== current?.clip.id)
      .sort((a, b) => a.startedAt - b.startedAt)[0];
    if (!oldest) return false;
    await VideoStore.removeFromLoop(oldest.id);
    return true;
  }

  function storageFailed(err) {
    console.error(err);
    if (!current || freeing) return;
    freeing = (async () => {
      const freed = await freeSpace().catch(() => false);
      if (!current) return;
      // Przerwany klip zostaje zamknięty, a nagrywanie idzie dalej w nowym
      if (freed) nextClip();
      else fail('Brak miejsca w pamięci — nagrywanie zatrzymane. Usuń stare nagrania.');
    })().catch((error) => {
      console.error(error);
      fail('Błąd nagrywania');
    }).finally(() => { freeing = null; });
  }

  // ---------- Kamera ----------

  function stop() {
    generation++;
    starting = false;
    clearInterval(timer);
    timer = null;
    endClip(current);
    current = null;
    for (const s of [stream, output]) s?.getTracks().forEach((track) => track.stop());
    stream = output = null;
    video.srcObject = null;
    full = false;
    if (showing) {
      showing = false;
      Dashboard.render();
    }
  }

  function fail(text) {
    stop();
    UI.toast(text);
    el('recording-state').textContent = text;
  }

  async function start() {
    if (!ready || starting || current || !settings().recording || document.visibilityState !== 'visible') return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !canvas.captureStream) {
      fail('Ta przeglądarka nie obsługuje nagrywania');
      return;
    }
    starting = true;
    const mine = ++generation;
    try {
      mode = wantedMode();
      // Kamera ma dawać tylko tyle klatek i pikseli, ile nagrywamy — mniej pracy i ciepła
      const camera = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: mode.width },
          height: { ideal: mode.height },
          frameRate: { ideal: mode.fps, max: 30 },
        },
        audio: false,
      });
      if (mine !== generation) {
        camera.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = camera;
      video.srcObject = stream;
      await video.play();
      if (mine !== generation) return;
      canvas.width = mode.width;
      canvas.height = mode.height;
      overlay = null;
      if (video.videoWidth) draw();
      output = mode.captions ? canvas.captureStream(mode.fps) : stream;
      current = beginClip();
      timer = setInterval(tick, 1000 / (mode.captions ? mode.fps : mode.previewFps));
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (mine === generation) fail('Kamera została wyłączona przez telefon');
      });
      showing = true;
      Dashboard.render();
      el('recording-state').textContent = '';
      navigator.storage?.persist?.().catch(() => {});
    } catch (err) {
      if (mine !== generation) return;
      console.error(err);
      fail(err.name === 'NotAllowedError'
        ? 'Brak zgody na kamerę. Włącz ją w ustawieniach przeglądarki.'
        : 'Nie można uruchomić kamery');
    } finally {
      if (mine === generation) starting = false;
    }
  }

  // Zmiany trafiają do kolejki klipu, więc nie wyprzedzą ich zapisy obrazu
  function keep(entry, changes = {}) {
    const update = { ...changes, saved: true };
    Object.assign(entry.clip, update);
    entry.queue = entry.queue.then(() => VideoStore.update(entry.clip.id, update)).catch(storageFailed);
  }

  // Zachowany klip nie jest nadpisywany przez pętlę
  function protect(changes) {
    keep(current, changes);
    if (previous && Date.now() - current.clip.startedAt < NEAR_START_S * 1000) keep(previous);
    showSaved();
  }

  function save() {
    if (!current) return;
    protect();
    UI.toast('Nagranie zostanie zachowane — znajdziesz je w Nagrania → Zapisane');
  }

  // Zwraca false, gdy nic nie jest nagrywane
  function impact(force) {
    if (!current) return false;
    const now = Date.now();
    // Jeśli klip zaraz się skończy, zachowujemy też następny
    keepUntil = now + AFTER_IMPACT_S * 1000;
    impactLabel = { text: 'UDERZENIE ' + force.toFixed(1).replace('.', ',') + ' g', until: now + IMPACT_LABEL_MS };
    protect({ impact: Math.max(current.clip.impact || 0, Math.round(force * 10) / 10) });
    return true;
  }

  // ---------- Okno podglądu ----------

  // Stan nagrywarki na oknach kamery; wywoływane także po przebudowie ekranów
  function sync() {
    const visible = Dashboard.current('camera');
    if (!visible) full = false;
    for (const box of boxes()) {
      box.hidden = !showing;
      box.classList.toggle('full', full && box === visible);
      const size = box.querySelector('.camera-size');
      size.textContent = full ? '✕' : '⛶';
      size.setAttribute('aria-label', full ? 'Zmniejsz' : 'Pełny ekran');
    }
    message(stateText);
    showSaved();
  }

  function setFull(value) {
    full = value;
    sync();
  }

  el('screens').addEventListener('click', (e) => {
    if (e.target.closest('.camera-save, .map-save')) save();
    else if (e.target.closest('.camera-size, .camera-preview')) setFull(!full);
  });
  Dashboard.onChange(sync);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setFull(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') start();
    else stop();
  });
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', () => start());

  root.Recorder = {
    impact,
    async init() {
      try {
        await VideoStore.recover();
        await VideoStore.prune(loopMs());
      } catch (err) {
        console.error(err);
      }
      ready = true;
      start();
    },
    setEnabled(enabled) {
      Storage_.setSetting('recording', enabled);
      el('recording-state').textContent = '';
      if (enabled) start();
      else stop();
    },
    minimize: () => setFull(false),
    showing: () => showing,
    // Megabajty na minutę nagrania w wybranym trybie
    megabytesPerMinute: () => Math.ceil(wantedMode().bitrate * 60 / 8e6),
    // Po zmianie trybu kamera startuje od nowa
    restart() {
      if (!current && !starting) return;
      stop();
      start();
    },
    activeId: () => current?.clip.id ?? null,
    freeSpace,
    // Nagrania, które usunęłaby pętla o podanych ustawieniach
    excess: (next) => VideoStore.excess(loopMs(next)),
    prune: () => VideoStore.prune(loopMs()),
    // Zatrzymuje nagrywanie na dobre i czeka na zapis ostatniego klipu
    async shutdown() {
      ready = false;
      const last = current;
      stop();
      await last?.done;
    },
  };
})(this);
