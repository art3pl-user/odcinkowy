// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.7.0',
    date: '2026-11-29',
    notes: [
      'Mapa obraca się w kierunku jazdy i sama dobiera przybliżenie',
      'Ekran pomiaru zajmuje cały wyświetlacz',
      'Belka menu pokazuje się po dotknięciu ekranu (można to wyłączyć w Konfiguracji)',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
