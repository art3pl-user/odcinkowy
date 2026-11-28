// Układ ekranów pomiaru: każdy ekran to drzewo podziałów z modułami.
// Liść: { m: 'speed' }; podział: { dir: 'row'|'col', ratio, a, b }
// ('row' — obok siebie, 'col' — jeden pod drugim). Funkcje nie zmieniają danych wejściowych.
(function (root) {
  'use strict';

  const MODULES = {
    speed: 'Prędkość',
    average: 'Średnia z odcinka',
    map: 'Mapa',
    camera: 'Kamera',
    limit: 'Ograniczenie prędkości',
    turn: 'Wskazówka skrętu',
    search: 'Szukaj celu',
    places: 'Ulubione i ostatnie cele',
    assistant: 'Asystent odcinka',
    controls: 'Przyciski START/STOP',
  };
  // Każdy moduł może być na każdym ekranie, ale na jednym ekranie tylko raz.
  // Przyciski muszą zostać przynajmniej na jednym ekranie.
  const CONTROLS = 'controls';
  const MIN_RATIO = 0.15;
  const MAX_RATIO = 0.85;
  const MAX_SCREENS = 6;

  const leaf = (m) => ({ m });
  const split = (dir, ratio, a, b) => ({ dir, ratio, a, b });
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const clampRatio = (r) => Math.min(MAX_RATIO, Math.max(MIN_RATIO, Number(r) || 0.5));

  // right: dawne ustawienie prawej strony w poziomie (map, camera, split)
  function defaults(right) {
    const readings = (share) => split('col', share, leaf('speed'), leaf('average'));
    const side = right === 'map' || right === 'camera' ? leaf(right)
      : split('col', 0.5, leaf('map'), leaf('camera'));
    return {
      portrait: [split('col', 0.85, split('col', 0.72, readings(0.64), leaf('camera')), leaf('controls'))],
      landscape: [split('row', 0.39, split('col', 0.8, readings(0.6), leaf('controls')), side)],
    };
  }

  const at = (node, path) => [...path].reduce((n, key) => n && n[key], node);

  function modules(node, list = []) {
    if (!node) return list;
    if (node.m) list.push(node.m);
    else {
      modules(node.a, list);
      modules(node.b, list);
    }
    return list;
  }

  const hasControls = (screens) => screens.some((s) => modules(s).includes(CONTROLS));

  // Zwraca drzewo, w którym węzeł target zastąpiono; null usuwa go i zostaje sąsiad
  function swapNode(node, target, replacement) {
    if (node === target) return replacement;
    if (!node || node.m) return node;
    const a = swapNode(node.a, target, replacement);
    const b = swapNode(node.b, target, replacement);
    if (!a) return b;
    if (!b) return a;
    node.a = a;
    node.b = b;
    return node;
  }

  function findLeaf(node, m) {
    if (!node) return null;
    if (node.m) return node.m === m ? node : null;
    return findLeaf(node.a, m) || findLeaf(node.b, m);
  }

  // Dzieli pole i wstawia moduł. Obecny już na tym ekranie zostaje przeniesiony.
  function addBeside(screens, index, path, dir, m) {
    const next = clone(screens);
    const target = at(next[index], path);
    if (!MODULES[m] || (next[index] && !target)) return screens;
    const old = findLeaf(next[index], m);
    if (old && old === target) return screens;
    // Węzeł docelowy może przy tym awansować, ale pozostaje tym samym obiektem
    if (old) next[index] = swapNode(next[index], old, null);
    if (!target) next[index] = leaf(m);
    else {
      // Cel mógł być rodzicem usuniętego liścia i zniknąć — wtedy dzielimy to, co zostało
      const exists = contains(next[index], target) ? target : next[index];
      next[index] = swapNode(next[index], exists, split(dir, 0.5, clone(exists), leaf(m)));
    }
    return next;
  }

  const contains = (node, target) => Boolean(node) &&
    (node === target || (!node.m && (contains(node.a, target) || contains(node.b, target))));

  // Zmienia moduł w polu. Obecny już na tym ekranie zamienia się z nim miejscami.
  function setModule(screens, index, path, m) {
    const next = clone(screens);
    const target = at(next[index], path);
    if (!MODULES[m] || !target?.m || target.m === m) return screens;
    const other = findLeaf(next[index], m);
    if (other) other.m = target.m;
    target.m = m;
    return hasControls(next) ? next : screens;
  }

  function remove(screens, index, path) {
    const next = clone(screens);
    const target = at(next[index], path);
    if (!target) return screens;
    next[index] = swapNode(next[index], target, null);
    return hasControls(next) ? next : screens;
  }

  // Zmiany podziału wskazanego ścieżką: wielkość, kierunek, kolejność
  function change(screens, index, path, apply) {
    const next = clone(screens);
    const node = at(next[index], path);
    if (!node || node.m) return screens;
    apply(node);
    return next;
  }

  const setRatio = (screens, index, path, ratio) =>
    change(screens, index, path, (n) => { n.ratio = clampRatio(ratio); });
  const turn = (screens, index, path) =>
    change(screens, index, path, (n) => { n.dir = n.dir === 'row' ? 'col' : 'row'; });
  const flip = (screens, index, path) => change(screens, index, path, (n) => {
    [n.a, n.b] = [n.b, n.a];
    n.ratio = 1 - n.ratio;
  });

  // Nowy ekran od razu ma przyciski, żeby dało się na nim sterować pomiarem
  function addScreen(screens) {
    return screens.length >= MAX_SCREENS ? screens : [...clone(screens), leaf(CONTROLS)];
  }

  function removeScreen(screens, index) {
    const next = clone(screens).filter((_, i) => i !== index);
    return next.length && hasControls(next) ? next : screens;
  }

  function moveScreen(screens, index, step) {
    const to = index + step;
    if (to < 0 || to >= screens.length) return screens;
    const next = clone(screens);
    [next[index], next[to]] = [next[to], next[index]];
    return next;
  }

  // Z zapisanych danych bierzemy tylko to, co poprawne
  function clean(node, used, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 12) return null;
    if (node.m !== undefined) {
      if (!Object.hasOwn(MODULES, node.m) || used.has(node.m)) return null;
      used.add(node.m);
      return leaf(node.m);
    }
    const a = clean(node.a, used, depth + 1);
    const b = clean(node.b, used, depth + 1);
    if (!a || !b) return a || b;
    return split(node.dir === 'row' ? 'row' : 'col', clampRatio(node.ratio), a, b);
  }

  function sanitize(saved, right) {
    const result = defaults(right);
    for (const key of Object.keys(result)) {
      if (!Array.isArray(saved?.[key])) continue;
      const screens = saved[key].slice(0, MAX_SCREENS).map((screen) => clean(screen, new Set()));
      if (screens.length && hasControls(screens)) result[key] = screens;
    }
    return result;
  }

  const api = {
    MODULES, MAX_SCREENS, MIN_RATIO, MAX_RATIO,
    defaults, sanitize, at, modules,
    addBeside, setModule, remove, setRatio, turn, flip, addScreen, removeScreen, moveScreen,
  };

  if (typeof module !== 'undefined') module.exports = api;
  else root.Layout = api;
})(this);
