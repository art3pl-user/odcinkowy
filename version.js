// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.3.0',
    date: '2026-11-28',
    notes: [
      'Własny układ ekranów: Konfiguracja → Układ ekranów, osobno dla pionu i poziomu',
      'Ręczny podział ekranu, dodawanie i usuwanie modułów oraz do 6 ekranów',
      'Ekrany przewijasz palcem w lewo i prawo',
      'Przy mapie jest przycisk „Zapisz”, gdy na tym ekranie nie widać kamery',
      '„Co nowego” znajdziesz w Konfiguracji, a nie na ekranie startowym',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
