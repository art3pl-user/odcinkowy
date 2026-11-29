// Bieżące ograniczenie prędkości: pobieranie obszarów, pamięć w telefonie i ostrzeganie.
(function (root) {
  'use strict';

  // Publiczny serwer Overpass: korzystamy oszczędnie (jedno zapytanie naraz, przerwy,
  // limit dzienny, pamięć na 30 dni)
  const SERVER = 'https://overpass-api.de/api/interpreter';
  const TIMEOUT_MS = 60000;
  const GAP_MS = 10000;                    // przerwa między zapytaniami
  const RETRY_MS = 30000;                  // po błędzie; potem dwa razy dłużej
  const MAX_RETRY_MS = 10 * 60000;
  const DAILY_REQUESTS = 100;
  const FRESH_MS = 30 * 24 * 3600000;
  const MAX_CELLS = 300;                   // tyle obszarów trzymamy w telefonie
  const MEMORY_CELLS = 6;
  const MOVING_KMH = 5;                    // wolniej kierunek jazdy jest niepewny
  const HOLD_MS = 6000;                    // tak długo trzymamy limit po zgubieniu drogi
  const REARM_KMH = 3;                     // ponowny sygnał po zwolnieniu tyle poniżej progu
  const SOUND_GAP_MS = 15000;
  const DB_NAME = 'odcinkowy-limits';
  const USAGE_KEY = 'odcinkowy.limitRequests';

  const memory = new Map();      // klucz obszaru → { ways, fetchedAt }
  let busy = false;
  let nextAt = 0;
  let failures = 0;
  let limit = null;
  let roadId = null;
  let matchedAt = 0;
  let over = false;
  let armed = true;
  let soundAt = 0;
  let soundLimit = 0;            // limit, przy którym zabrzmiał ostatni sygnał
  let state = '';                // opis dla Konfiguracji
  let dbPromise = null;

  const enabled = () => Boolean(Storage_.settings().limits);

  // ---------- Pamięć w telefonie ----------

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result
          .createObjectStore('cells', { keyPath: 'key' })
          .createIndex('fetchedAt', 'fetchedAt');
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
      const tx = db.transaction('cells', mode);
      const request = action(tx.objectStore('cells'));
      tx.oncomplete = () => resolve(request && request.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }

  // Zapisuje obszar i usuwa najstarsze ponad limit
  const store = (cell) => run('readwrite', (cells) => {
    cells.put(cell);
    const count = cells.count();
    count.onsuccess = () => {
      let extra = count.result - MAX_CELLS;
      if (extra <= 0) return;
      cells.index('fetchedAt').openCursor().onsuccess = (event) => {
        const cursor = event.target.result;
        if (!cursor || extra-- <= 0) return;
        cursor.delete();
        cursor.continue();
      };
    };
  });

  function remember(key, cell) {
    memory.delete(key);
    memory.set(key, cell);
    while (memory.size > MEMORY_CELLS) memory.delete(memory.keys().next().value);
  }

  // ---------- Pobieranie ----------

  // Zwraca false, gdy dzienny limit zapytań jest wyczerpany
  function countRequest() {
    const day = new Date().toDateString();
    const usage = Storage_.read(USAGE_KEY, {});
    const count = usage.day === day ? usage.count : 0;
    if (count >= DAILY_REQUESTS) return false;
    Storage_.write(USAGE_KEY, { day, count: count + 1 });
    return true;
  }

  async function download(key) {
    const response = await fetch(SERVER, {
      method: 'POST',
      body: new URLSearchParams({ data: Limits.query(key) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error('Serwer: ' + response.status);
    const data = await response.json();
    // Przy przekroczeniu czasu serwer odpowiada 200 z uwagą i niepełnymi danymi
    if (!Array.isArray(data.elements) || /error/i.test(data.remark || '')) throw new Error('Niepełne dane');
    return { key, fetchedAt: Date.now(), ways: data.elements.map(Limits.compact).filter(Boolean) };
  }

  // Zapamiętane obszary odczytujemy także w czasie trwającego pobierania
  async function recall(keys) {
    for (const key of keys) {
      if (memory.has(key)) continue;
      const cell = await run('readonly', (cells) => cells.get(key)).catch(() => null);
      if (cell) remember(key, cell);
    }
  }

  // Dostarcza jeden brakujący lub nieświeży obszar na raz
  async function load(keys) {
    await recall(keys);
    if (busy) return;
    busy = true;
    try {
      for (const key of keys) {
        const cell = memory.get(key);
        if (cell && Date.now() - cell.fetchedAt < FRESH_MS) continue;
        // Nieświeże dane nadal służą, gdy nie da się pobrać nowych
        if (Date.now() < nextAt) continue;
        if (!navigator.onLine) {
          state = 'Brak internetu — korzystam z zapamiętanych obszarów';
          continue;
        }
        if (!countRequest()) {
          state = 'Wyczerpany dzienny limit pobrań — korzystam z zapamiętanych obszarów';
          continue;
        }
        state = 'Pobieram ograniczenia dla okolicy…';
        try {
          const fresh = await download(key);
          remember(key, fresh);
          failures = 0;
          nextAt = Date.now() + GAP_MS;
          state = 'Ograniczenia dla okolicy są pobrane';
          await store(fresh).catch(console.warn);
        } catch (err) {
          console.warn(err);
          nextAt = Date.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** failures++);
          state = 'Nie udało się pobrać ograniczeń — spróbuję ponownie';
        }
        break;
      }
    } finally {
      busy = false;
    }
  }

  // ---------- Bieżący limit ----------

  function reset() {
    limit = roadId = null;
    over = false;
    armed = true;
  }

  root.SpeedLimit = {
    // fix: dobry odczyt GPS; course: kierunek jazdy; speed: prędkość z GPS w km/h
    update(fix, course, speed) {
      if (!enabled()) return;
      const keys = Limits.wanted(fix, course);
      load(keys);
      // Na postoju i bardzo wolno zostaje ostatni znany limit
      if (speed === null || speed < MOVING_KMH) {
        if (roadId !== null) matchedAt = Date.now();
        return;
      }
      const cell = memory.get(keys[0]);
      const found = cell && Limits.match(cell.ways, fix, course, roadId);
      if (found) {
        ({ id: roadId, limit } = found);
        matchedAt = Date.now();
      } else if (Date.now() - matchedAt > HOLD_MS) {
        limit = roadId = null;
      }
    },
    // Porównuje pokazywaną prędkość z limitem i w razie przekroczenia daje sygnał
    check(speed) {
      const tolerance = Storage_.settings().limitTolerance;
      const now = Date.now();
      over = enabled() && tolerance >= 0 && limit !== null && speed !== null &&
        Math.round(speed) > limit + tolerance;
      // Niższy limit to nowe przekroczenie, nawet bez zwalniania
      if (over && (armed || limit < soundLimit) && now - soundAt >= SOUND_GAP_MS) {
        armed = false;
        soundAt = now;
        soundLimit = limit;
        Alerts.speeding();
      } else if (!over && (speed === null || limit === null || speed <= limit + tolerance - REARM_KMH)) {
        armed = true;
      }
    },
    // Po utracie GPS albo wyłączeniu nie pokazujemy starego limitu
    clear: reset,
    current: () => ({ enabled: enabled(), limit: enabled() ? limit : null, over }),
    describe: () => (enabled() ? state || 'Czekam na pozycję z GPS' : ''),
    setEnabled(value) {
      Storage_.setSetting('limits', value);
      reset();
      state = '';
      nextAt = 0;
    },
  };
})(this);
