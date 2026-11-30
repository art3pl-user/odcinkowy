#!/usr/bin/env node
// Sprawdza operacje na układzie ekranów:  node tools/check_layout.js
const assert = require('assert');
const L = require('../layout.js');

const all = (screens) => screens.flatMap((s) => L.modules(s));
// Reguły: poprawne drzewo, moduł najwyżej raz na ekranie
function valid(screens, step) {
  assert(screens.length >= 1 && screens.length <= L.MAX_SCREENS, step);
  for (const s of screens) {
    assert.strictEqual(new Set(L.modules(s)).size, L.modules(s).length, step + ': powtórzony moduł');
  }
  // Układ bez żadnego modułu zastępuje domyślny
  if (screens.some(Boolean)) {
    assert.deepStrictEqual(L.sanitize({ portrait: screens }).portrait, screens, step + ': nie przetrwa zapisu');
  }
}

const paths = (node, path = '') => (!node ? [''] : node.m ? [path]
  : [path, ...paths(node.a, path + 'a'), ...paths(node.b, path + 'b')]);

for (const right of ['map', 'camera', 'split']) {
  for (const s of Object.values(L.previous(right))) valid(s, 'dawny domyślny ' + right);
}
for (const s of Object.values(L.defaults())) valid(s, 'domyślny');
const names3 = (o) => L.defaults()[o].map((s) => L.modules(s).join());
assert.deepStrictEqual(names3('portrait'),
  ['speed,average,camera,map', 'map,limit,turn', 'map,assistant,limit,turn,average,speed']);
assert.deepStrictEqual(names3('landscape'), ['speed,average,map', 'speed,average,camera', 'turn,map']);
assert.deepStrictEqual(L.sanitize({ portrait: [{ m: 'zly' }], landscape: 'x' }), L.defaults());
assert.deepStrictEqual(L.sanitize(null), L.defaults());

// Te same moduły na dwóch ekranach (zgłoszony błąd)
let two = [null, null];
for (const i of [0, 1]) {
  for (const m of ['speed', 'average', i ? 'camera' : 'map']) two = L.addBeside(two, i, '', 'col', m);
}
assert.deepStrictEqual(two.map((s) => L.modules(s).sort()),
  [['average', 'map', 'speed'], ['average', 'camera', 'speed']]);
valid(two, 'dwa ekrany');

// Zapisany układ z dawnymi przyciskami START/STOP
const old = { portrait: [{ dir: 'col', ratio: 0.8, a: { m: 'speed' }, b: { m: 'controls' } }, { m: 'controls' }] };
assert.deepStrictEqual(L.sanitize(old).portrait, [{ m: 'speed' }]);

// Losowe ciągi operacji nie mogą zepsuć układu
let seed = 1;
const random = (n) => {
  seed = (seed * 48271) % 2147483647;
  return seed % n;
};
const pick = (list) => list[random(list.length)];
const names = Object.keys(L.MODULES);
let screens = L.defaults().portrait;
for (let step = 0; step < 100000; step++) {
  const i = random(screens.length);
  const path = pick(paths(screens[i]));
  const before = JSON.stringify(screens);
  const op = pick(['addBeside', 'addBeside', 'setModule', 'remove', 'setRatio', 'turn', 'flip',
    'addScreen', 'removeScreen', 'moveScreen']);
  const args = {
    addBeside: [i, path, pick(['row', 'col']), pick(names)], setModule: [i, path, pick(names)],
    remove: [i, path], setRatio: [i, path, random(100) / 100], turn: [i, path], flip: [i, path],
    addScreen: [], removeScreen: [i], moveScreen: [i, pick([-1, 1])],
  }[op];
  const next = L[op](screens, ...args);
  const label = step + ' ' + op + ' ' + JSON.stringify(args) + ' ' + before;
  assert.strictEqual(JSON.stringify(screens), before, label + ': zmienione wejście');
  valid(next, label);
  // Zmiana jednego ekranu nie rusza pozostałych
  if (!['addScreen', 'removeScreen', 'moveScreen'].includes(op)) {
    screens.forEach((s, other) => {
      if (other !== i) assert.deepStrictEqual(next[other], s, label + ': zmieniony inny ekran');
    });
  }
  if (op === 'addBeside' && next !== screens) assert(L.modules(next[i]).includes(args[3]), label + ': brak dodanego');
  if (op === 'setModule' && next !== screens) assert.strictEqual(L.at(next[i], path)?.m ?? args[2], args[2], label);
  screens = next;
}
console.log('Układ ekranów: OK');
