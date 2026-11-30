// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '3.3.0',
    date: '2026-11-30',
    notes: [
      'Na czarnym ekranie przy wyznaczonej trasie widać po prawej dużą strzałkę i odległość do skrętu',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
