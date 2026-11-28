// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.6.0',
    date: '2026-11-28',
    notes: [
      'Nowe moduły w edytorze układu: Ograniczenie prędkości, Wskazówka skrętu i Szukaj celu',
      'Asystent odcinka: ile do końca i jak jechać, by średnia zmieściła się w limicie',
      'Ulubione i ostatnie cele, także jako moduł na ekranie',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
