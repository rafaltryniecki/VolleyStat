# VolleyStat

Statystyki siatkarskie drużyny: wpisywanie akcji w trakcie meczu na telefonie, a po meczu wspólny podgląd dla całej drużyny.
Aplikacja webowa (PWA) hostowana na GitHub Pages, dane w Supabase. Całość mieści się w darmowych planach.

## Co umie

- **Wpisywanie meczu** (zakładka „Wpisuj”, po zalogowaniu): sześciu zawodników z boiska jako duże przyciski, potem akcja i ocena.
  Zagrywka, przyjęcie, wystawa i obrona oceniane są 0–3, atak i blok mają wyniki słowne (punkt / obroniony / zablokowany / błąd).
- **Akcje dopasowane do zawodnika:** przycisk **Blok** pojawia się tylko u zawodników w pierwszej linii (pozycje 2, 3, 4), a **Wystawa** tylko u tych, którzy w tym meczu grają jako rozgrywający (także w drugiej linii). Decyduje rola zagrana w meczu, więc osoba z rolą dodatkową „rozgrywający” dostaje Wystawę dopiero po przełączeniu jej przyciskiem **Rola**.
- **Wymiana nie musi kończyć się punktem.** Obroniony atak, dotknięcie bloku, dobre przyjęcie itd. nie zamykają wymiany.
  Wymianę zamykają akcje jednoznaczne (as, błąd, punktowy atak, blok) albo przyciski „Punkt nasz” / „Punkt rywala”.
- **Automatyczna rotacja** po odzyskaniu zagrywki, zmiany zawodników, koniec seta (25 / w decydującym 15, przewaga 2).
- **Wiele ról na zawodnika:** w zakładce Drużyna każdy ma rolę główną (domyślną) i dowolnie wiele dodatkowych. W meczu wybierasz, w której roli gra:
  przy składzie startowym i przy zmianie aplikacja pyta o rolę (tylko osoby z kilkoma rolami), a w trakcie meczu przycisk **Rola** pozwala ją zmienić
  (np. gdy ktoś przechodzi z przyjęcia na atak). Rola zagrana trafia do bazy przy każdej wymianie, więc zakładka Statystyki → **Role** liczy tę samą osobę
  osobno „jako przyjmujący” i „jako atakujący”. O tym, kto jest środkowym dla automatu libero, decyduje rola zagrana w meczu, a nie rola główna.
- **Libero** jest zawsze widoczny pod boiskiem (wybierasz go przy składzie startowym; jedyne libero w drużynie jest wybrane samo).
  Wchodzi sam za środkowego, który stoi w obronie (pozycje 5 i 6), schodzi, gdy rotacja zaprowadzi go do pierwszej linii, i nie zagrywa
  (środkowy na pozycji 1 zagrywa sam). Gdy libero jest na boisku, klikasz go tak samo jak pozostałych. Automat można wyłączyć w menu „⋯”,
  a ręczne zmiany zawsze działają przez „Zmiana”. W bazie w `pos1`–`pos6` zapisują się zawodnicy faktycznie stojący na boisku, z libero.
- **Kontekst każdej akcji:** wynik przed wymianą, numer seta, pozycja na boisku, kto zagrywał. Dzięki temu statystyki da się liczyć „pod presją”.
- **Cofnij** działa także na wymianę, która już trafiła do bazy.
- **Praca bez zasięgu:** wymiany czekają w telefonie i wysyłają się same, gdy wróci internet (plakietka „✓ zapisane” / „⏳ do wysłania” w nagłówku).
- **Statystyki dla wszystkich z linkiem** (bez logowania): sezon, presja (rozluźnienie vs presja z różnicą), role, per mecz.

## Uruchomienie krok po kroku

### 1. Baza (Supabase)

W *SQL Editor* uruchom po kolei:

1. `db/schema.sql`: tabele, polityki dostępu i widoki ze statystykami,
2. `db/002_app_functions.sql`: funkcje używane przez aplikację (zapis wymiany, sprawdzanie uprawnień),
3. `db/003_grants.sql`: uprawnienia dla ról API. Nowe projekty Supabase nie nadają ich same, a bez nich API zwraca `permission denied for table ...`.
4. `db/004_multi_roles.sql`: wiele ról na zawodnika, rola zagrana w wymianie i widok `role_stats`. Nie kasuje danych, można uruchomić na bazie z zapisanymi meczami (starsze wymiany liczą się jako rola główna). **Uruchom ją przed wdrożeniem nowej wersji aplikacji**; bez niej aplikacja działa, ale nie zapisuje ról.
5. `db/005_pressure_relaxed.sql`: nowa definicja presji i rozluźnienia oraz przebudowa widoków `stat_counts` i `player_stats` (zamiast „presja tak/nie” mają teraz trzy sytuacje). Nie kasuje danych. **Uruchom ją razem z wdrożeniem nowej wersji aplikacji**: stara wersja aplikacji z nową bazą (i odwrotnie) pokaże pustą tabelę Presja do czasu, aż obie strony będą w tej samej wersji.

Potem w *Authentication → Users* utwórz konta (e-mail + hasło) dla osób, które mają wpisywać dane, i dopisz ich UID do tabeli `scouts`:

```sql
insert into scouts (user_id, note) values
  ('UID-pierwszej-osoby', 'Imię 1'),
  ('UID-drugiej-osoby',   'Imię 2');
```

### 2. Konfiguracja

W `web/config.js` wpisz adres projektu (*Project Settings → API → Project URL*). Klucz `publishable` jest już wpisany.
**Nigdy nie wpisuj tam klucza `secret` / `service_role`.**

### 3. Publikacja (GitHub Pages)

*Settings → Pages → Build and deployment → Source: GitHub Actions.* Po wpisaniu zmian do `main` workflow `Deploy to GitHub Pages`
uruchomi testy i opublikuje katalog `web/`. Adres: `https://<twoj-login>.github.io/VolleyStat/`.

Zadanie `Supabase keep-alive` pinguje bazę raz dziennie, żeby darmowy projekt nie został wstrzymany.
Uwaga: GitHub wyłącza zaplanowane zadania w repozytorium bez żadnej aktywności przez 60 dni. Wystarczy wtedy włączyć je ponownie w zakładce *Actions*.

### 4. Instalacja na telefonie

Otwórz link w przeglądarce i wybierz *Dodaj do ekranu głównego* (iPhone: Safari → Udostępnij → Do ekranu początkowego).

## Zasady pracy w hali

- **Jeden mecz = jedna osoba wpisująca naraz.** Dwie osoby wpisujące ten sam mecz równolegle wygenerują konflikt numerów wymian
  (baza go wykryje i aplikacja pokaże błąd synchronizacji). Zmiana osoby: pierwsza kończy wpisywanie, druga wybiera *Wznów mecz*.
- Różne osoby mogą wpisywać **różne** mecze, a statystyki przeglądać mogą wszyscy w dowolnej chwili.
- Wymiana jest zapisywana przy jej zakończeniu. Nieskończona wymiana żyje tylko w telefonie (przetrwa odświeżenie strony).

## Skale ocen

| | 0 | 1 | 2 | 3 |
|---|---|---|---|---|
| Zagrywka | błąd | łatwa | trudna | as |
| Przyjęcie | błąd / as rywala | słabe | dobre | idealne |
| Wystawa | błąd | słaba | dobra | idealna |
| Obrona | nieudana | słaba | dobra | idealna |

Atak: punkt, obroniony (gramy dalej), zablokowany, błąd. Blok: punkt, dotknięcie, błąd.

## Definicja „presji” i „rozluźnienia”

Liczy się wynik w chwili przed wymianą (bez względu na set i liczbę punktów):

- **presja**: przeciwnik ma co najmniej 3 punkty więcej niż my,
- **rozluźnienie**: my mamy co najmniej 3 punkty więcej niż przeciwnik,
- **neutralnie**: pozostałe momenty (różnica do 2 punktów w obie strony). Te akcje liczą się w statystykach sezonu i meczu, ale nie wchodzą do tabeli Presja.

Definicja jest w SQL (`score_situation()` w `db/005_pressure_relaxed.sql`) i powtórzona w `web/game.js` (`situation()`, znaczniki „presja” i „rozluźnienie” na ekranie wpisywania).
Zmiana progu w SQL przelicza wszystkie dotychczasowe statystyki wstecz, bo w bazie zapisujemy surowy wynik każdej wymiany, a nie gotową etykietę. Jeśli zmienisz próg, zmień też `PRESSURE_GAP` w `web/game.js`.

## Struktura

```
db/schema.sql               tabele, RLS, widoki statystyk
db/002_app_functions.sql    save_rally(), am_scout()
db/003_grants.sql           uprawnienia ról anon / authenticated
db/004_multi_roles.sql      wiele ról na zawodnika, role zagrane w wymianach, role_stats
db/005_pressure_relaxed.sql definicja presji / rozluźnienia, widoki statystyk
web/                        aplikacja (czysty JS, bez budowania)
  game.js                   logika meczu (rotacja, libero, koniec seta), testowana w Node
  api.js                    Supabase + kolejka offline
  app.js, style.css, ...    interfejs
tests/game.test.mjs         testy logiki:  node --test tests/game.test.mjs
.github/workflows/          publikacja na Pages i keep-alive
```

## Lokalnie

```
node --test tests/game.test.mjs      # testy logiki
cd web && python3 -m http.server     # podgląd na http://localhost:8000
```
