// Ulubione i ostatnie cele: pamięć w telefonie i listy do wyboru.
(function (root) {
  'use strict';

  const KEY = 'odcinkowy.places';

  let places = Nav.cleanPlaces(Storage_.read(KEY, null));
  const listeners = [];

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function save(next) {
    places = next;
    Storage_.write(KEY, places);
    for (const listener of listeners) listener();
  }

  // Gwiazdka: dodaje do ulubionych albo (po potwierdzeniu) usuwa
  function toggle(place) {
    if (Nav.findFavorite(places, place)) {
      Sheet.choose('Usunąć z ulubionych: ' + place.name + '?',
        [{ value: 'yes', label: 'Usuń z ulubionych' }],
        () => save(Nav.removeFavorite(places, place)));
      return;
    }
    Sheet.choose('Dodaj do ulubionych', [
      { value: 'Dom', label: '🏠 Dom' },
      { value: 'Praca', label: '💼 Praca' },
      { value: '', label: '★ Inne ulubione' },
    ], (label) => {
      const next = Nav.addFavorite(places, place, label);
      if (next) save(next);
      else UI.toast('Za dużo ulubionych — usuń któreś');
    });
  }

  function row(place, pick) {
    const favorite = Boolean(Nav.findFavorite(places, place));
    const go = node('button', 'place-go');
    go.type = 'button';
    go.append(node('strong', '', place.label || place.name),
      node('small', '', place.label ? [place.name, place.details].filter(Boolean).join(', ') : place.details));
    go.addEventListener('click', () => pick(place));
    const star = node('button', 'place-star', favorite ? '★' : '☆');
    star.type = 'button';
    star.setAttribute('aria-label', (favorite ? 'Usuń z ulubionych: ' : 'Dodaj do ulubionych: ') + place.name);
    star.addEventListener('click', () => toggle(place));
    const item = node('li', 'place');
    item.append(go, star);
    return item;
  }

  function group(title, items, pick) {
    const list = node('ul');
    list.append(...items.map((place) => row(place, pick)));
    return [node('h3', '', title), list];
  }

  root.Places = {
    toggle,
    onChange: (listener) => listeners.push(listener),
    isFavorite: (place) => Boolean(Nav.findFavorite(places, place)),
    visited: (place) => save(Nav.addRecent(places, place)),
    // Wypełnia element listami ulubionych i ostatnich celów
    render(container, pick, { clearable = false } = {}) {
      const recent = Nav.recentOnly(places);
      const content = [];
      if (places.favorites.length) content.push(...group('Ulubione', places.favorites, pick));
      if (recent.length) content.push(...group('Ostatnie', recent, pick));
      if (clearable && places.recent.length) {
        const clear = node('button', 'action places-clear', 'Wyczyść ostatnie');
        clear.type = 'button';
        clear.addEventListener('click', () => Sheet.choose('Wyczyścić ostatnie cele?',
          [{ value: 'yes', label: 'Wyczyść' }], () => save({ ...places, recent: [] })));
        content.push(clear);
      }
      if (!content.length) {
        content.push(node('p', 'note', 'Tu pojawią się ostatnie cele. Gwiazdką dodasz je do ulubionych.'));
      }
      container.replaceChildren(...content);
    },
  };
})(this);
