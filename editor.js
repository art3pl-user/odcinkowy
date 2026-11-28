// Panel w Konfiguracji: ekrany, podział, wielkość i rozmieszczenie modułów.
(function (root) {
  'use strict';

  const { el } = UI;
  const editor = el('editor');
  const stage = el('editor-stage');

  let key = 'portrait';          // edytowany układ
  let index = 0;                 // edytowany ekran
  let selected = '';             // ścieżka zaznaczonego pola

  const screens = () => Dashboard.screens(key);

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // Zapisuje wynik operacji; brak zmiany oznacza, że jest niedozwolona
  function apply(next, refusal) {
    if (next === screens()) {
      if (refusal) UI.toast(refusal);
      return false;
    }
    Dashboard.save(key, next);
    return true;
  }

  const NEEDS_START = 'Przyciski START/STOP muszą zostać przynajmniej na jednym ekranie';

  // Ścieżka do pierwszego pola w poddrzewie
  function firstLeaf(tree, path = '') {
    return !tree || tree.m ? path : firstLeaf(tree.a, path + 'a');
  }

  function pathOf(tree, m, path = '') {
    if (!tree) return null;
    if (tree.m) return tree.m === m ? path : null;
    return pathOf(tree.a, m, path + 'a') ?? pathOf(tree.b, m, path + 'b');
  }

  function chooseModule(title, current, done) {
    const used = new Map();
    screens().forEach((tree, i) => {
      for (const m of Layout.modules(tree)) {
        if (m !== 'controls' || i === index) used.set(m, i);
      }
    });
    const options = Object.entries(Layout.MODULES)
      .filter(([m]) => m !== current)
      .map(([m, name]) => ({
        value: m,
        label: name + (used.has(m) ? ' (z ekranu ' + (used.get(m) + 1) + ')' : ''),
      }));
    Sheet.choose(title, options, done);
  }

  // Po operacji zaznaczamy pole z podanym modułem
  function select(m) {
    selected = pathOf(screens()[index], m) ?? firstLeaf(screens()[index]);
    draw();
  }

  function addModule(dir) {
    chooseModule(dir === 'row' ? 'Dodaj obok' : dir === 'col' ? 'Dodaj poniżej' : 'Dodaj moduł', null, (m) => {
      const before = Layout.modules(screens()[index]);
      if (apply(Layout.addBeside(screens(), index, selected, dir || 'col', m),
        'Ten moduł jest już w wybranym polu')) {
        select(before.includes(m) && !Layout.modules(screens()[index]).includes(m) ? before[0] : m);
      }
    });
  }

  function drawNode(tree, path) {
    if (tree.m) {
      const tile = node('button', 'edit-tile', Layout.MODULES[tree.m]);
      tile.type = 'button';
      tile.dataset.module = tree.m;
      tile.setAttribute('aria-pressed', String(path === selected));
      tile.addEventListener('click', () => {
        selected = path;
        draw();
      });
      return tile;
    }
    const box = node('div', 'split ' + tree.dir);
    const a = drawNode(tree.a, path + 'a');
    const b = drawNode(tree.b, path + 'b');
    const handle = node('div', 'divider');
    const fixed = tree.dir === 'col' && (tree.a.m === 'controls' || tree.b.m === 'controls');
    if (fixed) {
      const [still, rest] = tree.a.m === 'controls' ? [a, b] : [b, a];
      still.classList.add('fixed');
      rest.style.flexGrow = 1;
    } else {
      a.style.flexGrow = tree.ratio;
      b.style.flexGrow = 1 - tree.ratio;
      drag(handle, box, a, b, tree, path);
    }
    handle.classList.toggle('fixed', fixed);
    box.append(a, handle, b);
    return box;
  }

  // Ręczny podział: przeciąganie linii między polami
  function drag(handle, box, a, b, tree, path) {
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('pointerdown', (down) => {
      down.preventDefault();
      handle.setPointerCapture(down.pointerId);
      let ratio = tree.ratio;
      const move = (event) => {
        const rect = box.getBoundingClientRect();
        const part = tree.dir === 'row'
          ? (event.clientX - rect.left) / rect.width
          : (event.clientY - rect.top) / rect.height;
        ratio = Math.min(Layout.MAX_RATIO, Math.max(Layout.MIN_RATIO, Math.round(part * 100) / 100));
        a.style.flexGrow = ratio;
        b.style.flexGrow = 1 - ratio;
      };
      const end = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', end);
        handle.removeEventListener('pointercancel', end);
        apply(Layout.setRatio(screens(), index, path, ratio));
        draw();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', end);
      handle.addEventListener('pointercancel', end);
    });
  }

  function drawSize() {
    // Wielkość pola to jego udział w najbliższym podziale
    const parent = selected.slice(0, -1);
    const split = selected ? Layout.at(screens()[index], parent) : null;
    const tile = Layout.at(screens()[index], selected);
    const fixedHeight = split?.dir === 'col' &&
      (split.a.m === 'controls' || split.b.m === 'controls');
    el('editor-split').hidden = !split;
    el('editor-size-row').hidden = !split || fixedHeight;
    if (split && !fixedHeight) {
      const share = selected.endsWith('a') ? split.ratio : 1 - split.ratio;
      const percent = Math.round(share * 100);
      el('editor-size').value = percent;
      el('editor-size-label').textContent =
        (split.dir === 'row' ? 'Szerokość: ' : 'Wysokość: ') + percent + '%';
    }
    el('editor-selected').textContent = tile?.m ? Layout.MODULES[tile.m] : 'Pusty ekran';
  }

  function draw() {
    const list = screens();
    index = Math.min(index, list.length - 1);
    const tree = list[index];
    if (!Layout.at(tree, selected)?.m) selected = firstLeaf(tree);

    for (const button of editor.querySelectorAll('[data-edit-layout]')) {
      button.setAttribute('aria-pressed', String(button.dataset.editLayout === key));
    }
    el('editor-tabs').replaceChildren(...list.map((_, i) => {
      const tab = node('button', '', String(i + 1));
      tab.type = 'button';
      tab.setAttribute('aria-label', 'Ekran ' + (i + 1));
      tab.setAttribute('aria-pressed', String(i === index));
      tab.addEventListener('click', () => {
        index = i;
        selected = '';
        draw();
      });
      return tab;
    }));
    el('editor-add-screen').disabled = list.length >= Layout.MAX_SCREENS;
    el('editor-left').disabled = index === 0;
    el('editor-right').disabled = index === list.length - 1;
    el('editor-remove-screen').disabled = list.length < 2;

    stage.className = key;
    stage.replaceChildren(tree ? drawNode(tree, '') : node('p', 'screen-empty', 'Pusty ekran'));
    el('editor-empty').hidden = Boolean(tree);
    el('editor-tile').hidden = !tree;
    drawSize();
  }

  function open() {
    key = Dashboard.orientation();
    index = 0;
    selected = '';
    editor.hidden = false;
    draw();
    el('editor-done').focus();
  }

  function close() {
    editor.hidden = true;
  }

  el('editor-done').addEventListener('click', close);
  for (const button of editor.querySelectorAll('[data-edit-layout]')) {
    button.addEventListener('click', () => {
      key = button.dataset.editLayout;
      index = 0;
      selected = '';
      draw();
    });
  }
  el('editor-add-screen').addEventListener('click', () => {
    if (apply(Layout.addScreen(screens()))) {
      index = screens().length - 1;
      selected = '';
      draw();
    }
  });
  for (const [id, step] of [['editor-left', -1], ['editor-right', 1]]) {
    el(id).addEventListener('click', () => {
      if (apply(Layout.moveScreen(screens(), index, step))) {
        index += step;
        draw();
      }
    });
  }
  el('editor-remove-screen').addEventListener('click', () => {
    if (apply(Layout.removeScreen(screens(), index), NEEDS_START)) {
      selected = '';
      draw();
    }
  });
  el('editor-change').addEventListener('click', () => {
    const current = Layout.at(screens()[index], selected).m;
    chooseModule('Zmień moduł', current, (m) => {
      if (apply(Layout.setModule(screens(), index, selected, m), NEEDS_START)) select(m);
    });
  });
  el('editor-beside').addEventListener('click', () => addModule('row'));
  el('editor-below').addEventListener('click', () => addModule('col'));
  el('editor-empty').addEventListener('click', () => addModule());
  el('editor-delete').addEventListener('click', () => {
    if (apply(Layout.remove(screens(), index, selected), NEEDS_START)) {
      selected = '';
      draw();
    }
  });
  el('editor-size').addEventListener('input', (event) => {
    const share = Number(event.target.value) / 100;
    const ratio = selected.endsWith('a') ? share : 1 - share;
    apply(Layout.setRatio(screens(), index, selected.slice(0, -1), ratio));
    draw();
  });
  for (const [id, operation] of [['editor-turn', Layout.turn], ['editor-flip', Layout.flip]]) {
    el(id).addEventListener('click', () => {
      const m = Layout.at(screens()[index], selected).m;
      if (apply(operation(screens(), index, selected.slice(0, -1)))) select(m);
    });
  }
  el('editor-reset').addEventListener('click', () => {
    Sheet.choose('Przywrócić domyślny układ ' + (key === 'portrait' ? 'pionowy' : 'poziomy') + '?',
      [{ value: 'yes', label: 'Przywróć domyślny' }], () => {
        Dashboard.save(key, Layout.defaults()[key]);
        index = 0;
        selected = '';
        draw();
      });
  });
  el('layout-edit').addEventListener('click', open);
  window.addEventListener('hashchange', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el('sheet').hidden) close();
  });
})(this);
