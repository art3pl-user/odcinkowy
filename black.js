// Czarny ekran oszczędny: tylko prędkość i średnie. Mapa i podgląd kamery nie są
// wtedy rysowane, a czarne piksele ekranu OLED nie świecą.
(function (root) {
  'use strict';

  const SHIFT_MS = 60000;        // co tyle przesuwamy napisy, by nie wypaliły ekranu
  const SHIFT_PX = 12;
  const HINT_MS = 5000;          // tyle widać podpowiedź, jak wrócić

  const { el } = UI;
  const screen = el('black');
  const inner = el('black-inner');
  const hint = el('black-hint');
  let shiftTimer = null;
  let hintTimer = null;

  const put = (id, text) => {
    const element = el(id);
    if (element.textContent !== text) element.textContent = text;
  };

  const active = () => !screen.hidden;

  function shift() {
    const move = () => Math.round((Math.random() * 2 - 1) * SHIFT_PX) + 'px';
    inner.style.transform = 'translate(' + move() + ', ' + move() + ')';
  }

  function open() {
    if (active()) return;
    Recorder.minimize();
    screen.hidden = false;
    document.body.classList.add('black');
    inner.style.transform = '';
    shiftTimer = setInterval(shift, SHIFT_MS);
    hint.classList.remove('gone');
    hintTimer = setTimeout(() => hint.classList.add('gone'), HINT_MS);
    Dashboard.show();            // mapa i kamera wiedzą, że ich nie widać
    Measure.refresh();
  }

  function close() {
    if (!active()) return;
    clearInterval(shiftTimer);
    clearTimeout(hintTimer);
    screen.hidden = true;
    document.body.classList.remove('black');
    Dashboard.show();
    Measure.refresh();
  }

  screen.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });
  window.addEventListener('hashchange', close);
  // Włącza się z belki menu albo z menu, także z innej zakładki
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-action="black"]')) return;
    if (document.body.dataset.view !== 'measure') {
      window.addEventListener('hashchange', () => setTimeout(open), { once: true });
      location.hash = 'pomiar';
    } else {
      open();
    }
  });

  root.Black = {
    active,
    // speed, trip, section: teksty; over: przekroczone ograniczenie
    paint({ speed, trip, section, sectionLabel, over, status }) {
      put('black-speed', speed);
      put('black-trip', trip);
      put('black-section', section);
      put('black-section-label', sectionLabel);
      put('black-status', status);
      el('black-speed').classList.toggle('over', over);
    },
  };
})(this);
