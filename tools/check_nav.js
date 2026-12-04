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
assert.strictEqual(say('fork', 'straight'), 'Na rozwidleniu jedź prosto — Długa');
assert.strictEqual(say('fork', undefined), 'Na rozwidleniu jedź prosto — Długa');
assert.strictEqual(say('off ramp', 'straight'), 'Zjedź z drogi — Długa');
assert.strictEqual(say('off ramp', undefined), 'Zjedź z drogi — Długa');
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
// Ulubione i ostatnie cele
const at = (name, lat) => ({ name, details: '', lat, lon: 21 });
let places = N.cleanPlaces({ recent: [{ name: 'zly' }], favorites: 'x' });
assert.deepStrictEqual(places, { favorites: [], recent: [] });
for (let i = 0; i < 12; i++) places = N.addRecent(places, at('c' + i, 50 + i / 10));
assert.strictEqual(places.recent.length, 8);
places = N.addRecent(places, at('c5', 50.5));
assert.deepStrictEqual([places.recent[0].name, places.recent.length], ['c5', 8], 'powtórka na początek');
places = N.addFavorite(places, at('sklep', 49), '');
places = N.addFavorite(places, at('c5', 50.5), 'Praca');
places = N.addFavorite(places, at('mieszkanie', 48), 'Dom');
assert.deepStrictEqual(places.favorites.map((p) => p.name), ['mieszkanie', 'c5', 'sklep']);
places = N.addFavorite(places, at('nowe', 47), 'Dom');
assert.deepStrictEqual(places.favorites.filter((p) => p.label === 'Dom').map((p) => p.name), ['nowe']);
assert(!N.recentOnly(places).some((p) => p.name === 'c5'), 'ulubione nie powtarza się w ostatnich');
assert(!N.findFavorite(N.removeFavorite(places, at('c5', 50.5)), at('c5', 50.5)));
assert.deepStrictEqual(N.cleanPlaces(JSON.parse(JSON.stringify(places))), places);

// Asystent odcinka: 2 km z limitem 100 (72 s)
const S = require('../sections.js');
const advise = (travelled, seconds, limit = 100) => S.advice({ limit, travelled, remaining: 2000 - travelled, seconds });
assert.deepStrictEqual([advise(0, 0).status, advise(0, 0).targetKmh], ['ok', 100]);
assert.strictEqual(advise(1000, 40).status, 'ok');
const slow = advise(1000, 30);               // średnia 120: na resztę zostają 42 s
assert.deepStrictEqual([slow.status, slow.targetKmh, Math.round(slow.averageKmh)], ['slow', 85, 120]);
assert.deepStrictEqual([advise(1000, 20).status, advise(1000, 20).targetKmh], ['slow', 69]);
assert.strictEqual(advise(1000, 10).status, 'lost', 'potrzebne byłoby mniej niż 60% limitu');
assert.strictEqual(advise(1800, 40).status, 'lost', 'za wolno trzeba by jechać');
assert.strictEqual(advise(1900, 80).status, 'ok', 'czas minął, ale średnia jest w limicie');
assert.strictEqual(advise(1500, 80, null).status, 'nolimit');
for (let t = 1; t < 200; t++) {
  for (let d = 0; d <= 2000; d += 100) {
    const a = advise(d, t);
    assert(a.targetKmh === null || a.targetKmh <= 100, 'podpowiedź powyżej limitu');
    if (a.status === 'slow') {
      const average = 2000 / (t + (2000 - d) / (a.targetKmh / 3.6)) * 3.6;
      assert(average <= 100.001, 'podpowiedź nie mieści średniej w limicie');
    }
  }
}
// Cel tam, gdzie stoimy, oraz powtórzony punkt trasy
const here = { code: 'Ok', routes: [{ distance: 0, duration: 0,
  geometry: { coordinates: [[21, 52], [21, 52]] },
  legs: [{ steps: [{ distance: 0, duration: 0, maneuver: { type: 'arrive' } }] }] }] };
assert.strictEqual(N.route(here, {}), null);
const doubled = { destination: {}, points: [[52, 21], [52, 21]], maneuvers: trip.maneuvers, seconds: 1 };
assert(N.progress(doubled, N.measure(doubled.points), { lat: 52.001, lon: 21 }).off > 100);
// Po przeliczeniu trasy odcinek nie jest zapowiadany drugi raz
const warned = new Set();
const approach = () => N.createAnnouncer(warned).update(
  { along: 0, toNextM: 5000, next: { at: 5000, arrow: '→', text: 'Skręć w prawo' } }, 90,
  [{ from: 800, section: { id: 's' } }]);
assert(approach().includes('odcinkowy'));
assert(!approach().includes('odcinkowy'));
// Rondo: geometria z odpowiedzi serwera tras (dane z prawdziwej trasy przez rondo)
const roundabout = (exit, heading, skipped, exitBearing) => ({
  code: 'Ok', routes: [{ distance: 500, duration: 60, geometry: { coordinates: [[21, 52], [21, 52.004]] },
    legs: [{ steps: [
      { distance: 100, duration: 10, maneuver: { type: 'depart' }, name: '' },
      { distance: 40, duration: 5, name: 'Polna', maneuver: { type: 'roundabout', exit, bearing_before: heading, modifier: 'slight right' },
        intersections: [
          { bearings: [(heading + 180) % 360, 45, (heading + 30) % 360], entry: [false, false, true], in: 0, out: 2 },
          ...skipped.map((b) => ({ bearings: [(b + 20) % 360, b, (b + 200) % 360], entry: [true, true, false], in: 2, out: 0 })),
        ] },
      { distance: 360, duration: 45, name: 'Długa', maneuver: { type: 'exit roundabout', exit, bearing_before: 0, bearing_after: exitBearing }, intersections: [] },
      { distance: 0, duration: 0, maneuver: { type: 'arrive' }, name: '' },
    ] }] }],
});
let ringTrip = N.route(roundabout(2, 181, [195], 87), { name: 'c' });
const ringed = ringTrip.maneuvers.find((m) => m.ring);
assert.deepStrictEqual(ringed.ring, { n: 2, skipped: [166], chosen: 274 });
assert.strictEqual(N.route(roundabout(1, 81, [], 153), { name: 'c' }).maneuvers.find((m) => m.ring).ring.chosen, 108);
// Brak któregoś z mijanych zjazdów: zostaje ogólny symbol z numerem
ringTrip = N.route(roundabout(3, 181, [195], 87), { name: 'c' });
assert.strictEqual(ringTrip.maneuvers.find((m) => m.arrow === '↺').ring, undefined);

// Rysowanie ronda
const R = require('../roundabout.js');
const gap = (a) => a.slice(1).map((x, i) => x - a[i]);
for (const [skipped, chosen] of [[[], 100], [[80], 170], [[100, 190], 270], [[60, 120, 190], 250], [[150], 165], [[150, 158], 163], [[10, 20, 30], 40]]) {
  const shown = R.layout({ n: skipped.length + 1, skipped, chosen });
  const all = [...shown.skipped, shown.chosen];
  assert(all.every((a, i) => i === 0 || a - all[i - 1] >= 25.9), 'odnogi za blisko: ' + all);
  assert(all[0] >= 17.9 && shown.chosen <= 370, 'poza pierścieniem: ' + all);
  assert(gap(all).length === skipped.length);
}
assert.strictEqual(R.layout({ n: 1, skipped: [], chosen: 100 }).chosen, 100, 'bez mijanych zjazd stoi na miejscu');
assert.strictEqual(R.layout({ n: 2, skipped: [20], chosen: 170 }).chosen, 170, 'wybrany nie przesuwa się, gdy jest miejsce');
const [x, y] = R.at(90, 20);
assert(x > 60 && Math.abs(y - 46) < 0.5, 'kąt 90° to prawa strona');
console.log('Nawigacja: OK');
