// Wykrywanie jazdy: kiedy zacząć i zakończyć zapis trasy — bez dostępu do DOM.
(function (root) {
  'use strict';

  const START_KMH = 10;          // szybciej niż pieszo
  const MOVING_KMH = 5;          // poniżej tego w trakcie jazdy to postój
  const START_MS = 5000;         // tyle ciągłego ruchu rozpoczyna zapis
  const MAX_STEP_MS = 5000;      // dłuższa przerwa w GPS przerywa liczenie ruchu

  // stopMs: funkcja zwracająca czas postoju kończący jazdę
  function createDetector(stopMs) {
    let buffer = [];             // odczyty od początku ruchu, przed startem zapisu
    let driving = false;
    let movedAt = 0;

    return {
      // fix: odczyt z polem t (ms); speedKmh: prędkość lub null.
      // Zwraca { start: [odczyty] }, { stop: true } albo { moving }.
      update(fix, speedKmh) {
        if (driving) {
          if (fix.t - movedAt >= stopMs()) {
            driving = false;
            buffer = speedKmh >= START_KMH ? [fix] : [];
            return { stop: true };
          }
          const moving = speedKmh >= MOVING_KMH;
          if (moving) movedAt = fix.t;
          return { moving };
        }
        const last = buffer[buffer.length - 1];
        if (!(speedKmh >= START_KMH)) {
          buffer = [];
        } else {
          if (last && fix.t - last.t > MAX_STEP_MS) buffer = [];
          buffer.push(fix);
        }
        if (buffer.length > 1 && fix.t - buffer[0].t >= START_MS) {
          const fixes = buffer;
          buffer = [];
          driving = true;
          movedAt = fix.t;
          return { start: fixes };
        }
        return {};
      },
      // Postój bez nowych odczytów (np. utrata GPS) też kończy jazdę
      expired(now) {
        if (!driving || now - movedAt < stopMs()) return false;
        driving = false;
        buffer = [];
        return true;
      },
      reset() {
        driving = false;
        buffer = [];
      },
    };
  }

  const api = { createDetector, START_KMH, START_MS };

  if (typeof module !== 'undefined') module.exports = api;
  else root.Drive = api;
})(this);
