// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '3.4.1',
    date: '2026-11-30',
    notes: [
      'Na czarnym ekranie w pionie strzałka jest na górze, a prędkość i średnie pod nią',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
