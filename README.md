# Pomiar odcinkowy

Aplikacja PWA: https://art3pl-user.github.io/odcinkowy/

## Wydawanie nowej wersji

1. Zmień numer i listę nowości w `version.js` oraz `VERSION` w `sw.js`.
2. `node tools/release.js` (sprawdza spójność i tworzy `version.json`).
3. Commit i push.

Bez zmiany numeru telefony **nie pobiorą** zmienionych plików aplikacji.
Baza odcinków (`data/*.json`) aktualizuje się bez nowego wydania.

Test operacji na układzie ekranów: `node tools/check_layout.js`

Test odczytu ograniczeń prędkości: `node tools/check_limits.js`

Ograniczenia prędkości pochodzą na żywo z OpenStreetMap przez publiczny serwer
[Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API) (adres w `speedlimit.js`). Serwer jest
przeznaczony do oszczędnego użycia — przy większej liczbie użytkowników trzeba przejść na własne dane lub serwer.

Test nawigacji: `node tools/check_nav.js`

Nawigacja korzysta z publicznych usług: wyszukiwarki [Photon](https://photon.komoot.io/) i serwera tras
[FOSSGIS OSRM](https://routing.openstreetmap.de/about.html) (adresy w `nav.js`). Obie są przeznaczone do
umiarkowanego użycia (serwer tras: najwyżej 1 zapytanie na sekundę) i nie gwarantują działania.

Testy logiki: `node tools/check_drive.js`, `node tools/check_follow.js`, `node tools/check_sections.js` (oraz pozostałe `tools/check_*.js`)

## Wspólna baza odcinków

| Plik | Zawartość |
|---|---|
| `data/odcinki-osm.json` | dane z OpenStreetMap, tworzone skryptem (nie edytować ręcznie) |
| `data/odcinki-wlasne.json` | wpisy dodane przez użytkowników |

### Jak dodać odcinek

1. **Z aplikacji:** zakładka *Baza odcinków* → zapisz początek i koniec w czasie jazdy (pasażer) →
   *Wyślij do wspólnej bazy*. Powstanie zgłoszenie (Issue) w tym repozytorium.
2. **Bezpośrednio:** edytuj `data/odcinki-wlasne.json` na GitHubie i wyślij Pull Request.
3. **W OpenStreetMap:** dodaj relację `type=enforcement`, `enforcement=average_speed`.

Przykład wpisu (jeden kierunek jazdy):

```json
{
  "sections": [
    {
      "id": "user-unikalny-napis",
      "name": "Nazwa drogi i kierunek",
      "limit": 90,
      "start": { "lat": 52.000000, "lon": 21.000000, "heading": 0 },
      "end": { "lat": 52.030000, "lon": 21.000000, "heading": 0 }
    }
  ]
}
```

`heading` to kierunek jazdy w stopniach (0 = północ, 90 = wschód). `limit`, `heading` i `lengthM` są opcjonalne.

### Dla opiekuna bazy

- Przegląd zgłoszeń: https://art3pl-user.github.io/odcinkowy/zgloszenia/
  Hasło ustawia `node tools/set_password.js` (potem commit i push pliku `zgloszenia/auth.json`).
  To tylko zasłona strony: zgłoszenia są publiczne w repozytorium, a skrót hasła jest jawny.
- Przyjęcie zgłoszenia: wklej obiekt z Issue do tablicy `sections` w `data/odcinki-wlasne.json`.
- Sprawdzenie plików: `node tools/check_data.js`
- Aktualizacja z OpenStreetMap: `python3 tools/update_osm.py`
- Po zmianach: commit i push. Aplikacja pobierze nową bazę przy następnym uruchomieniu z internetem.

## Licencje

Dane o odcinkach z OpenStreetMap: © autorzy OpenStreetMap, [ODbL](https://opendatacommons.org/licenses/odbl/).
Mapa: [Leaflet](vendor/leaflet/LICENSE) i kafelki OpenStreetMap.
