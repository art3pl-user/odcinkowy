// Czarny ekran oszczędny: prędkość, średnie i przy wyznaczonej trasie strzałka do
// skrętu. Mapa i podgląd kamery nie są wtedy rysowane, a czarne piksele OLED nie świecą.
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

  // Kąty strzałek dla znaków używanych przez nawigację (0 = prosto)
  const ANGLES = { '↑': 0, '↗': 45, '→': 90, '↘': 135, '↖': -45, '←': -90, '↙': -135 };

  // Gruba strzałka: trzon od dołu, zgięcie w stronę manewru i grot
  function shape(glyph) {
    if (glyph in ANGLES) {
      const angle = ANGLES[glyph] * Math.PI / 180;
      const point = (x, y) => x.toFixed(1) + ' ' + y.toFixed(1);
      const [dx, dy] = [Math.sin(angle), -Math.cos(angle)];
      // Przy ostrym skręcie trzon stoi z boku i zgina się wyżej, żeby grot go nie zasłaniał
      const sharp = Math.abs(ANGLES[glyph]) > 90;
      const [bendX, bendY] = sharp ? [50 - Math.sign(ANGLES[glyph]) * 18, 34] : [50, 56];
      const length = sharp ? 38 : 30;
      const [x, y] = [bendX + dx * length, bendY + dy * length];
      return {
        line: 'M' + bendX + ' 94 L' + bendX + ' ' + bendY + ' L' + point(x, y),
        head: 'M' + point(x + dx * 19, y + dy * 19) + ' L' + point(x - dy * 17, y + dx * 17) +
          ' L' + point(x + dy * 17, y - dx * 17) + ' Z',
      };
    }
    // Zawracanie
    if (glyph === '↶') return { line: 'M70 94 V40 A21 21 0 0 0 28 40 V58', head: 'M28 82 L11 56 H45 Z' };
    // Rondo z miejscem na numer zjazdu
    if (glyph === '↺') {
      return { line: 'M50 96 V78 M50 78 A28 28 0 1 1 72 67', head: 'M83 55 L84 81 L59 73 Z' };
    }
    return { line: '', head: '', text: glyph };
  }

  // guide: { arrow, distance, street, note, exit } albo null, gdy nie ma trasy
  function paintGuide(guide) {
    el('black-nav').hidden = !guide;
    screen.classList.toggle('nav', Boolean(guide));
    if (!guide) return;
    const arrow = el('black-arrow');
    const key = guide.ring ? JSON.stringify(guide.ring) : guide.arrow + (guide.exit || '');
    if (arrow.dataset.key !== key) {
      arrow.dataset.key = key;
      // Rondo z odnogami: przygaszone mijane zjazdy, jasny wybrany
      el('black-ring').replaceChildren();
      arrow.classList.toggle('ringed', Boolean(guide.ring));
      if (guide.ring) {
        el('black-arrow-line').setAttribute('d', '');
        el('black-arrow-head').setAttribute('d', '');
        el('black-arrow-text').textContent = '';
        Roundabout.fill(el('black-ring'), guide.ring);
        arrow.classList.remove('sign');
      } else {
      const { line, head, text } = shape(guide.arrow);
      el('black-arrow-line').setAttribute('d', line);
      el('black-arrow-head').setAttribute('d', head);
      el('black-arrow-text').textContent = text || guide.exit || '';
      arrow.classList.toggle('sign', Boolean(text));
      }
    }
    put('black-distance', guide.distance);
    put('black-street', guide.street);
    put('black-note', guide.note);
  }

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
    // speed, trip, section: teksty; over: przekroczone ograniczenie; guide: nawigacja
    paint({ speed, trip, section, sectionLabel, over, status, guide }) {
      paintGuide(guide);
      put('black-speed', speed);
      put('black-trip', trip);
      put('black-section', section);
      put('black-section-label', sectionLabel);
      put('black-status', status);
      el('black-speed').classList.toggle('over', over);
    },
  };
})(this);
