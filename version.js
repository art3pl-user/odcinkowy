// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.4.0',
    date: '2026-11-28',
    notes: [
      'Nagrania mają osobne listy: „W pętli” i „Zapisane”',
      'Zapisane nagrania nie są usuwane automatycznie — usuwasz je tylko ręcznie',
      'Mniejsze napisy na obrazie z kamery: prędkość, średnia, data i współrzędne w jednej linii',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
