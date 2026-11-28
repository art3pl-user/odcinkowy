// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.3.1',
    date: '2026-11-28',
    notes: [
      'Poprawka edytora: te same moduły mogą być na kilku ekranach, a dodanie na jednym nie usuwa ich z innego',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
