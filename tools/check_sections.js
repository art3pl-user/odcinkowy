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
console.log('Odcinki: OK');
