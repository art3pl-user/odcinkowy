// Numer wydania i lista nowości. Po zmianie: node tools/release.js
(function (root) {
  'use strict';

  const release = {
    version: '2.8.2',
    date: '2026-11-29',
    notes: [
      'Przed skróceniem pętli nagrań aplikacja pyta, co zrobić z nagraniami, które się nie zmieszczą',
      'Aplikacja działa tylko w jednym oknie naraz, więc kopie nie nadpisują sobie danych',
      'Strona zgłoszeń pokazuje też starsze pozycje',
    ],
  };

  if (typeof module !== 'undefined') module.exports = release;
  else root.RELEASE = release;
})(this);
