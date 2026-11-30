// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '3.2.0',
    date: '2026-11-30',
    notes: [
      'Czarny ekran oszczędny z prędkością i średnimi — włączysz go z belki menu',
      'Nowe ekrany domyślne dla nowych instalacji: po trzy w pionie i w poziomie',
      'Na obecnym telefonie wstawisz je przyciskiem „Przywróć domyślny układ” w edytorze',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
