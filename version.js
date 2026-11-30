// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '3.4.0',
    date: '2026-11-30',
    notes: [
      'Na czarnym ekranie pod strzałką i odległością widać nazwę ulicy',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
