// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.7.1',
    date: '2026-11-29',
    notes: [
      'Lepsze dopasowanie do różnych ekranów w pionie i poziomie',
      'Nowe ustawienie: margines od krawędzi (Konfiguracja → Mapa i ekran)',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
