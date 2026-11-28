// Zakładka "Nagrania": pętla i zapisane, odtwarzanie, zapis w telefonie i usuwanie.
(function (root) {
  'use strict';

  const { el } = UI;
  const player = el('clip-player');
  const panel = el('clip-panel');
  const keepButton = el('clip-keep');
  const deleteButton = el('clip-delete');
  const tabs = document.querySelectorAll('[data-clips]');

  let selected = null;     // { clip, file, url }
  let request = 0;
  let tab = 'loop';        // loop: nagrania w pętli, saved: zapisane
  let listed = 0;          // numer odświeżenia listy, spóźnione odczyty pomijamy

  const megabytes = (bytes) => (bytes / 1e6).toFixed(0) + ' MB';
  const title = (clip) => UI.date(clip.startedAt) + ', ' + UI.clock(clip.startedAt);
  const details = (clip) => UI.duration((clip.endedAt - clip.startedAt) / 1000) + ' · ' +
    megabytes(clip.size) + (clip.saved ? ' · zachowane' : ' · w pętli') +
    (clip.impact ? ' · ⚠ uderzenie ' + clip.impact.toFixed(1).replace('.', ',') + ' g' : '');

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function fileName(clip) {
    const d = new Date(clip.startedAt);
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '_' +
      pad(d.getHours()) + '-' + pad(d.getMinutes()) + '-' + pad(d.getSeconds());
    return 'odcinkowy_' + stamp + (clip.mime === 'video/mp4' ? '.mp4' : '.webm');
  }

  function close() {
    request++;
    if (selected) {
      player.pause();
      player.removeAttribute('src');
      player.load();
      URL.revokeObjectURL(selected.url);
      selected = null;
    }
    panel.hidden = true;
    delete deleteButton.dataset.confirm;
    deleteButton.textContent = 'Usuń';
  }

  function showSelected() {
    delete keepButton.dataset.confirm;
    el('clip-title').textContent = title(selected.clip) + ' · ' + details(selected.clip);
    keepButton.textContent = selected.clip.saved ? 'Przenieś do pętli' : 'Zachowaj';
  }

  async function select(clip) {
    close();
    const mine = request;
    try {
      const blob = await VideoStore.blob(clip);
      if (mine !== request) return;
      // Plik przygotowujemy od razu: udostępnianie musi ruszyć w chwili dotknięcia
      const file = new File([blob], fileName(clip), { type: clip.mime });
      selected = { clip, file, url: URL.createObjectURL(file) };
      player.src = selected.url;
      showSelected();
      panel.hidden = false;
      el('view-recordings').scrollTop = 0;
    } catch (err) {
      console.error(err);
      UI.toast('Nie można otworzyć nagrania');
    }
  }

  async function refresh() {
    if (el('view-recordings').hidden) return;
    const mine = ++listed;
    let clips;
    try {
      clips = await VideoStore.all();
    } catch (err) {
      console.error(err);
      el('clips-info').textContent = 'Nie można odczytać pamięci telefonu.';
      return;
    }
    if (mine !== listed) return;
    const active = Recorder.activeId();
    // Trwający klip pokażemy po zakończeniu
    const running = clips.find((c) => c.id === active);
    clips = clips.filter((c) => c.finished && c.id !== active).sort((a, b) => b.startedAt - a.startedAt);
    const groups = { loop: clips.filter((c) => !c.saved), saved: clips.filter((c) => c.saved) };
    for (const button of tabs) {
      const key = button.dataset.clips;
      button.textContent = (key === 'saved' ? 'Zapisane' : 'W pętli') + ' (' + groups[key].length + ')';
      button.setAttribute('aria-pressed', String(key === tab));
    }
    const shown = groups[tab];

    const total = shown.reduce((sum, c) => sum + c.size, 0);
    const pending = running && (tab === 'saved') === Boolean(running.saved);
    const empty = tab === 'saved'
      ? 'Brak zapisanych nagrań. Naciśnij „Zapisz” przy kamerze lub mapie albo „Zachowaj” przy nagraniu w pętli.'
      : 'Brak nagrań w pętli.' + (active ? '' : ' Nagrywanie włączysz w Konfiguracji.');
    el('clips-info').textContent = [
      shown.length ? 'Nagrań: ' + shown.length + ' · ' + megabytes(total) : (pending ? '' : empty),
      pending ? 'Trwające nagranie pojawi się tutaj po zakończeniu klipu.' : '',
      tab === 'saved' && shown.length ? 'Zapisane nagrania usuwasz tylko ręcznie.' : '',
    ].filter(Boolean).join(' · ');

    el('clip-list').replaceChildren(...shown.map((clip) => {
      const button = node('button', 'trip');
      button.type = 'button';
      button.append(
        node('strong', '', title(clip)),
        node('span', 'trip-average', clip.saved ? '★' : '▶'),
        node('span', 'trip-details', details(clip)),
      );
      button.addEventListener('click', () => select(clip));
      const item = node('li');
      item.append(button);
      return item;
    }));
    if (selected && !clips.some((c) => c.id === selected.clip.id)) close();
  }

  // Na telefonie otwiera okno udostępniania (np. "Zachowaj wideo"), inaczej pobiera plik
  el('clip-export').addEventListener('click', async () => {
    if (!selected) return;
    const { file, url } = selected;
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
        console.warn(err);
      }
    }
    const link = node('a');
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
  });

  for (const button of tabs) {
    button.addEventListener('click', () => {
      tab = button.dataset.clips;
      close();
      refresh();
    });
  }

  keepButton.addEventListener('click', async () => {
    if (!selected) return;
    const { clip } = selected;
    // Po przeniesieniu do pętli automat może usunąć nagranie, więc pytamy drugi raz
    if (clip.saved && !keepButton.dataset.confirm) {
      keepButton.dataset.confirm = '1';
      keepButton.textContent = 'Na pewno? Pętla może je usunąć';
      return;
    }
    try {
      await VideoStore.update(clip.id, { saved: !clip.saved });
      clip.saved = !clip.saved;
      if (clip.saved) navigator.storage?.persist?.().catch(() => {});
      // Nagranie przechodzi do drugiej listy — pokazujemy ją razem z nim
      if (selected?.clip === clip) {
        tab = clip.saved ? 'saved' : 'loop';
        showSelected();
      }
      refresh();
    } catch (err) {
      console.error(err);
      UI.toast('Nie udało się zapisać zmiany');
    }
  });

  deleteButton.addEventListener('click', async () => {
    if (!selected) return;
    if (!deleteButton.dataset.confirm) {
      deleteButton.dataset.confirm = '1';
      deleteButton.textContent = 'Na pewno?';
      return;
    }
    const { id } = selected.clip;
    close();
    try {
      await VideoStore.remove(id);
    } catch (err) {
      console.error(err);
      UI.toast('Nie udało się usunąć nagrania');
    }
    refresh();
  });

  root.Recordings = { refresh, leave: close };
})(this);
