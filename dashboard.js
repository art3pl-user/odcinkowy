// Ekrany pomiaru: rozmieszcza moduły według zapisanego układu i obsługuje przewijanie.
(function (root) {
  'use strict';

  const KEY = 'odcinkowy.layout';
  const PAGES_KEY = 'odcinkowy.screen';

  const { el } = UI;
  const view = el('view-measure');
  const track = el('screens');
  const dots = el('dots');
  const landscape = window.matchMedia('(orientation: landscape)');
  const instances = new Map();   // 'ekran:moduł' → element; mapa przeżywa przebudowę układu
  // Pierwsze uruchomienie zapisuje układ, więc późniejsze zmiany domyślnych go nie ruszą
  const stored = Storage_.read(KEY, null);
  let layout = Layout.sanitize(stored ||
    (Storage_.existingInstall() ? Layout.previous(Storage_.settings().rightSide) : null));
  if (!stored) Storage_.write(KEY, layout);
  let pages = { portrait: 0, landscape: 0, ...Storage_.read(PAGES_KEY, {}) };
  let width = 0;                 // szerokość, dla której ustawiono przewinięcie
  const listeners = [];

  const orientation = () => (landscape.matches ? 'landscape' : 'portrait');
  const screens = () => layout[orientation()];
  const page = () => Math.min(pages[orientation()] || 0, screens().length - 1);

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // Czy poddrzewo coś pokazuje (wyłączona kamera się nie liczy)
  function hasContent(tree) {
    if (!tree) return false;
    if (tree.m) return !(tree.m === 'camera' && !Recorder.showing());
    return hasContent(tree.a) || hasContent(tree.b);
  }

  const fromTemplate = (m) => el(m + '-template').content.firstElementChild.cloneNode(true);

  function instance(m, index) {
    const key = index + ':' + m;
    if (!instances.has(key)) {
      const element = fromTemplate(m);
      element.dataset.instance = m;
      instances.set(key, element);
    }
    return instances.get(key);
  }

  // Schowane mapy zapamiętujemy osobno dla każdego ekranu
  const hiddenMaps = () => Storage_.settings().hiddenMaps;
  const mapKey = (index) => orientation() + ':' + index;

  function setMapHidden(index, hidden) {
    const others = hiddenMaps().filter((key) => key !== mapKey(index));
    Storage_.setSetting('hiddenMaps', hidden ? [...others, mapKey(index)] : others);
    render();
  }

  function tile(m, index) {
    const box = node('div', 'tile');
    box.dataset.module = m;
    if (m === 'map' && hiddenMaps().includes(mapKey(index))) {
      box.classList.add('collapsed');
      const button = node('button', 'map-show', 'Pokaż mapę');
      button.type = 'button';
      button.addEventListener('click', () => setMapHidden(index, false));
      box.append(button);
    } else {
      if (m === 'camera' && !Recorder.showing()) {
        const off = node('p', 'camera-off', 'Nagrywanie jest wyłączone.');
        const link = node('a', '', 'Włącz je w Konfiguracji');
        link.href = '#konfiguracja/kamera';
        off.append(node('br'), link);
        box.append(off);
      }
      box.append(instance(m, index));
    }
    return box;
  }

  function build(tree, index) {
    if (tree.m) return tile(tree.m, index);
    // Wyłączona kamera oddaje miejsce sąsiadowi nad lub pod nią; obok innej sekcji
    // zostaje z informacją, jak ją włączyć
    for (const [own, other] of tree.dir === 'col' ? [[tree.a, tree.b], [tree.b, tree.a]] : []) {
      if (own.m === 'camera' && !Recorder.showing() && hasContent(other)) return build(other, index);
    }
    const box = node('div', 'split ' + tree.dir);
    const parts = [tree.a, tree.b].map((child) => build(child, index));
    // Schowana mapa ma stały, mały rozmiar
    const fixed = parts.map((part) => part.classList.contains('collapsed'));
    [tree.ratio, 1 - tree.ratio].forEach((share, i) => {
      if (fixed[i]) parts[i].classList.add('fixed');
      else parts[i].style.flexGrow = fixed[1 - i] ? 1 : share;
    });
    box.append(...parts);
    return box;
  }

  function scrollToPage(smooth) {
    width = track.clientWidth;
    track.scrollTo({ left: page() * width, behavior: smooth ? 'smooth' : 'instant' });
  }

  function showDots() {
    for (const [i, dot] of Array.from(dots.children).entries()) {
      if (i === page()) dot.setAttribute('aria-current', 'true');
      else dot.removeAttribute('aria-current');
    }
  }

  function changed() {
    for (const listener of listeners) listener();
  }

  function render() {
    track.replaceChildren(...screens().map((tree, index) => {
      const screen = node('section', 'screen');
      if (tree) screen.append(build(tree, index));
      else screen.append(node('p', 'screen-empty', 'Pusty ekran — dodaj moduł w Konfiguracji.'));
      return screen;
    }));
    dots.replaceChildren(...screens().map((_, i) => {
      const dot = node('button');
      dot.type = 'button';
      dot.setAttribute('aria-label', 'Ekran ' + (i + 1));
      dot.addEventListener('click', () => go(i));
      return dot;
    }));
    dots.hidden = screens().length < 2;
    scrollToPage(false);
    showDots();
    changed();
  }

  function setPage(index) {
    if (index === page()) return;
    pages = { ...pages, [orientation()]: index };
    Storage_.write(PAGES_KEY, pages);
    showDots();
    changed();
  }

  function go(index) {
    setPage(index);
    scrollToPage(true);
  }

  track.addEventListener('scroll', () => {
    // Przewinięcia wywołane zmianą rozmiaru lub ukryciem widoku nie zmieniają ekranu
    if (!track.clientWidth || track.clientWidth !== width) return;
    const position = track.scrollLeft / width;
    if (Math.abs(position - Math.round(position)) < 0.02) setPage(Math.round(position));
  }, { passive: true });
  new ResizeObserver(() => {
    if (track.clientWidth && track.clientWidth !== width) scrollToPage(false);
  }).observe(track);
  landscape.addEventListener('change', render);
  track.addEventListener('click', (e) => {
    if (!e.target.closest('.map-hide')) return;
    setMapHidden(Array.from(track.children).indexOf(e.target.closest('.screen')), true);
  });

  root.Dashboard = {
    render,
    orientation,
    // Po powrocie do zakładki przeglądarka zapomina przewinięcie
    show() {
      if (!view.hidden) scrollToPage(false);
      changed();
    },
    onChange: (listener) => listeners.push(listener),
    // Egzemplarze modułu na wszystkich ekranach
    all: (m) => Array.from(track.querySelectorAll('[data-instance="' + m + '"]')),
    // Egzemplarz na oglądanym ekranie albo null
    current(m) {
      // Pod czarnym ekranem niczego nie widać, więc mapa i podgląd odpoczywają
      if (view.hidden || document.body.classList.contains('black')) return null;
      return track.children[page()]?.querySelector('[data-instance="' + m + '"]') || null;
    },
    screens: (key) => layout[key],
    save(key, next) {
      // Po zmianie układu schowane mapy znów są widoczne
      Storage_.setSetting('hiddenMaps', hiddenMaps().filter((k) => !k.startsWith(key + ':')));
      layout = { ...layout, [key]: next };
      Storage_.write(KEY, layout);
      render();
    },
  };
})(this);
