// Mowa telefonu: polskie komunikaty nawigacji.
(function (root) {
  'use strict';

  const synth = root.speechSynthesis;
  let unlocked = false;
  let current = null;            // trzymamy odniesienie, inaczej bywa przerywane

  const supported = () => Boolean(synth && root.SpeechSynthesisUtterance);
  const polish = () => synth.getVoices().find((v) => /^pl([-_]|$)/i.test(v.lang)) || null;

  function utterance(text) {
    const speech = new SpeechSynthesisUtterance(text);
    speech.lang = 'pl-PL';
    const voice = polish();
    if (voice) speech.voice = voice;
    return speech;
  }

  // Przeglądarki pozwalają mówić dopiero po dotknięciu ekranu
  function unlock() {
    if (unlocked || !supported()) return;
    unlocked = true;
    const silent = utterance(' ');
    silent.volume = 0;
    synth.speak(silent);
  }
  document.addEventListener('click', unlock);
  // Lista głosów wczytuje się z opóźnieniem
  if (supported()) synth.getVoices();

  root.Speech = {
    // Nowy komunikat zastępuje poprzedni, bo ten jest już nieaktualny
    say(text) {
      if (!supported()) return;
      if (synth.speaking || synth.pending) synth.cancel();
      current = utterance(text);
      current.onerror = (event) => {
        if (event.error === 'not-allowed') {
          unlocked = false;
          UI.toast('Dotknij ekranu, aby włączyć głos');
        }
      };
      synth.resume();
      synth.speak(current);
    },
    stop() {
      if (supported()) synth.cancel();
    },
    // Komunikat dla Konfiguracji; pusty, gdy wszystko w porządku
    problem() {
      if (!supported()) return 'Ta przeglądarka nie obsługuje mowy';
      return synth.getVoices().length && !polish()
        ? 'Brak polskiego głosu w telefonie — dodaj go w ustawieniach mowy' : '';
    },
  };
})(this);
