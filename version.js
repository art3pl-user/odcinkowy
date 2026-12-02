// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '3.5.1',
    date: '2026-11-30',
    notes: [
      'Pasek nawigacji na górze pokazuje nazwę ulicy w osobnym, wyraźnym wierszu',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
