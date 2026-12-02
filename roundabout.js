// Ikona ronda: wjazd od dołu, mijane zjazdy przygaszone, wybrany zjazd jasny.
// ring: { n, skipped: [kąty], chosen: kąt } — kąt liczymy od wjazdu przeciwnie do
// ruchu wskazówek (ruch prawostronny), w stopniach.
(function (root) {
  'use strict';

  const CENTER = [50, 46];
  const R = 20;                  // promień pierścienia
  const LEG = 17;                // długość odnogi za pierścieniem
  const HEAD = 13;               // grot strzałki
  const MIN_GAP = 26;            // tak blisko siebie odnogi pozostają rozróżnialne
  const MIN_ANGLE = 18;          // najbliżej wjazdu, żeby nie zlewał się z odnogą
  const MAX_ANGLE = 342;

  const RAD = Math.PI / 180;
  const round = (x) => Math.round(x * 10) / 10;

  // Kąty do narysowania: odległe od siebie co najmniej MIN_GAP, w tej samej kolejności.
  // Wybrany zjazd zostaje tam, gdzie jest; mijane odsuwamy od niego.
  function layout(ring) {
    const k = ring.skipped.length;
    let chosen = Math.min(MAX_ANGLE, Math.max(MIN_ANGLE + MIN_GAP * k, ring.chosen));
    const skipped = [...ring.skipped].sort((a, b) => a - b).map((a) => Math.max(MIN_ANGLE, a));
    let limit = chosen;
    for (let i = k - 1; i >= 0; i--) {
      skipped[i] = Math.min(skipped[i], limit - MIN_GAP);
      limit = skipped[i];
    }
    // Za mało miejsca przy wjeździe: rozsuwamy w górę
    let floor = MIN_ANGLE;
    for (let i = 0; i < k; i++) {
      skipped[i] = Math.max(skipped[i], floor);
      floor = skipped[i] + MIN_GAP;
    }
    chosen = Math.max(chosen, floor);
    return { skipped, chosen: Math.min(MAX_ANGLE + MIN_GAP, chosen) };
  }

  // Punkt na pierścieniu lub dalej na odnodze (angle: od wjazdu, przeciwnie do ruchu wskazówek)
  function at(angle, radius) {
    return [round(CENTER[0] + radius * Math.sin(angle * RAD)), round(CENTER[1] + radius * Math.cos(angle * RAD))];
  }

  function svgElement(name, attributes, parent) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    parent?.append(node);
    return node;
  }

  // Wypełnia grupę SVG ikoną ronda. Kolory z klas: ring-dim i ring-on.
  function fill(group, ring) {
    const shown = layout(ring);
    group.replaceChildren();
    const line = (a, b, cls) => svgElement('path', { class: cls, d: 'M' + a.join(' ') + ' L' + b.join(' ') }, group);

    svgElement('circle', { class: 'ring-dim', cx: CENTER[0], cy: CENTER[1], r: R }, group);
    for (const angle of shown.skipped) line(at(angle, R), at(angle, R + LEG + HEAD * 0.6), 'ring-dim');

    // Wjazd i łuk po pierścieniu do wybranego zjazdu: jasne i grube
    const start = at(0, R);
    line([50, 99], start, 'ring-on');
    const end = at(shown.chosen, R);
    svgElement('path', {
      class: 'ring-on',
      d: 'M' + start.join(' ') + ' A' + R + ' ' + R + ' 0 ' + (shown.chosen > 180 ? 1 : 0) + ' 0 ' + end.join(' '),
    }, group);

    // Odnoga wybranego zjazdu z grotem skierowanym na zewnątrz ronda
    const direction = [Math.sin(shown.chosen * RAD), Math.cos(shown.chosen * RAD)];
    const tip = at(shown.chosen, R + LEG + HEAD);
    const base = at(shown.chosen, R + LEG);
    line(end, base, 'ring-on');
    const side = [-direction[1] * HEAD * 0.72, direction[0] * HEAD * 0.72];
    svgElement('path', {
      class: 'ring-head',
      d: 'M' + tip.join(' ') + ' L' + [round(base[0] + side[0]), round(base[1] + side[1])].join(' ') +
        ' L' + [round(base[0] - side[0]), round(base[1] - side[1])].join(' ') + ' Z',
    }, group);

    const number = svgElement('text', { class: 'ring-number', x: CENTER[0], y: CENTER[1] + 1 }, group);
    number.textContent = String(ring.n);
  }

  // Samodzielny element SVG (np. w module wskazówki)
  function icon(ring) {
    const svg = svgElement('svg', { viewBox: '0 0 100 100', class: 'ring-icon', 'aria-hidden': 'true' });
    fill(svgElement('g', {}, svg), ring);
    return svg;
  }

  const api = { layout, at, fill, icon };

  if (typeof module !== 'undefined') module.exports = api;
  else root.Roundabout = api;
})(this);
