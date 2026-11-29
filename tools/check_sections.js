#!/usr/bin/env node
// Sprawdza wykrywanie odcinków pomiarowych:  node tools/check_sections.js
const assert = require('assert');
const S = require('../sections.js');

const north = (m) => 52 + m / 111195;
const section = (id, from, to) => S.normalize({
  id, limit: 90, start: { lat: north(from), lon: 21 }, end: { lat: north(to), lon: 21 },
});
function drive(list, metres = 4000, speed = 25) {
  const watcher = S.createWatcher();
  watcher.setSections(list);
  const events = [];
  for (let s = 0; s * speed <= metres; s++) {
    const result = watcher.update({ lat: north(s * speed - 200), lon: 21, t: s * 1000 }, 500);
    events.push(...result.events.filter((e) => e.type !== 'approach' && e.type !== 'approachEnd')
      .map((e) => e.type + ' ' + e.section.id));
  }
  return events;
}
assert.deepStrictEqual(drive([section('a', 0, 2000)]), ['start a', 'end a']);
// Dwa wpisy o prawie tym samym początku nie przejmują sobie pomiaru
for (const gap of [0, 5, 40, 100]) {
  const events = drive([section('a', 0, 2000), section('b', gap, 2000 + gap)]);
  assert.strictEqual(events.filter((e) => e.startsWith('start')).length, 1, 'odstęp ' + gap + ': ' + events);
  assert(!events.some((e) => e.startsWith('abandon')), 'odstęp ' + gap + ': ' + events);
}
// Odcinki jeden za drugim działają nadal
assert.deepStrictEqual(drive([section('a', 0, 1000), section('b', 1000, 2000)]),
  ['start a', 'end a', 'start b', 'end b']);

// Przerwa w GPS. Przejazd na północ 25 m/s; hidden(metry) — brak sygnału
function gapDrive(list, hidden, { metres = 6000, east = () => 0, speed = 25 } = {}) {
  const watcher = S.createWatcher();
  watcher.setSections(list);
  const events = [];
  for (let s = 0; s * speed <= metres; s++) {
    const y = s * speed - 200;
    if (hidden(y)) continue;
    const result = watcher.update({ lat: north(y), lon: 21 + east(y) / 68500, t: s * 1000 }, 500);
    for (const e of result.events) if (e.type === 'end' || e.type === 'abandon') events.push({ ...e, y });
  }
  return events;
}
const long = [section('g', 0, 3000)];
const between = (a, b) => (y) => y > a && y < b;

// Koniec w przerwie: kończymy zaraz po powrocie sygnału, z czasem bliskim prawdziwemu
let [end, ...rest] = gapDrive(long, between(2700, 3450));
assert.deepStrictEqual([end.type, end.estimated, rest.length], ['end', true, 0]);
assert(end.y <= 3500, 'koniec dopiero na ' + end.y);
assert(Math.abs(end.at.t / 1000 - 128) < 2, 'czas ' + end.at.t);
// Zakręt w tunelu odsuwa prostą od końca o kilkadziesiąt metrów
[end] = gapDrive(long, between(2500, 3600), { east: (y) => (y > 3300 ? 250 : 0) });
assert.strictEqual(end.estimated, true);
// Przerwa przed końcem niczego nie kończy; koniec wykrywany zwyczajnie
[end, ...rest] = gapDrive(long, between(1000, 1800));
assert.deepStrictEqual([end.type, end.estimated, rest.length], ['end', undefined, 0]);
// Bardzo długa przerwa: bez zgadywania, pomiar niepełny tuż po powrocie sygnału
[end, ...rest] = gapDrive(long, between(2600, 8000), { metres: 9000 });
assert.deepStrictEqual([end.type, end.gap, rest.length], ['abandon', true, 0]);
assert(end.y < 8100, 'porzucony dopiero na ' + end.y);
// Prosta daleko od końca (np. zjazd): bez fałszywego końca z oszacowaniem
assert(!gapDrive(long, between(2500, 3600), { east: (y) => (y > 3000 ? 1500 : 0) }).some((e) => e.estimated));
// Postój bez sygnału przed końcem nie kończy pomiaru
const watcher = S.createWatcher();
watcher.setSections(long);
const at = (y, t) => watcher.update({ lat: north(y), lon: 21, t: t * 1000 }, 500);
for (let s = 0; s <= 120; s++) at(s * 25 - 200, s);
assert.deepStrictEqual(at(2820, 200).events, []);
assert(at(2850, 201).inside, 'pomiar trwa');
console.log('Odcinki: OK');
