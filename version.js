// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.5.0',
    date: '2026-11-28',
    notes: [
      'Nawigacja: cel, trasa na mapie i wskazówki na ekranie pomiaru',
      'Komunikaty głosowe i automatyczne przeliczanie trasy',
      'Ograniczenie prędkości na drodze, po której jedziesz — włącz w Konfiguracji',
      'Czerwona prędkość i sygnał po przekroczeniu o wybraną wartość',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
