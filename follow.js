// Prowadzenie mapy: kierunek "do góry" i przybliżenie zależne od zakrętów
// i prędkości — bez dostępu do DOM.
(function (root) {
  'use strict';

  const MOVING_KMH = 5;          // wolniej kierunek z GPS jest przypadkowy
  const IGNORE_DEG = 3;          // mniejszych drgań kierunku nie przenosimy na mapę
  const TURN_DEG = 30;           // taka zmiana kierunku to zakręt...
  const TURN_MS = 8000;          // ...jeśli nastąpiła w tym czasie
  const OUT_HOLD_MS = 5000;      // oddalamy najwyżej o stopień na tyle czasu
  const MIN_ZOOM = 14;
  const MAX_ZOOM = 18;

  // Różnica kierunków w zakresie -180..180
  const turn = (from, to) => ((to - from + 540) % 360) - 180;

  // Im bliżej manewru, tym bliżej mapa
  const byTurn = (meters) => (meters <= 150 ? 18 : meters <= 400 ? 17 : meters <= 1000 ? 16
    : meters <= 3000 ? 15 : 14);

  // Bez trasy: im dłużej jedziemy prosto, tym dalej
  const byStraight = (meters) => (meters < 150 ? 17 : meters < 600 ? 16 : meters < 2000 ? 15 : 14);

  // Przy małej prędkości daleki widok nie jest potrzebny
  const bySpeed = (kmh) => (kmh < 30 ? 17 : kmh < 60 ? 16 : kmh < 90 ? 15 : MIN_ZOOM);

  function createFollower() {
    let bearing = null;          // kierunek jazdy w stopniach
    let zoom = 16;
    let outAt = 0;               // kiedy ostatnio oddaliliśmy
    let straightM = 0;           // droga od ostatniego zakrętu
    let history = [];            // kierunki z ostatnich sekund
    let lastT = null;

    return {
      // t: ms; speedKmh; course: stopnie lub null; toTurnM: do manewru nawigacji lub null
      update({ t, speedKmh, course, toTurnM }) {
        const dt = lastT === null ? 0 : Math.min(5, Math.max(0, (t - lastT) / 1000));
        lastT = t;
        const moving = speedKmh >= MOVING_KMH && Number.isFinite(course);
        let turning = false;
        if (moving) {
          if (bearing === null || Math.abs(turn(bearing, course)) >= IGNORE_DEG) bearing = course;
          history = history.filter((h) => t - h.t <= TURN_MS);
          turning = history.some((h) => Math.abs(turn(h.course, course)) >= TURN_DEG);
          history.push({ t, course });
          straightM = turning ? 0 : straightM + speedKmh / 3.6 * dt;
        }
        // Na postoju przybliżenie zostaje bez zmian
        if (speedKmh >= MOVING_KMH) {
          let target = Number.isFinite(toTurnM) ? byTurn(toTurnM)
            : Math.min(byStraight(straightM), bySpeed(speedKmh) + 1);
          // Daleko od manewru wolna jazda i tak wymaga bliższego widoku
          if (Number.isFinite(toTurnM)) target = Math.max(target, bySpeed(speedKmh));
          if (turning) target = Math.max(target, speedKmh < 70 ? 18 : 17);
          target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, target));
          // Przybliżamy od razu, oddalamy stopniowo
          if (target > zoom) {
            zoom = target;
            outAt = t;
          } else if (target < zoom && t - outAt >= OUT_HOLD_MS) {
            zoom -= 1;
            outAt = t;
          }
        }
        return { bearing, zoom };
      },
    };
  }

  // Kąt dla obrotu CSS bliski poprzedniemu, żeby mapa nie kręciła się "naokoło"
  const continuous = (previous, next) => previous + turn(((previous % 360) + 360) % 360, next);

  const api = { createFollower, continuous };

  if (typeof module !== 'undefined') module.exports = api;
  else root.Follow = api;
})(this);
