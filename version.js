// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.8.0',
    date: '2026-11-29',
    notes: [
      'Mniejsze zużycie baterii i mniej ciepła: oszczędniejsze rysowanie mapy, kamery i ekranu',
      'Nowe ustawienia: tryb oszczędny i wygaszanie ekranu na długim postoju',
      'Gdy zabraknie miejsca, nagrywanie usuwa najstarsze niezapisane klipy i działa dalej',
      'Poprawki nawigacji, bazy odcinków offline i zapisu pomiaru',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
