// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '3.0.0',
    date: '2026-11-29',
    notes: [
      'Mniejsze zużycie energii: ślad jazdy nie jest rysowany na mapie na bieżąco',
      'Trasa zapisuje się sama po 5 s jazdy i kończy po postoju lub zamknięciu aplikacji — bez START i STOP',
      'Osobne średnie: z całej jazdy i z odcinka pomiarowego',
      'Konfiguracja ma zakładkę Kamera: rozdzielczość, klatki, napisy, długość i ilość nagrań',
      'W Nagraniach możesz zaznaczyć i usunąć wiele naraz',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
