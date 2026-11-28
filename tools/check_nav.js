#!/usr/bin/env node
// Sprawdza wskazówki i postęp na trasie:  node tools/check_nav.js
const assert = require('assert');
const N = require('../nav.js');

const say = (type, modifier, extra = {}) => N.instruction({ maneuver: { type, modifier, ...extra }, name: 'Długa' })?.text;
assert.strictEqual(say('turn', 'right'), 'Skręć w prawo — Długa');
assert.strictEqual(say('turn', 'slight left'), 'Skręć lekko w lewo — Długa');
assert.strictEqual(say('roundabout', 'right', { exit: 3 }), 'Na rondzie zjazd nr 3 — Długa');
assert.strictEqual(say('fork', 'slight left'), 'Trzymaj się lewej strony — Długa');
assert.strictEqual(say('off ramp', 'slight right'), 'Zjedź z drogi po prawej stronie — Długa');
assert.strictEqual(say('end of road', 'left'), 'Na końcu drogi skręć w lewo — Długa');
assert.strictEqual(say('turn', 'uturn'), 'Zawróć — Długa');
for (const type of ['depart', 'notification', 'exit rotary']) assert.strictEqual(say(type, 'right'), undefined);
assert.strictEqual(say('new name', 'straight'), undefined);

// Trasa: ok. 1 km na północ, potem w prawo ok. 685 m na wschód
const meters = 111195;
const corner = 52 + 1000 / meters;
const response = {
  code: 'Ok',
  routes: [{
    distance: 1685, duration: 120,
    geometry: { coordinates: [[21, 52], [21, corner], [21.01, corner]] },
    legs: [{ steps: [
      { distance: 1000, duration: 60, maneuver: { type: 'depart' }, name: '' },
      { distance: 685, duration: 60, maneuver: { type: 'turn', modifier: 'right' }, name: 'B' },
      { distance: 0, duration: 0, maneuver: { type: 'arrive' }, name: 'B' },
    ] }],
  }],
};
const trip = N.route(response, { name: 'cel', lat: corner, lon: 21.01 });
assert(Math.abs(trip.distanceM - 1685) < 5);
assert.strictEqual(trip.maneuvers.length, 2);
assert.strictEqual(N.route({ code: 'NoRoute' }), null);
const along = N.measure(trip.points);

let p = N.progress(trip, along, { lat: 52 + 500 / meters, lon: 21.0001 });
assert(Math.abs(p.along - 500) < 2 && p.off < 10);
assert.strictEqual(p.next.text, 'Skręć w prawo — B');
assert(Math.abs(p.toNextM - 500) < 3);
assert(Math.abs(p.remainingS - 90) < 1, 'połowa pierwszego kroku i cały drugi');
p = N.progress(trip, along, { lat: corner, lon: 21.005 }, p.along);
assert.strictEqual(p.next.text, 'Cel podróży');
assert(p.remainingS > 25 && p.remainingS < 35);
assert(N.progress(trip, along, { lat: 52.005, lon: 21.01 }, 500).off > N.LOST_M, 'poza trasą');

const section = (id, a, b, heading) => ({
  id, start: { lat: 52 + a / meters, lon: 21, heading }, end: { lat: 52 + b / meters, lon: 21, heading },
});
const found = N.onRoute(trip, along, [
  section('zgodny', 200, 800, 0),
  section('pod-prad', 800, 200, 180),
  section('daleki', 5000, 6000, 0),
]);
assert.deepStrictEqual(found.map((f) => f.section.id), ['zgodny']);
assert(Math.abs(found[0].from - 200) < 2 && Math.abs(found[0].to - 800) < 2);

assert.deepStrictEqual(N.places({ features: [{
  geometry: { coordinates: [21, 52] },
  properties: { street: 'Polna', housenumber: '3', city: 'Płock', country: 'Polska' },
}, { geometry: {}, properties: {} }] }), [{ name: 'Polna 3', details: 'Płock', lat: 52, lon: 21 }]);
const twice = { geometry: { coordinates: [21, 52] }, properties: { name: 'Rynek', city: 'Płock' } };
assert.strictEqual(N.places({ features: [twice, twice] }).length, 1);
assert(N.searchUrl('a b', { lat: 52.2297, lon: 21.0122 }).includes('lat=52.23&lon=21.01'));
assert(N.routeUrl({ lat: 52, lon: 21 }, { lat: 53, lon: 20 }, 359.7).endsWith('&bearings=0,60;'));
for (const [meters, text] of [[40, '50 metrów'], [480, '500 metrów'], [1000, '1 kilometr'],
  [1500, '1,5 kilometra'], [2000, '2 kilometry'], [5000, '5 kilometrów'], [12000, '12 kilometrów'],
  [22000, '22 kilometry']]) assert.strictEqual(N.spokenDistance(meters), text);

// Przejazd co 10 m: każdy manewr zapowiadany z wyprzedzeniem i w chwili wykonania
function ride(speed, length, measured) {
  const turn = { at: length, arrow: '→', text: 'Skręć w prawo — Długa' };
  const voice = N.createAnnouncer();
  const heard = [];
  for (let at = 0; at < length; at += 10) {
    const text = voice.update({ along: at, next: turn, toNextM: length - at }, speed, measured);
    if (text) heard.push(text);
  }
  return heard;
}
assert.deepStrictEqual(ride(50, 5000), ['Jedź prosto przez 5 kilometrów.',
  'Za 700 metrów skręć w prawo, Długa.', 'Za 300 metrów skręć w prawo, Długa.', 'Skręć w prawo, Długa.']);
assert.deepStrictEqual(ride(120, 2500), ['Za 2,5 kilometra skręć w prawo, Długa.',
  'Za 2 kilometry skręć w prawo, Długa.', 'Za 500 metrów skręć w prawo, Długa.', 'Skręć w prawo, Długa.']);
// Blisko progu nie powtarzamy tego samego dwa razy z rzędu
assert.deepStrictEqual(ride(50, 350), ['Za 350 metrów skręć w prawo, Długa.', 'Skręć w prawo, Długa.']);
const withSection = ride(90, 1500, [{ from: 1200, section: { id: 'x', limit: 70 } }]).join(' ');
assert.strictEqual(withSection.match(/odcinkowy pomiar/g).length, 1);
assert(withSection.includes('Za 1 kilometr odcinkowy pomiar prędkości, ograniczenie 70'));
console.log('Nawigacja: OK');
