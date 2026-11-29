// Tylko jedna otwarta kopia aplikacji naraz — dwie nadpisywałyby sobie
// trwający pomiar i nagrania.
(function (root) {
  'use strict';

  const NAME = 'odcinkowy-aplikacja';
  const WAIT_MS = 5000;          // tyle czekamy, aż druga kopia zapisze dane i odda dostęp

  const { el } = UI;
  const locks = navigator.locks;
  const channel = root.BroadcastChannel ? new BroadcastChannel(NAME) : null;

  let release = null;            // zwalnia dostęp posiadany przez tę kopię
  let shutdown = async () => {}; // zatrzymuje pomiar i nagrywanie
  let leaving = false;

  function screen(text, button, action) {
    el('instance-text').textContent = text;
    const control = el('instance-button');
    control.textContent = button;
    control.disabled = false;
    control.onclick = () => {
      control.disabled = true;
      action();
    };
    el('instance').hidden = false;
  }

  const movedAway = () => screen('Aplikacja działa teraz w innym oknie. Dane z tego okna zostały zapisane.',
    'Wróć do tego okna', () => location.reload());

  // Prosi o dostęp; obietnica spełnia się, gdy ta kopia go dostanie
  function request(options) {
    return new Promise((resolve) => {
      locks.request(NAME, options, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return new Promise((done) => { release = done; });
      }).catch((err) => {
        // Inna kopia przejęła dostęp siłą (ta nie odpowiadała na czas)
        if (err.name === 'AbortError' && release) {
          release = null;
          leave();
        }
        resolve(false);
      });
    });
  }

  // Oddaje dostęp: najpierw zapis danych, potem zwolnienie
  async function leave() {
    if (leaving) return;
    leaving = true;
    movedAway();
    try {
      await shutdown();
    } catch (err) {
      console.error(err);
    }
    release?.();
    release = null;
  }

  async function takeOver() {
    channel?.postMessage('release');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), WAIT_MS);
    let owned = await request({ signal: abort.signal });
    clearTimeout(timer);
    // Uśpiona w tle kopia może nie odpowiedzieć
    if (!owned) owned = await request({ steal: true });
    return owned;
  }

  channel?.addEventListener('message', (event) => {
    if (event.data === 'release' && release) leave();
  });

  root.Instance = {
    // onLeave: wywoływane, gdy aplikację przejmuje inne okno
    async acquire(onLeave) {
      shutdown = onLeave;
      // Starsze przeglądarki działają jak dotąd
      if (!locks || await request({ ifAvailable: true })) return;
      await new Promise((resolve) => {
        screen('Aplikacja jest już otwarta w innym oknie.', 'Użyj w tym oknie', async () => {
          if (await takeOver()) {
            el('instance').hidden = true;
            resolve();
          } else {
            location.reload();
          }
        });
      });
    },
  };
})(this);
