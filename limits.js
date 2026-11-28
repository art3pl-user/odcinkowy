// Ograniczenia prędkości z danych OpenStreetMap: odczyt znaczników, podział na
// obszary i dopasowanie pozycji do drogi — bez dostępu do DOM.
(function (root) {
  'use strict';

  const CELL_LAT = 0.03;         // obszar ok. 3,3 × 3,4 km
  const CELL_LON = 0.05;
  const MARGIN_LAT = 0.0015;     // zakładka, by dopasowanie działało przy krawędzi
  const MARGIN_LON = 0.0025;
  const AHEAD_M = 2000;          // tak daleko przed autem pobieramy dane
  const MAX_ANGLE = 35;          // zgodność kierunku jazdy z kierunkiem drogi
  const ANGLE_WEIGHT = 0.3;      // metry kary za stopień różnicy
  const SAME_ROAD_BONUS_M = 12;  // trzymamy się drogi, po której już jedziemy
  const UNSURE_M = 6;            // przy mniejszej różnicy i innych limitach nie zgadujemy

  const RAD = Math.PI / 180;
  const METERS_LAT = RAD * 6371000;

  // Wartości domyślne dla oznaczeń typu "PL:urban" (samochód osobowy)
  const IMPLICIT = { 'PL:urban': 50, 'PL:motorway': 140, 'PL:living_street': 20 };

  function parseSpeed(value, tags) {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (/^\d{1,3}$/.test(text)) return Number(text) || null;
    if (text === 'PL:rural') {
      // Poza obszarem zabudowanym: 100 na jezdni dwupasowej drogi dwujezdniowej, inaczej 90
      return tags.oneway === 'yes' && Number(tags.lanes) >= 2 ? 100 : 90;
    }
    return IMPLICIT[text] || null;   // "none", "walk", "signals" itp. — nieznane
  }

  // Droga w zwartej postaci: punkty, kierunek ruchu i limity w obu kierunkach
  function compact(element) {
    const tags = element.tags || {};
    if (element.type !== 'way' || !Array.isArray(element.geometry) || element.geometry.length < 2) return null;
    const both = parseSpeed(tags.maxspeed, tags) ??
      parseSpeed(tags['maxspeed:type'] ?? tags['source:maxspeed'], tags);
    const oneway = tags.oneway === '-1' ? -1
      : tags.oneway === 'yes' || tags.oneway === '1' ||
        (tags.oneway !== 'no' && (tags.highway === 'motorway' || tags.junction === 'roundabout')) ? 1 : 0;
    const points = [];
    for (const p of element.geometry) {
      if (p && Number.isFinite(p.lat) && Number.isFinite(p.lon)) {
        points.push(Math.round(p.lat * 1e5) / 1e5, Math.round(p.lon * 1e5) / 1e5);
      }
    }
    return points.length < 4 ? null : {
      id: element.id,
      p: points,
      o: oneway,
      f: parseSpeed(tags['maxspeed:forward'], tags) ?? both,
      b: parseSpeed(tags['maxspeed:backward'], tags) ?? both,
    };
  }

  const cellKey = (lat, lon) => Math.floor(lat / CELL_LAT) + ':' + Math.floor(lon / CELL_LON);

  // Granice obszaru z zakładką: [południe, zachód, północ, wschód]
  function cellBox(key) {
    const [y, x] = key.split(':').map(Number);
    return [
      y * CELL_LAT - MARGIN_LAT, x * CELL_LON - MARGIN_LON,
      (y + 1) * CELL_LAT + MARGIN_LAT, (x + 1) * CELL_LON + MARGIN_LON,
    ].map((v) => Math.round(v * 1e5) / 1e5);
  }

  function query(key) {
    return '[out:json][timeout:25];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|' +
      'unclassified|residential|living_street)(_link)?$"](' + cellBox(key).join(',') + ');out tags geom qt;';
  }

  // Obszary potrzebne teraz i za chwilę, w kolejności pilności
  function wanted(fix, course) {
    const keys = [cellKey(fix.lat, fix.lon)];
    if (Number.isFinite(course)) {
      for (const distance of [AHEAD_M / 2, AHEAD_M]) {
        const lat = fix.lat + Math.cos(course * RAD) * distance / METERS_LAT;
        const lon = fix.lon + Math.sin(course * RAD) * distance / (METERS_LAT * Math.cos(fix.lat * RAD));
        const key = cellKey(lat, lon);
        if (!keys.includes(key)) keys.push(key);
      }
    }
    return keys;
  }

  const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

  // Najbliższy odcinek drogi zgodny z kierunkiem jazdy: { score, limit, id }
  function fit(way, fix, course, radius) {
    const scale = Math.cos(fix.lat * RAD) * METERS_LAT;
    let best = null;
    for (let i = 0; i + 3 < way.p.length; i += 2) {
      const ax = (way.p[i + 1] - fix.lon) * scale;
      const ay = (way.p[i] - fix.lat) * METERS_LAT;
      const dx = (way.p[i + 3] - fix.lon) * scale - ax;
      const dy = (way.p[i + 2] - fix.lat) * METERS_LAT - ay;
      const length2 = dx * dx + dy * dy;
      if (!length2) continue;
      const k = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
      const distance = Math.hypot(ax + k * dx, ay + k * dy);
      if (distance > radius) continue;
      const direction = (Math.atan2(dx, dy) / RAD + 360) % 360;
      const forward = angle(course, direction);
      const backward = 180 - forward;
      // Na drodze jednokierunkowej liczy się tylko dozwolony kierunek
      const along = way.o === 1 || (way.o === 0 && forward <= backward);
      const difference = along ? forward : backward;
      if (difference > MAX_ANGLE) continue;
      const score = distance + difference * ANGLE_WEIGHT;
      if (!best || score < best.score) best = { score, limit: along ? way.f : way.b, id: way.id };
    }
    return best;
  }

  // Zwraca { id, limit } (limit null = nieznany lub niepewny) albo null, gdy brak drogi
  function match(ways, fix, course, previousId) {
    if (!Number.isFinite(course)) return null;
    const radius = Math.max(25, Math.min(fix.accuracy || 25, 40));
    const found = [];
    for (const way of ways) {
      const result = fit(way, fix, course, radius);
      if (!result) continue;
      if (way.id === previousId) result.score -= SAME_ROAD_BONUS_M;
      found.push(result);
    }
    if (!found.length) return null;
    found.sort((a, b) => a.score - b.score);
    const [first] = found;
    const unsure = found.some((other) => other !== first && other.limit !== first.limit &&
      other.score - first.score < UNSURE_M);
    return { id: first.id, limit: unsure ? null : first.limit };
  }

  const api = { parseSpeed, compact, cellKey, cellBox, query, wanted, match };

  if (typeof module !== 'undefined') module.exports = api;
  else root.Limits = api;
})(this);
