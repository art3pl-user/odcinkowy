// Dopasowanie do ekranu: rzeczywista widoczna wysokość i margines od krawędzi.
(function () {
  'use strict';

  const style = document.documentElement.style;
  const viewport = window.visualViewport;
  let lastWidth = 0;

  // Część przeglądarek podaje stronie wysokość większą niż widoczna
  // (belki, tryb pełnoekranowy), więc bierzemy to, co naprawdę widać
  function height() {
    // Przy powiększeniu palcami albo otwartej klawiaturze nie ściskamy aplikacji
    // Klawiatura zmniejsza tylko wysokość; zmiana szerokości to obrót telefonu
    const width = Math.round(viewport ? viewport.width : window.innerWidth);
    const typing = width === lastWidth && document.activeElement?.matches('input[type="text"], input[type="number"]');
    if (typing || (viewport && Math.abs(viewport.scale - 1) > 0.01)) return;
    lastWidth = width;
    style.setProperty('--app-height', Math.round(viewport ? viewport.height : window.innerHeight) + 'px');
  }

  // Po obrocie telefon podaje nowy rozmiar z opóźnieniem
  function later() {
    height();
    for (const ms of [100, 400, 1000]) setTimeout(height, ms);
  }

  viewport?.addEventListener('resize', height);
  window.addEventListener('resize', height);
  window.addEventListener('orientationchange', later);
  window.addEventListener('pageshow', later);
  document.addEventListener('visibilitychange', later);
  document.addEventListener('fullscreenchange', later);
  document.addEventListener('focusout', later);
  later();

  window.Fit = {
    // Odstęp od krawędzi chroni przed zaokrąglonymi rogami i obudową
    setEdge: (pixels) => style.setProperty('--edge', pixels + 'px'),
  };
})();
