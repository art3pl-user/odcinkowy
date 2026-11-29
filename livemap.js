// Mapa na ekranie pomiaru: podąża za autem, obraca się w kierunku jazdy
// i sama dobiera przybliżenie.
(function (root) {
  'use strict';

  const AHEAD = 0.22;            // auto tyle wysokości poniżej środka — więcej drogi przed nami
  const DRAG_PX = 12;            // dalsze przeciągnięcie przerywa śledzenie
  const MANUAL_ZOOM_MS = 20000;  // tak długo szanujemy ręczne przybliżenie

  const follower = Follow.createFollower();
  let view = { bearing: null, zoom: 16 };
  let manualUntil = 0;

  const settings = () => Storage_.settings();

  // Mapa w elemencie .map-box; zwraca obiekt do rysowania na niej i sterowania
  function create(box) {
    const element = box.querySelector('.map');
    const map = UI.createMap(element, { zoomControl: false, attributionControl: false, doubleClickZoom: false });
    let following = true;
    let fix = null;
    let angle = 0;               // bieżący obrót w stopniach (bez zawijania na 360)
    let size = '';               // rozmiar ustawiony dla obracanej mapy
    let shown = '';              // ostatnio ustawiony widok — bez zmian nie rysujemy
    const pointers = new Map();

    // Obracana mapa to kwadrat o boku równym przekątnej pola, żeby nie było pustych rogów
    function resize(rotating) {
      const { clientWidth: width, clientHeight: height } = box;
      const side = Math.ceil(Math.hypot(width, height));
      const next = rotating ? width + 'x' + height : '';
      box.classList.toggle('rotating', rotating);
      if (next === size) return;
      size = next;
      Object.assign(element.style, rotating
        ? { inset: 'auto', width: side + 'px', height: side + 'px', left: (width - side) / 2 + 'px', top: (height - side) / 2 + 'px' }
        : { inset: '', width: '', height: '', left: '', top: '' });
      map.invalidateSize({ pan: false, animate: false });
    }

    // Dopóki obracana mapa podąża za autem, przesuwanie palcem obsługujemy sami
    const dragging = () => map.dragging[following && settings().mapRotate ? 'disable' : 'enable']();

    function apply() {
      dragging();
      if (!box.clientWidth || !box.clientHeight) return;
      const rotating = following && settings().mapRotate && view.bearing !== null;
      resize(rotating);
      angle = rotating ? Follow.continuous(angle, -view.bearing) : 0;
      const transform = rotating ? 'rotate(' + Math.round(angle) + 'deg)' : '';
      if (element.style.transform !== transform) element.style.transform = transform;
      box.querySelector('.map-center').hidden = following;
      if (!fix) return;
      const first = map.getZoom() < 10;
      const automatic = settings().mapAutoZoom && Date.now() >= manualUntil;
      const zoom = automatic ? view.zoom : first ? 16 : map.getZoom();
      if (!following) return;
      let center = [fix.lat, fix.lon];
      if (rotating) {
        // Środek widoku leży przed autem, w kierunku jazdy
        const radians = view.bearing * Math.PI / 180;
        const ahead = box.clientHeight * AHEAD;
        const point = map.project(center, zoom).add([Math.sin(radians) * ahead, -Math.cos(radians) * ahead]);
        center = map.unproject(point, zoom);
      }
      const target = L.latLng(center);
      const next = [target.lat.toFixed(5), target.lng.toFixed(5), zoom, size,
        box.clientWidth, box.clientHeight].join();
      if (next === shown) return;
      shown = next;
      map.setView(target, zoom, { animate: false });
    }

    function release() {
      if (!following) return;
      following = false;
      shown = '';
      apply();
    }

    // Przy obróconej mapie przeciąganie szłoby w złą stronę, więc najpierw
    // wracamy do północy; kolejny gest przesuwa już normalnie
    element.addEventListener('pointerdown', (e) => {
      // Pierwszy palec zaczyna gest od nowa, nawet gdy poprzedni nie został zamknięty
      if (e.isPrimary) pointers.clear();
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size > 1) manualUntil = Date.now() + MANUAL_ZOOM_MS;
    });
    element.addEventListener('pointermove', (e) => {
      const from = pointers.get(e.pointerId);
      if (from && pointers.size === 1 && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > DRAG_PX) release();
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
      element.addEventListener(type, (e) => pointers.delete(e.pointerId));
    }
    map.on('dragstart', release);
    element.addEventListener('wheel', () => { manualUntil = Date.now() + MANUAL_ZOOM_MS; }, { passive: true });

    box.addEventListener('click', (e) => {
      const button = e.target.closest('[data-zoom]');
      if (!button) return;
      manualUntil = Date.now() + MANUAL_ZOOM_MS;
      map.setZoom(map.getZoom() + Number(button.dataset.zoom), { animate: false });
    });
    new ResizeObserver(() => apply()).observe(box);

    return {
      map,
      // position: ostatni odczyt GPS albo null
      show(position) {
        fix = position;
        apply();
      },
      follow() {
        following = true;
        manualUntil = 0;
        shown = '';
        apply();
      },
    };
  }

  root.LiveMap = {
    create,
    // Nowy odczyt GPS: wyznacza kierunek i przybliżenie wspólne dla wszystkich map
    update(reading) {
      view = follower.update(reading);
    },
  };
})(this);
