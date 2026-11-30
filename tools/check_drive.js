#!/usr/bin/env node
// Sprawdza wykrywanie jazdy:  node tools/check_drive.js
const assert = require('assert');
const D = require('../drive.js');

const detector = D.createDetector(() => 180000);
let t = 0;
// Jedzie `seconds` sekund z prędkością `kmh`; zwraca zdarzenia
function go(seconds, kmh) {
  const events = [];
  for (let i = 0; i < seconds; i++) {
    t += 1000;
    const r = detector.update({ t }, kmh);
    if (r.start) events.push(['start', r.start[0].t / 1000, t / 1000]);
    if (r.stop) events.push(['stop', t / 1000]);
  }
  return events;
}
assert.deepStrictEqual(go(60, 0), [], 'postój');
assert.deepStrictEqual(go(60, 6), [], 'pieszo');
assert.deepStrictEqual(go(4, 30), [], 'za krótki ruch');
assert.deepStrictEqual(go(2, 0), []);
assert.deepStrictEqual(go(4, 30), [], 'ruch musi być ciągły');
t += 20000;
assert.deepStrictEqual(go(5, 30), [], 'przerwa w GPS zaczyna liczenie od nowa');
const [start] = go(3, 30);
assert.strictEqual(start[0], 'start');
assert.strictEqual(start[2] - start[1], 5, 'po 5 s, od pierwszego odczytu ruchu');
assert.deepStrictEqual(go(120, 0), [], 'światła nie kończą jazdy');
assert.deepStrictEqual(go(10, 7), [], 'wolna jazda trwa');
assert.deepStrictEqual(go(179, 0), []);
assert.strictEqual(go(2, 0)[0][0], 'stop');
assert.strictEqual(go(7, 50)[0][0], 'start', 'następna jazda');
assert.strictEqual(detector.expired(t + 100000), false);
assert.strictEqual(detector.expired(t + 181000), true, 'brak odczytów');
assert.strictEqual(detector.expired(t + 400000), false);
// Prędkość nieznana
assert.deepStrictEqual(go(10, null), []);
console.log('Wykrywanie jazdy: OK');
