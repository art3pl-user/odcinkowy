// Zapis w pamięci telefonu: trasy w IndexedDB, ustawienia w localStorage.
(function (root) {
  'use strict';

  const DB_NAME = 'odcinkowy';
  const STORE = 'trips';
  const CORRECTION_KEY = 'odcinkowy.correction';
  const SETTINGS_KEY = 'odcinkowy.settings';
  // Motyw zapisuje się przy każdym uruchomieniu, więc jego brak oznacza nową instalację.
  // Sprawdzamy to teraz, zanim cokolwiek zapisze aplikacja.
  let existingInstall = false;
  try {
    existingInstall = ['odcinkowy.theme', SETTINGS_KEY].some((key) => localStorage.getItem(key) !== null);
  } catch (e) { /* pamięć niedostępna */ }
  const DEFAULTS = {
    auto: false, sound: true, approachM: 800,
    saving: false, resolution: 540, fps: 15, overlay: true, stopMinutes: 3, sleepIdle: false, edge: 6, mapRotate: true, mapAutoZoom: true, autoHide: true, voice: true, reroute: true, limits: false, limitTolerance: 10, recording: false, clipMinutes: 5, loopClips: 5, impactG: 2.5, hiddenMaps: [], theme: 'auto',
  };

  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
        request.onsuccess = () => {
          const db = request.result;
          // Przeglądarka potrafi zerwać połączenie — przy następnej operacji łączymy od nowa
          db.onclose = () => { dbPromise = null; };
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        };
        request.onerror = () => reject(request.error);
      }).catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  }

  async function run(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }

  const api = {
    saveTrip: (trip) => run('readwrite', (store) => store.put(trip)),
    getTrip: (id) => run('readonly', (store) => store.get(id)),
    allTrips: () => run('readonly', (store) => store.getAll()),
    deleteTrip: (id) => run('readwrite', (store) => store.delete(id)),

    // Jazdy przerwane zamknięciem aplikacji trafiają do historii
    async recoverTrips() {
      for (const trip of await api.allTrips()) {
        if (trip.finished) continue;
        if (trip.points.length < 2 || trip.distanceM < 100) await api.deleteTrip(trip.id);
        // Zamknięcie aplikacji kończy jazdę
        else await api.saveTrip({ ...trip, finished: true });
      }
    },

    loadCorrection() {
      try {
        return Route.clampCorrection(localStorage.getItem(CORRECTION_KEY) || 0);
      } catch (e) {
        return 0;
      }
    },

    saveCorrection(value) {
      try {
        localStorage.setItem(CORRECTION_KEY, String(value));
      } catch (e) {
        // brak dostępu do pamięci — ustawienie działa do zamknięcia aplikacji
      }
    },
  };

  // Dane w formacie JSON; gdy pamięć jest niedostępna, zwracamy wartość domyślną
  api.read = (key, fallback) => {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value !== null && typeof value === 'object' ? value : fallback;
    } catch (e) {
      return fallback;
    }
  };

  api.write = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn(e);
    }
  };

  const LOOP_OPTIONS = [1, 5, 10, 15, 25];

  let settings = null;
  api.existingInstall = () => existingInstall;

  api.settings = () => {
    if (!settings) {
      settings = { ...DEFAULTS, ...api.read(SETTINGS_KEY, {}) };
      // Wartość z poprzedniej wersji zaokrąglamy w górę, żeby nie skasować nagrań
      if (!LOOP_OPTIONS.includes(settings.loopClips)) {
        settings.loopClips = LOOP_OPTIONS.find((n) => n >= settings.loopClips) || DEFAULTS.loopClips;
      }
    }
    return settings;
  };
  api.setSetting = (name, value) => {
    api.settings()[name] = value;
    api.write(SETTINGS_KEY, settings);
  };

  root.Storage_ = api;
})(this);
