// Ekrany pomiaru: rozmieszcza moduły według zapisanego układu i obsługuje przewijanie.
(function (root) {
  'use strict';

  const KEY = 'odcinkowy.layout';
  const PAGES_KEY = 'odcinkowy.screen';

  const { el } = UI;
  const view = el('view-measure');
  const track = el('screens');
  const dots = el('dots');
  const parking = el('parking');
  const landscape = window.matchMedia('(orientation: landscape)');
  const elements = {
    speed: el('module-speed'),
    average: el('module-average'),
    map: el('module-map'),
    camera: el('camera'),
  };

  let layout = Layout.sanitize(Storage_.read(KEY, null), Storage_.settings().rightSide);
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

  // Czy poddrzewo pokazuje coś poza przyciskami (wyłączona kamera się nie liczy)
  function hasContent(tree) {
    if (!tree) return false;
    if (tree.m) return tree.m !== 'controls' && !(tree.m === 'camera' && elements.camera.hidden);
    return hasContent(tree.a) || hasContent(tree.b);
  }

  function tile(m) {
    const box = node('div', 'tile');
    box.dataset.module = m;
    if (m === 'controls') {
      box.append(el('controls-template').content.cloneNode(true));
    } else if (m === 'map' && Storage_.settings().mapHidden) {
      box.classList.add('collapsed');
      const button = node('button', 'map-show', 'Pokaż mapę');
      button.type = 'button';
      button.addEventListener('click', () => setMapHidden(false));
      box.append(button);
      parking.append(elements.map);
    } else if (m === 'camera' && elements.camera.hidden) {
      const off = node('p', 'camera-off', 'Nagrywanie jest wyłączone.');
      const link = node('a', '', 'Włącz je w Konfiguracji');
      link.href = '#konfiguracja';
      off.append(node('br'), link);
      box.append(off, elements.camera);
    } else {
      box.append(elements[m]);
    }
    return box;
  }

  function build(tree) {
    if (tree.m) return tile(tree.m);
    // Wyłączona kamera oddaje miejsce sąsiadowi, jeśli ten ma co pokazać
    for (const [own, other] of [[tree.a, tree.b], [tree.b, tree.a]]) {
      if (own.m === 'camera' && elements.camera.hidden && hasContent(other)) return build(other);
    }
    const box = node('div', 'split ' + tree.dir);
    const parts = [tree.a, tree.b].map(build);
    // Przyciski pod lub nad inną sekcją i schowana mapa mają stały rozmiar
    const fixed = [tree.a, tree.b].map((child, i) =>
      (tree.dir === 'col' && child.m === 'controls') || parts[i].classList.contains('collapsed'));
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
    // Elementy modułów są jedne w całej aplikacji, więc przed przebudową je odkładamy
    parking.append(...Object.values(elements));
    track.replaceChildren(...screens().map((tree) => {
      const screen = node('section', 'screen');
      if (tree) screen.append(build(tree));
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
    // W poziomie nagłówek jest zbędny tylko, gdy każdy ekran ma przyciski z menu
    document.body.classList.toggle('docked',
      landscape.matches && screens().every((tree) => Layout.modules(tree).includes('controls')));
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

  function setMapHidden(hidden) {
    Storage_.setSetting('mapHidden', hidden);
    render();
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
  el('map-hide').addEventListener('click', () => setMapHidden(true));

  root.Dashboard = {
    render,
    orientation,
    // Po powrocie do zakładki przeglądarka zapomina przewinięcie
    show() {
      if (!view.hidden) scrollToPage(false);
      changed();
    },
    onChange: (listener) => listeners.push(listener),
    // Czy moduł jest na aktualnie oglądanym ekranie i coś pokazuje
    isShown(m) {
      const screen = track.children[page()];
      return !view.hidden && Boolean(screen?.contains(elements[m])) && !elements[m].hidden;
    },
    screens: (key) => layout[key],
    save(key, next) {
      layout = { ...layout, [key]: next };
      Storage_.write(KEY, layout);
      render();
    },
  };
})(this);
