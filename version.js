// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '3.5.2',
    date: '2026-12-04',
    notes: [
      'Poprawna zapowiedź rozwidlenia i zjazdu z drogi, gdy serwer nie podaje strony (nie zgadujemy już "prawej")',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
