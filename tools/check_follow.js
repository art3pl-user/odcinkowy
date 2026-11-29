#!/usr/bin/env node
// Sprawdza kierunek i przybliżenie mapy:  node tools/check_follow.js
const assert = require('assert');
const F = require('../follow.js');

// Jazda: [sekundy, km/h, kierunek, odległość do manewru]
function drive(follower, from, seconds, speedKmh, course, toTurnM = null) {
  let view;
  const zooms = [];
  for (let s = 0; s < seconds; s++) {
    const distance = toTurnM === null ? null : toTurnM - s * speedKmh / 3.6;
    view = follower.update({ t: (from + s) * 1000, speedKmh, course, toTurnM: distance });
    zooms.push(view.zoom);
  }
  return { ...view, zooms };
}

let f = F.createFollower();
assert.deepStrictEqual(f.update({ t: 0, speedKmh: 0, course: null, toTurnM: null }), { bearing: null, zoom: 16 });
// Długa prosta z dużą prędkością: oddalanie po jednym stopniu aż do 14
let view = drive(f, 1, 120, 110, 0);
assert.strictEqual(view.zoom, 14);
view.zooms.reduce((a, b) => (assert(a - b <= 1, 'skok przybliżenia'), b));
// Zakręt: od razu blisko i nowy kierunek do góry
view = drive(f, 121, 2, 40, 90);
assert.deepStrictEqual([view.bearing, view.zoom], [90, 18]);
// Po zakręcie na prostej znów się oddalamy
assert(drive(f, 123, 90, 80, 90).zoom <= 15);
// Postój i drgania: kierunek i przybliżenie bez zmian
const before = drive(f, 213, 1, 80, 90);
view = drive(f, 214, 30, 1, 250);
assert.deepStrictEqual([view.bearing, view.zoom], [before.bearing, before.zoom]);
assert.strictEqual(drive(f, 244, 1, 50, 91).bearing, 90, 'drobne drganie');

// Z trasą: dojazd do manewru przybliża
f = F.createFollower();
view = drive(f, 0, 60, 100, 0, 20000);
assert.strictEqual(view.zoom, 14);
view = drive(f, 60, 72, 100, 0, 2000);
assert.strictEqual(view.zoom, 18);
assert(view.zooms.includes(16) && view.zooms.includes(17), 'przybliżanie stopniami');
// Powoli w mieście, daleko do manewru: nie oddalamy za bardzo
assert.strictEqual(drive(F.createFollower(), 0, 60, 20, 0, 20000).zoom, 17);

// Obrót najkrótszą drogą
assert.strictEqual(F.continuous(-350, -10), -370);
assert.strictEqual(F.continuous(0, -350), 10);
assert.strictEqual(F.continuous(720, -90), 630);
console.log('Mapa w kierunku jazdy: OK');
