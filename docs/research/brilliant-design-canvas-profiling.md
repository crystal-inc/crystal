# Brilliant.design: architektura canvasu, profiling i wnioski dla Crystal

Status: research note, nie plan implementacyjny. Data badania: 2026-08-25.

## Zakres i wiarygodność

Badanie opiera się wyłącznie na materiałach publikowanych przez Brilliant:
oficjalnym blogu, dokumentacji oraz oficjalnym repozytorium organizacji
`brilliant-hq`. Najważniejsze techniczne źródła to wpisy o
[profilerze](https://brilliant.design/blog/jank-hunting),
[kontrakcie renderowania](https://brilliant.design/blog/rendering-contract),
[matematyce renderera](https://brilliant.design/blog/renderer-math),
[migracji do Rust/wgpu](https://brilliant.design/blog/rust-engine) oraz
[indeksie przestrzennym i modelu zaznaczenia](https://brilliant.design/blog/per-parent-selection).

To są opisy architektury i wyników napisane przez zespół Brilliant, a nie
niezależny audyt ich implementacji. Publiczne repozytorium Blueprint stwierdza
wprost, że aplikacja i renderer Brilliant są własnościowe
([źródło](https://github.com/brilliant-hq/blueprint#license-and-scope)). Dlatego
można zweryfikować deklarowane kontrakty, metody pomiaru i opublikowane liczby,
ale nie szczegóły algorytmów ani poprawność ich kodu.

## Konkluzja wykonawcza

Materiały Brilliant mocno potwierdzają kierunek planu Crystal: retained native
renderer zasilany zmianami, lokalne worksety zamiast pełnych przebiegów
dokumentu, indeks przestrzenny na gorącej ścieżce, bezpośrednie próbkowanie
najnowszego inputu przez render thread oraz profile prawdziwych sesji odtwarzane
przez rzeczywisty silnik.

Najważniejsza korekta dotyczy bramek wydajności. Brilliant nie stosuje w
niestabilnym CI absolutnego limitu milisekund. Odtwarza realne capture'y i
bramkuje stosunek badanego kosztu do workloadu referencyjnego mierzonego w tym
samym uruchomieniu. Absolutne p95/p99 pozostają właściwe dla referencyjnego Maca
i raportu produktowego, ale nie powinny być jedyną bramką na współdzielonym
runnerze ([profiler](https://brilliant.design/blog/jank-hunting),
[renderer math](https://brilliant.design/blog/renderer-math)).

Druga korekta: planowany `TextLayoutWorksetCache` nie powinien z góry zakładać,
że cache jest rozwiązaniem. Brilliant pokazuje przypadek, w którym zoom-keyed
cache był wolniejszy i mniej poprawny od obliczenia live. Dla Crystal
obowiązującym artefaktem powinno być A/B obecnej ścieżki, worksetu/hot-skip i
cache'u na tych samych realnych capture'ach. Cel — brak skanu całego dokumentu
przy edycji jednego tekstu — jest dobrze wsparty; konkretna technika cache nie
jest ([Rust engine](https://brilliant.design/blog/rust-engine)).

## Ustalenia

### 1. Podział odpowiedzialności i retained scene

Brilliant przeniósł rysowanie canvasu z Flutter `CustomPainter` do jednego
natywnego renderera Rust/wgpu. Dart nadal odpowiada za model, transformacje,
hit-testing, snapping, tokeny i undo; Rust jest celowo ograniczonym rendererem
prymitywów. Renderer otrzymuje zmiany, nie pełny snapshot sceny. Niezmienione
elementy nie powinny tworzyć kosztu opisu klatki
([Rust engine](https://brilliant.design/blog/rust-engine)).

To jest bliskie granicy TS/Rust w Crystal i wzmacnia dwie zasady:

- `frame_commit` powinien opisywać delta/workset, nie ponownie materializować
  scenę;
- każda praca O(rozmiar dokumentu) wykonywana na klatkę jest defektem
  architektury, nawet jeżeli mały dokument jeszcze ją ukrywa.

Brilliant usunął stary fallback renderera i używa tego samego silnika dla
ekranu i eksportu. Nie jest to jednak dowód, że Crystal powinien teraz zmieniać
swój podział produktów lub usuwać tiling. Wniosek przenośny to jeden jawny
kontrakt pikseli i oracle spójności, nie kopiowanie topologii procesu.

### 2. Profil realnej sesji ma zwracać werdykt, nie tylko timeline

Profiler Brilliant rejestruje prawdziwą sesję od start do stop. Każda klatka ma
kontekst gestu, zoomu, zaznaczenia i ciężaru sceny. Analyzer:

- wskazuje, gdzie trafił czas;
- grupuje spóźnienia w epizody zamiast raportować luźne klatki;
- nazywa najdroższe elementy/content;
- opisuje co zwolniło, kiedy, jaki koszt dominował i jaki content za niego
  odpowiadał.

Instrument ma również stan zaufania. Niewiarygodne pomiary GPU są wykluczane z
werdyktu i jawnie raportowane; raport zapisuje warunki capture'u. Brilliant
podaje, że debug build potrafił zawyżać ich pomiary mniej więcej o rząd
wielkości, co wcześniej doprowadziło do błędnej interpretacji trzech sesji
([profiler](https://brilliant.design/blog/jank-hunting)).

To bezpośrednio wspiera docelowy `CausalAnalyzer` Crystal, poziomy
`high-confidence` / `suspected` / `unverifiable`, capability inventory oraz
grupowanie incydentów opisane w
[projekcie profilera](../superpowers/specs/2026-08-23-causal-canvas-profiler-design.md).
Obecny foundation nie ma jednak jeszcze semantycznego kontekstu potrzebnego do
werdyktu tego poziomu.

Brilliant nie publikuje schematu swojego trace'a, formatu storage, zegarów ani
strategii korelacji procesów. Nie można więc traktować ich wpisu jako walidacji
konkretnego NDJSON v2 Crystal.

### 3. Input-to-photon: świeży input próbkowany na początku klatki

Kontrakt Brilliant wymaga input-to-photon w jednej klatce od podłogi
kompozytora. Ich pierwotna ścieżka drag miała około dwóch klatek głębokości.
Przebudowali ją tak, aby input zapisywał się do live slots próbkowanych
bezpośrednio przez render thread na początku klatki; zmierzona głębokość spadła
poniżej jednej dziesiątej klatki. Ten sam live transform zasila content i
selection/snap chrome
([rendering contract](https://brilliant.design/blog/rendering-contract)).

Brilliant dodatkowo zabrania kupowania czasu przez debounce, pacing lub
wyłączanie żywego feedbacku. Drogą naprawy ma być obniżenie kosztu ścieżki, a
nie rzadsza odpowiedź UI. Immediacy jest chronione automatycznym latency probe
([rendering contract](https://brilliant.design/blog/rendering-contract)).

Dla Crystal oznacza to:

- planowany prawdziwy input-to-present sampler powinien mierzyć głębokość
  względem compositor floor, a nie tylko czas między luźno skorelowanymi
  rekordami;
- batch presence ma publikować raz na pointermove, ale nie może redukować
  częstości wizualnego feedbacku;
- content, kamera i chrome muszą dzielić tę samą tożsamość klatki/transformu.

Nie znamy szczegółów synchronizacji Brilliant ani sposobu obchodzenia konfliktu
live slots z modelem/undo. Implementacja Crystal musi zachować własną semantykę.

### 4. Duże zaznaczenia, drag i hit-testing

Brilliant utrzymuje indeks przestrzenny world bounds spójny z modelem także w
trakcie gestu. Bulk operations, wprost również tysiące elementów podczas dużego
multi-drag, aktualizują indeks bez osobnego pełnego kosztu na każdy element.
Hit-test ma dwa etapy:

1. broad phase zwraca mały zbiór kandydatów z indeksu;
2. narrow phase transformuje punkt do parent-local space i testuje dokładną
   geometrię tylko tych kandydatów.

Sortowanie, visibility i lock filtering dotyczą zbioru kandydatów, nie całej
sceny. Marquee używa tego samego mechanizmu, a szybka ścieżka jest porównywana z
zamrożonym wolnym oracle
([selection and spatial index](https://brilliant.design/blog/per-parent-selection)).

To jest silne wsparcie dla etapu `CRY-130`/live-gesture indexing w Crystal oraz
dla strukturalnej bramki liczby kandydatów i `resolveSceneTarget`. Wpis nie
potwierdza jednak konkretnej techniki mapowania override'owanych korzeni
proponowanej dla Crystal.

Brilliant grupuje selection per parent i wykonuje operacje w parent-local
space. Optymalizacja drag w Crystal musi zachować tę semantykę. Atomic batch
presence jest zgodny z ich zasadą „changes, not snapshots” oraz atomowym
aktualizowaniem grafu, ale Brilliant nie opisuje swojego presence ani batch API.
Nie można z ich materiałów wnioskować, że używają tego samego rozwiązania
([selection](https://brilliant.design/blog/per-parent-selection),
[Blueprint](https://brilliant.design/blog/blueprint)).

Ważne doprecyzowanie: deklaracja, że drag w dokumencie 13 000 elementów kosztuje
podobnie jak w dokumencie dziesięcioelementowym, nie mówi, że zaznaczonych było
13 000 elementów. Jedynym jawnym przykładem dużego zaznaczenia jest opis
tysiące-elementowych bulk operations. Nie wolno używać tych danych jako
bezpośredniego benchmarku drag-1000 Crystal.

### 5. Geometria i layout: koszt ma zależeć od lokalności zmiany

Brilliant formułuje twardą zasadę: koszt klatki ma być funkcją viewportu i
lokalnej zmiany, nie całkowitej liczby elementów dokumentu. W ich shaderowym
przykładzie zmiana algorytmu z globalnej liczby segmentów na lokalne sąsiedztwo
piksela obniżyła patologiczny przypadek do około 0,2–0,3 ms na klatkę
([renderer math](https://brilliant.design/blog/renderer-math)).

Publiczne materiały Blueprint mówią też, że po atomowej aktualizacji linter
kompozycji działa tylko na elementach utworzonych lub zmodyfikowanych
([Blueprint](https://brilliant.design/blog/blueprint)). Nie jest to ten sam
system co geometry projection, ale potwierdza świadome utrzymywanie ograniczonego
affected set.

To wspiera `GeometryWorkset` Crystal: affected IDs, jedna przygotowana kolejność
top-down/bottom-up oraz stage-specific worksets. Dodatkowo, na wzór Brilliant,
wersja przyrostowa powinna być stale porównywana z pełnym wykonaniem jako oracle.

Nie udało się potwierdzić algorytmu auto-layout Brilliant, sposobu propagacji
dirty state, cache'owania głębokości ani tego, czy ich layout ma etapowy model
zbliżony do Crystal. Te szczegóły pozostają decyzjami lokalnymi.

### 6. Tekst

Jedyna publiczna deklaracja dotycząca wydajności tekstu mówi, że wpisanie znaku
nie powoduje przejścia po dokumencie, ponieważ engine otrzymuje tylko zmianę
([Rust engine](https://brilliant.design/blog/rust-engine)). To popiera target
Crystal: warm text nie może co klatkę skanować wszystkich widocznych węzłów.

Nie ma publicznych danych o:

- cache'u shaping/layoutu;
- invalidacji fontów i fallbacków;
- atlasach glyphów;
- worksecie widocznego tekstu;
- wynikach benchmarku text-heavy.

Dlatego Brilliant nie potwierdza proponowanego klucza generacji
`TextLayoutWorksetCache`. Przed implementacją należy utrzymać trzy ramiona A/B:
obecna ścieżka, workset z O(1) hot skip oraz ewentualny cache.

### 7. CPU, GPU i budżet klatki

Brilliant rozpoczyna model kosztu od 16,7 ms przy 60 Hz oraz 2–15 mln device
pixels, co daje około 1–8 ns na piksel na całą klatkę. Rozróżnia dwa niezależne
rodzaje kosztu GPU:

- bandwidth, zależny od bajtów i pokrycia pikseli;
- driver overhead, stały koszt operacji niezależny od liczby pikseli.

Opisany przypadek miał poprawnie wyglądający czas pracy GPU, ale 170 ms czasu
klatki po stronie drivera. Restrukturyzacja liczby/kształtu operacji obniżyła ten
narzut do około 0,5 ms bez zmiany shader math
([renderer math](https://brilliant.design/blog/renderer-math)).

To oznacza, że etap GPU Crystal powinien oddzielać co najmniej:

- encode/driver/submit CPU;
- queue wait;
- pass-level GPU execution;
- async timestamp readback i jego stan zaufania;
- bandwidth proxy: piksele, bajty, coverage i backdrop reads.

Sam podział `tile raster / chrome / compose / submit-completion` jest dobrym
początkiem, ale bez driver/command-count oraz wiarygodności timestampów może
ominąć dokładnie klasę problemu opisaną przez Brilliant.

Opublikowane liczby Brilliant — między innymi 2,72 ms p95 na jednej sesji oraz
0,10 ms mediany efektu glass w dokumencie 4 919 elementów — są wynikami ich
sprzętu i workloadów. Nie są targetami dla Crystal
([profiler](https://brilliant.design/blog/jank-hunting),
[renderer math](https://brilliant.design/blog/renderer-math)).

### 8. Cache, tiles i poprawność pikseli

Brilliant zbudował dwa warianty zoom-keyed cache dla liquid glass, a następnie
usunął oba. W A/B na realnym dokumencie 4 919 elementów i zakresie zoom
0,02–53 live evaluation miało `gpu_content` p50 0,10 ms, p95 0,63 ms i max
1,45 ms; cache odpowiednio 0,58 ms, 1,90 ms i 2,19 ms. Cache powodował re-bake
w trakcie gestu albo rozciągał stary wynik, pogarszając jednocześnie płynność i
ostrość ([Rust engine](https://brilliant.design/blog/rust-engine)).

Nie wynika z tego ogólna zasada „bez cache”. Wynika obowiązek mierzenia cache'u
przeciw live path na rzeczywistym materiale i utrzymania kontraktu
poprawności. Brilliant ciągle testuje wynik incremental pipeline byte-for-byte
przeciw renderowi od zera. Zoom sweeps porównują również gesture frame z
settled frame; stale content nie może być przedstawiony nawet przez jedną
klatkę ([rendering contract](https://brilliant.design/blog/rendering-contract)).

To jest bardzo istotne dla `staleContentTiles` Crystal:

- należy dodać byte/pixel oracle incremental vs from-scratch;
- test nie może przejść bez potwierdzenia, że obie strony faktycznie coś
  narysowały;
- tile fingerprint pozostaje sygnałem diagnostycznym, nie końcowym dowodem;
- profiled i unprofiled render tej samej sceny muszą dać identyczny wynik.

Brilliant pisze, że usunął legacy Flutter widget/tile pipeline. Nie opisuje,
czy nowy Rust renderer używa wewnętrznego tilingu, atlasów, damage regions lub
innego cache'u. Nie można na tej podstawie oceniać architektury tiles Crystal.

### 9. Benchmarki i bramki regresji

Najbardziej użyteczne elementy metody Brilliant:

1. Rejestrować prawdziwe sesje i odtwarzać przez rzeczywisty engine dokładnie te
   same bajty, które wygenerowała aplikacja — bez mock protocol i sceny
   zastępczej.
2. W niestabilnym CI bramkować stosunek do workloadu referencyjnego mierzonego
   w tym samym runie. Brilliant zmierzył 5–5,5× zmianę absolutnego czasu między
   stanem termicznym cold/hot, przy stabilnym ratio.
3. Nie pozwalać, aby bardzo mały, niewidoczny koszt oblał build tylko przez
   procentową wariancję; odrzucać pomiary oznaczone jako niewiarygodne.
4. Używać realnych capture'ów i synthetic stress razem: benchmark dużego
   canvasu ma 13 000 elementów, ale decyzje cache/GPU walidowano również na
   produkcyjnym dokumencie 4 919 elementów.
5. Prowadzić niezależne ablations. W opublikowanej sesji wyłączenie liquid glass
   zmniejszyło driver-side cost o 49%, co potwierdziło przypisanie bottlenecku.
6. Sprawdzać, że profiler nie zmienia renderu: wynik profiled i unprofiled jest
   identyczny.
7. Bronić się przed vacuous pass: dwa puste rendery nie są poprawnym oracle.

Źródła: [jank profiler](https://brilliant.design/blog/jank-hunting),
[renderer math](https://brilliant.design/blog/renderer-math),
[rendering contract](https://brilliant.design/blog/rendering-contract),
[spatial benchmark](https://brilliant.design/blog/per-parent-selection).

## Porównanie z zatwierdzonym kierunkiem Crystal

| Obszar planu Crystal       | Co potwierdza Brilliant                                                               | Wymagana korekta lub ostrożność                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Atomic batch presence      | Delta wire, atomowe aktualizacje grafu i brak pełnego kosztu dokumentu na gest        | To potwierdza invariant, nie konkretny batch API. Zachować per-parent semantics i nie debounce'ować UI.              |
| `GeometryWorkset`          | Koszt lokalny zamiast globalny; incremental sprawdzany przeciw pełnemu oracle         | Dodać stały differential oracle. Nie znamy ich algorytmu layoutu.                                                    |
| `TextLayoutWorksetCache`   | Typing nie uruchamia document walk                                                    | Zmienić z „cache z góry” na A/B hot-skip/workset/cache. Brak publicznych szczegółów tekstu.                          |
| Live gesture spatial index | Bezpośrednio potwierdzony spójny indeks mid-gesture, broad/narrow phase i bulk update | Testować liczbę kandydatów, transformację parent-local i zgodność z wolnym oracle.                                   |
| GPU profiling              | Rozdzielenie bandwidth od driver overhead; GPU timing może być niewiarygodny          | Dodać driver/encode/command count, coverage/bytes oraz trust state timestampów.                                      |
| Input latency sampler      | Live slots, sampling na początku render frame i automatyczny latency probe            | Mierzyć względem compositor floor; nie uznawać luźnej korelacji czasowej za input-to-photon.                         |
| Canvas benchmark scenes    | Synthetic 13k plus real user captures i ablation                                      | Dodać exact-byte replay. Absolutne targety tylko na referencyjnym sprzęcie.                                          |
| Stale tiles/correctness    | Incremental vs from-scratch byte oracle, zoom parity, non-vacuous assertions          | Fingerprint bez pixel probe nie wystarcza; dodać rzeczywisty oracle.                                                 |
| Causal profiler            | Session context, episode grouping, culprit content, capture qualifications            | Foundation Crystal jest jeszcze poniżej tego poziomu; uzupełnić envelope i confidence przed automatycznym werdyktem. |

## Rekomendowane zmiany w planie Crystal

### Etap 0: profiler i performance gates

Zachować minimalne utwardzenie już zaplanowane, a dodatkowo:

- zapisać build mode, hardware/GPU, viewport, DPR, refresh, wersje binariów i
  capture qualification w każdym raporcie;
- nadać pomiarom GPU/latency jawny trust state; niewiarygodne dane oznaczać
  `unverifiable`, nie używać ich do zielonego/czerwonego werdyktu;
- klastrować klatki w epizody według gestu i wspólnej przyczyny;
- zapisywać ciężar sceny, rozmiar zaznaczenia, zoom oraz nazwane najdroższe
  content IDs;
- dodać exact-byte replay realnego `frame_commit` przez ten sam publiczny seam,
  którego używa aplikacja;
- dodać profiled-vs-unprofiled pixel parity i non-vacuous assertion;
- w zwykłym CI użyć structural gates i ratio do referencyjnego workloadu;
- absolutne p95/p99 utrzymać jako SLO na nazwanym referencyjnym Macu oraz w
  raportach field session;
- do przypisania bottlenecku dołączyć automatyczną lub kontrolowaną ablation
  matrix, na przykład presence off, geometry stage off, text pass off, chrome
  off, konkretny GPU pass off.

### Etap 1: drag

Zachować atomowy batch i jeden publish/wake na pointermove. Do bramki dodać:

- brak debouncingu wejścia;
- selection/chrome/content pod tym samym live transformem i frame identity;
- testy per-parent selection;
- porównanie wyniku z obecną wolną semantyką;
- licznik kandydatów i `resolveSceneTarget`, nie tylko czas ścienny.

### Etap 2: geometria

Zachować `GeometryWorkset`, ale traktować pełną projekcję jako oracle. Property
tests powinny porównywać patch set, final geometry i ordering dla losowych drzew,
invalidacji oraz kombinacji auto-layout/constraints/text intrinsic.

### Etap 3: tekst

Przemianować decyzję z „zbudować cache” na „usunąć document/visible-set walk z
warm frame”. Najpierw wdrożyć najpłytszy workset/hot skip. Cache zostawić tylko,
jeżeli A/B na `text-5k` i realnym capture pokaże poprawę cold, warm i zoom bez
regresji pamięci oraz poprawności font invalidation.

### Etap 4: live gesture index

Plan jest zgodny z opublikowaną architekturą Brilliant. Dodać wolny oracle oraz
testy spójności indeksu po każdym kroku multi-drag, resize i reparent; nie tylko
po zakończeniu gestu.

### Etap 5: GPU

Przed optymalizacją zebrać pass timings wraz z driver/encode/submit overhead,
liczbą operacji, pikselami/bajtami i stanem zaufania query. Bez tego niski czas
samego GPU może ukryć przeciążenie drivera.

## Czego nie udało się potwierdzić

- Nie ma publicznego kodu renderera ani profilera Brilliant; ich dokładnych
  algorytmów, kosztów i edge cases nie można zrewidować.
- Nie ma opublikowanego schema trace, sposobu synchronizacji zegarów, formatu
  storage, retention policy ani odporności na utratę rekordów.
- Nie ma potwierdzenia produkcyjnej/remote telemetry. Publiczny opis dotyczy
  lokalnego nagrywania sesji i CI replay, nie wysyłania danych użytkownika.
- Nie ma publicznego szczegółowego pipeline tekstu, layout cache, glyph atlas ani
  benchmarku `text-5k`.
- Nie ma opisu auto-layout solvera ani dirty-propagation wystarczającego do
  porównania z pięcioma etapami geometry projection Crystal.
- Nie wiadomo, czy nowy Rust renderer wewnętrznie używa tiles, damage tracking,
  atlasów lub innych cache'y. Usunięcie starego Flutter tile pipeline tego nie
  rozstrzyga.
- Nie ma jawnego benchmarku zaznaczenia dokładnie 1000 elementów z czasami
  route/input-to-photon. Jest tylko deklaracja bulk update dla tysięcy elementów
  i niezależny benchmark dokumentu 13 000 elementów.
- Nie opublikowano API GPU timestamps/readback ani kryteriów odrzucania
  niewiarygodnych próbek.
- Nie podano dokładnego narzutu profilera; określenie „effectively nothing off”
  i „cheap on” nie zastępuje mierzalnego budżetu.

## Źródła pierwszostronne

1. [How Brilliant hunts jank: a profiler that writes the verdict](https://brilliant.design/blog/jank-hunting)
2. [Brilliant's rendering contract: seven things a frame never trades](https://brilliant.design/blog/rendering-contract)
3. [The math behind Brilliant's renderer: a budget of nanoseconds per pixel](https://brilliant.design/blog/renderer-math)
4. [One renderer: moving Brilliant's canvas to Rust and wgpu](https://brilliant.design/blog/rust-engine)
5. [How Brilliant's canvas stays fast at 13,000 elements](https://brilliant.design/blog/per-parent-selection)
6. [Brilliant's Blueprint: teaching agents to speak design](https://brilliant.design/blog/blueprint)
7. [brilliant-hq/blueprint — license and scope](https://github.com/brilliant-hq/blueprint#license-and-scope)
