#!/usr/bin/env node
// Sprawdza odczyt ograniczeń i dopasowanie do drogi:  node tools/check_limits.js
const assert = require('assert');
const L = require('../limits.js');

for (const [value, tags, expected] of [
  ['50', {}, 50], ['PL:urban', {}, 50], ['PL:motorway', {}, 140], ['PL:living_street', {}, 20],
  ['PL:rural', {}, 90], ['PL:rural', { oneway: 'yes', lanes: '2' }, 100],
  ['none', {}, null], ['walk', {}, null], ['30 mph', {}, null], ['PL:zone30', {}, null], [undefined, {}, null],
]) assert.strictEqual(L.parseSpeed(value, tags), expected, String(value));

// Droga z zachodu na wschód (id 1) i odległości w metrach od niej
const north = (m) => 52 + m / 111195;
const road = (id, offset, tags, [from, to] = [21, 21.01]) => L.compact({
  type: 'way', id, tags,
  geometry: [{ lat: north(offset), lon: from }, { lat: north(offset), lon: to }],
});
const at = (offset, lon = 21.005) => ({ lat: north(offset), lon, accuracy: 10 });

const main = road(1, 0, { highway: 'primary', maxspeed: '70' });
assert.deepStrictEqual(L.match([main], at(5), 90), { id: 1, limit: 70 });
assert.deepStrictEqual(L.match([main], at(5), 270), { id: 1, limit: 70 });
assert.strictEqual(L.match([main], at(5), 0), null, 'poprzeczny kierunek');
assert.strictEqual(L.match([main], at(80), 90), null, 'za daleko');
assert.strictEqual(L.match([main], at(5), null), null, 'bez kierunku');

const split = road(2, 0, { highway: 'primary', 'maxspeed:forward': '50', 'maxspeed:backward': '90' });
assert.strictEqual(L.match([split], at(0), 90).limit, 50);
assert.strictEqual(L.match([split], at(0), 270).limit, 90);
const oneway = road(3, 0, { highway: 'primary', oneway: 'yes', maxspeed: '50' });
assert.strictEqual(L.match([oneway], at(0), 270), null, 'pod prąd');
assert.strictEqual(L.match([road(4, 0, { highway: 'primary', oneway: '-1', maxspeed: '50' })], at(0), 270).limit, 50);
assert.strictEqual(L.match([road(5, 0, { highway: 'residential', 'source:maxspeed': 'PL:urban' })], at(0), 90).limit, 50);

// Droga bez limitu obok drogi z limitem: nie przejmujemy cudzego limitu
const plain = road(6, 20, { highway: 'residential' });
assert.strictEqual(L.match([main, plain], at(19), 90).limit, null);
// Dwie bardzo bliskie drogi z różnymi limitami: nie zgadujemy...
const near = road(7, 8, { highway: 'service', maxspeed: '30' });
assert.strictEqual(L.match([main, near], at(4), 90).limit, null);
// ...chyba że już jechaliśmy jedną z nich
assert.deepStrictEqual(L.match([main, near], at(4), 90, 1), { id: 1, limit: 70 });

const key = L.cellKey(52.001, 21.001);
const [s, w, n, e] = L.cellBox(key);
assert(s < 52.001 && n > 52.001 && w < 21.001 && e > 21.001);
assert(L.query(key).includes(s + ',' + w + ',' + n + ',' + e));
assert.strictEqual(L.wanted({ lat: 52.001, lon: 21.001 }, null).length, 1);
const ahead = L.wanted({ lat: 52.019, lon: 21.025 }, 0);
assert(ahead.length > 1 && ahead[0] === L.cellKey(52.019, 21.025), 'obszar przed autem');
console.log('Ograniczenia prędkości: OK');
