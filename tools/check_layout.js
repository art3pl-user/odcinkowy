#!/usr/bin/env node
// Sprawdza operacje na układzie ekranów:  node tools/check_layout.js
const assert = require('assert');
const L = require('../layout.js');

const all = (screens) => screens.flatMap((s) => L.modules(s));
// Reguły: poprawne drzewo, moduły (poza przyciskami) raz, przyciski gdzieś są
function valid(screens, step) {
  assert(screens.length >= 1 && screens.length <= L.MAX_SCREENS, step);
  assert(all(screens).includes('controls'), step + ': brak przycisków');
  const single = all(screens).filter((m) => m !== 'controls');
  assert.strictEqual(new Set(single).size, single.length, step + ': powtórzony moduł');
  for (const s of screens) assert(L.modules(s).filter((m) => m === 'controls').length <= 1, step);
  assert.deepStrictEqual(L.sanitize({ portrait: screens }).portrait, screens, step + ': nie przetrwa zapisu');
}

const paths = (node, path = '') => (!node ? [''] : node.m ? [path]
  : [path, ...paths(node.a, path + 'a'), ...paths(node.b, path + 'b')]);

for (const right of ['map', 'camera', 'split']) {
  for (const s of Object.values(L.defaults(right))) valid(s, 'domyślny ' + right);
}
assert.deepStrictEqual(L.sanitize({ portrait: [{ m: 'zly' }], landscape: 'x' }), L.defaults());
assert.deepStrictEqual(L.sanitize(null), L.defaults());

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
  if (op === 'addBeside' && next !== screens) assert(L.modules(next[i]).includes(args[3]), label + ': brak dodanego');
  if (op === 'setModule' && next !== screens) assert.strictEqual(L.at(next[i], path)?.m ?? args[2], args[2], label);
  screens = next;
}
console.log('Układ ekranów: OK');
