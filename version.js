// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '3.5.0',
    date: '2026-11-30',
    notes: [
      'Rondo na czarnym ekranie i w module wskazówki: przygaszone mijane zjazdy, jasny wybrany zjazd z numerem',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
