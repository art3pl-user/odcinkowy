// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.8.1',
    date: '2026-11-29',
    notes: [
      'Pomiar nie przeciąga się, gdy przy końcu odcinka zabraknie sygnału GPS (np. w tunelu)',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
