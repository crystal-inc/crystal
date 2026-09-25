# Auto Layout na canvasie — drzewo decyzji

Stan: projekt zachowania na canvasie potwierdzony przez użytkownika po rundach Q1–Q19, 24.09.2026. Zakres obejmuje wyłącznie liniowy Auto Layout (poziomy, pionowy, Wrap); Grid jest wyłączony. Podstawą porównania są aktualne strony pomocy Figma, osadzone w nich demonstracje i bieżąca obserwacja użytkownika.

## Późniejsze decyzje dla implementacji

Poniższe ustalenia z dalszych iteracji zastępują sprzeczne z nimi punkty pierwotnego drzewa decyzji i macierzy stanów:

- Po wskazaniu konkretnego gapu pokazujemy pasy wszystkich gapów, a po wskazaniu paddingu tylko pas tej strony. Sama ramka nie ujawnia pasów. Odczyt rozpoczyna się po 40 ms przebywania kursora w obszarze, także gdy kursor się porusza; ujawnienie trwa do wyjścia z obszaru.
- Edycję odstępu można rozpocząć wyłącznie na uchwycie z powiększonym obszarem trafienia. Hover nad pasem służy do odczytu.
- Hover nad niezaznaczoną ramką obrysowuje przerywaną linią każde widoczne dziecko osobno. Zaznaczenie pojedynczego dziecka ramki Auto Layout pokazuje wyłącznie przerywany obrys **zewnętrznej krawędzi rodzica**. Grubość tej linii to 0,7 px.
- Ramka Auto Layout może otrzymać hover także wtedy, gdy ma dzieci: nad dzieckiem hover należy do dziecka, a w wolnym obszarze ramki do ramki.
- Wspólny kolor obrysów zaznaczenia, paddingu i przerywanych linii to `#0D99FF`; etykieta ramki ma `#0273D7`. Gap jest różowy.
- Panel pokazuje padding jako dwie pary: lewy/prawy oraz górny/dolny, a po przejściu na edycję poszczególnych boków jako cztery pola. Etykiety sekcji mają wspólny styl 9 px. Zaawansowane ustawienia gapu pozostają ukryte w panelu, przy zachowaniu danych z importu.
- Gap w panelu przyjmuje liczbę lub `Auto` (także wpisane ręcznie). Strzałka przy polu przełącza Fixed/Auto, a osobne pole Spacing wybiera Between, Around lub Evenly; po powrocie do Fixed zachowujemy ostatnią zapisaną liczbę.

## Kontekst sprzed implementacji

- [Research Figma i audyt Crystal](./figma-auto-layout-canvas-research.md) rozdziela potwierdzone zachowania Figmy od propozycji dla Crystal.
- [CRY-85](https://linear.app/crystal-design/issue/CRY-85/spec-current-figma-design-auto-layout-solver-ui-import-i-regresje) (Todo, Kamil Moskała) wymaga jednego kontraktu układu dla panelu, canvasu i historii. Decyzja użytkownika wyklucza Grid z produktu.
- [CRY-248](https://linear.app/crystal-design/issue/CRY-248/auto-layout-06-horizontal-wrap-i-counter-axis-tracks) i [CRY-250](https://linear.app/crystal-design/issue/CRY-250/auto-layout-08-transform-reservation-oraz-layoutpainthit-bounds) (Done, Unassigned) dostarczają semantykę Wrap i transformowane bounds. [CRY-122](https://linear.app/crystal-design/issue/CRY-122/hovering-a-selected-element-still-shows-the-hover-outline) oraz [CRY-115](https://linear.app/crystal-design/issue/CRY-115/hit-test-and-hover-on-the-real-shape-not-its-box) (Done, Unassigned) ustalają obecne reguły hover i hit test.
- Przed tą pracą canvas Crystal obliczał slot wstawienia i live reflow, ale pokazywał tylko obrys docelowej ramki. Nie miał uchwytów paddingu/gapu ani osobnej kreski slotu.
- Zwykłe trafienie w obiekt Crystal wybiera najbliższy dostępny kształt w ekranowym marginesie trafienia; przy remisie wygrywa obiekt na wierzchu. Dotychczasowe uchwyty transformacji są jednak sprawdzane we własnej kolejności, więc nowa zasada odległości między nimi i uchwytami Auto Layout wymaga jawnego rozwiązania w kodzie. [Resolver wskazywania](../packages/renderer/src/interactions/helpers/hitTestGrab.ts), [uchwyty transformacji](../packages/renderer/src/interactions/helpers/chromeHitTest.ts).

## Decyzje potwierdzone przez użytkownika

1. Nakładka ma służyć **odczytowi i edycji**.
2. Hover nad **niezaznaczoną** ramką Auto Layout z paddingiem pokazuje przerywaną **wewnętrzną granicę obszaru po odjęciu paddingu**; po kliknięciu/zaznaczeniu ta linia znika. Zaznaczenie i hover nad obszarem ujawniają kontrolki odstępów. Przy zerowym paddingu nie dublujemy zewnętrznego obrysu przerywaną linią.
3. Zakres informacji i interakcji ma odpowiadać temu, co Figma pokazuje na canvasie dla układu liniowego. Nie dodajemy stale widocznych kontrolek kierunku, Wrap, alignment, baseline ani Auto gapu bez odrębnej decyzji; ich wynik widać w geometrii. Podglądy rozmiaru i min/max wywoływane z panelu należą do zakresu wizualnego.
4. Dokładny wizualny wskaźnik miejsca dodania i zmiany kolejności należy do zakresu. Figma dokumentuje niebieski wskaźnik przy dodawaniu; identyczny wskaźnik przy każdej zmianie kolejności pozostaje propozycją Crystal.
5. Gesty i paleta mają odpowiadać bieżącemu wyglądowi Figmy zaobserwowanemu przez użytkownika: **niebieski padding, różowy gap**, niebieskie miejsce wstawienia; odcienie dopasowujemy do istniejącego chrome Crystal. Tekst pomocy Figma nazywa uchwyty paddingu różowymi, lecz jej animacja aktywnej edycji pokazuje niebieskie linie i plakietkę. Zachowujemy tę różnicę między tekstem a obserwacją zamiast nazywać paletę Crystal odstępstwem od Figmy.
6. Po hover wszystkie odstępy między dziećmi są pokazane delikatnie. Hover nad jednym wzmacnia **pasy i uchwyty wszystkich gapów**; liczba pojawia się tylko przy wskazanym odstępie.
7. Przy zero/jednym dziecku padding nadal ma kontrolkę; gap bez pary dzieci lub bez dwóch wierszy Wrap nie ma uchwytu. Wartość pozostaje edytowalna w panelu.
8. Przy zagnieżdżeniu kontrolki należą do jednej aktywnej ramki, bez równoczesnego pokazywania wszystkich przodków.
9. Przy multi-selection nie pokazujemy żadnych uchwytów Auto Layout, nawet gdy każdy zaznaczony element ma Auto Layout. Zaznaczenie zachowuje dotychczasowy wygląd.
10. Przy gapie `Auto` etykieta na canvasie pokazuje tylko `Auto`, bez liczby wynikowego odstępu i bez nazwy dystrybucji; Between/Evenly/Around pozostają w panelu.
11. Gdy gap jest zerowy lub ujemny, jego cel wskazujemy małym uchwytem przy logicznej granicy między dziećmi zamiast pasem o dodatniej szerokości; po hover można odczytać również wartość ujemną.
12. W konkurencji celów interakcji wygrywa cel najbliższy kursorowi. Uchwyt ma dodatkowy, niewidoczny margines trafienia, aby łatwo go złapać; należy rozstrzygać rywalizujące cele według odległości, a nie sztywnej globalnej kolejności typów. Jest to wymaganie dla nowej nakładki także tam, gdzie obecne uchwyty transformacji mają własną kolejność.
13. Przy małym zoomie lub kolizji kontrolek ukrywamy nachodzące na siebie etykiety, zachowując sygnał hover i możliwość edycji w panelu.
14. Zasada „jak Figma” przy blokadach i instancjach: zablokowana ramka nie daje edytowalnych kontrolek canvasowych; instancja może nadpisać padding i gap, ale nie przyjmuje wskaźników dodawania lub zmiany kolejności dzieci. To wynika z bieżącej dokumentacji Figma i wymaga sprawdzenia możliwości obecnego modelu instancji Crystal przed implementacją.
15. Liczba paddingu pojawia się tylko przy wskazanym lub przeciąganym niebieskim uchwycie. Pozostałe uchwyty pozostają bez etykiet liczbowych.
16. Padding: klik uchwytu otwiera wpisanie liczby, przeciągnięcie zmienia wartość. Gap liczbowy: edycja przez przeciągnięcie uchwytu albo przez pole w panelu; sam klik gapu nie otwiera pola inline.
17. Przy bardzo małym zoomie, gdy nie mieszczą się nawet same uchwyty, pozostaje delikatny sygnał odstępu, lecz kolidujące uchwyty znikają; edycja jest nadal dostępna w panelu.

## Potwierdzone zachowania Figma

- Zaznaczona ramka Auto Layout pod kursorem ujawnia różowe uchwyty paddingu; kliknięcie otwiera wpisanie liczby, przeciągnięcie zmienia odstęp. [Układy liniowe — padding](https://help.figma.com/hc/en-us/articles/31289464393751-Use-the-horizontal-and-vertical-flows-in-auto-layout).
- Dokumentacja wspomina przeciągane uchwyty gapu oraz Shift jako większy krok. Dla Wrap są dwa gapy: poziomy i pionowy. [Układy liniowe — gap](https://help.figma.com/hc/en-us/articles/31289464393751-Use-the-horizontal-and-vertical-flows-in-auto-layout).
- Option/Alt podczas przeciągania paddingu zmienia przeciwległe strony; Option/Alt+Shift zmienia wszystkie strony. Dwuklik krawędzi ramki daje Hug, Option/Alt+dwuklik daje Fill tam, gdzie jest legalny. [Skróty canvasowe](https://help.figma.com/hc/en-us/articles/360040451373-Guide-to-auto-layout).
- Kierunek, Wrap, wyrównanie, baseline i tryb dystrybucji Auto są sterowane w panelu; ich rezultat jest widoczny w geometrii canvasu. Panelowy hover opcji rozmiaru i ikony min/max wywołuje tymczasowy podgląd na canvasie. [Przewodnik](https://help.figma.com/hc/en-us/articles/360040451373-Guide-to-auto-layout).
- Oficjalna animacja aktywnego przeciągania paddingu pokazuje linie granic i niebieską plakietkę liczbową na canvasie oraz zmianę wartości w panelu. [Animacja Figma](https://help.figma.com/hc/article_attachments/31837633119383). Animacja edycji gapu z pola panelu pokazuje różowe pasy między dziećmi i reflow, lecz nie dowodzi dokładnego koloru ani kształtu uchwytu gapu. [Animacja Figma](https://help.figma.com/hc/article_attachments/42896719336343).
- Oficjalna animacja min/max pokazuje tymczasowe linie i plakietkę limitu przy obiekcie; nie ustala uniwersalnych wymiarów pikselowych nakładki. [Animacja Figma](https://help.figma.com/hc/article_attachments/31937331188759).
- Zablokowanej warstwy nie da się edytować na canvasie. W instancji można zmienić padding i gap, ale nie kolejność ani liczbę dzieci. [Blokady](https://help.figma.com/hc/en-us/articles/360041596573-Lock-and-unlock-layers), [Auto Layout w komponentach](https://help.figma.com/hc/en-us/articles/360040451373-Explore-auto-layout-properties).

## Robocza macierz stanów canvasu

| Stan                                         | Docelowy sygnał według odpowiedzi użytkownika                                            | Otwarte doprecyzowanie                                                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Jedna ramka Auto Layout niezaznaczona, hover | Przerywana wewnętrzna granica content box po odjęciu niezerowego paddingu, bez uchwytów. | Dokładna geometria ma pochodzić z tego samego layoutu co pozycje dzieci.                                                                       |
| Ramka zaznaczona, kursor poza jej obszarem   | Dotychczasowa ramka zaznaczenia; przerywana granica znika.                               | Brak nowego stałego badge.                                                                                                                     |
| Zaznaczona ramka, hover jej obszaru          | Niebieskie kontrolki paddingu i delikatne różowe pasy gapu.                              | Paleta potwierdzona przez użytkownika jako obecna w Figmie; tekst pomocy opisuje kolor uchwytów paddingu inaczej niż animacja aktywnego gestu. |
| Hover konkretnego gapu                       | Pasy i uchwyty wszystkich gapów stają się wyraźniejsze; liczba tylko przy wskazanym.     | Zmiana widoczności nie zmienia geometrii układu.                                                                                               |
| Hover uchwytu paddingu                       | Liczba tylko przy wskazanej stronie, reszta niebieskich uchwytów bez etykiet.            | Klik otwiera wpisanie liczby; drag edytuje.                                                                                                    |
| Hover gapu `Auto`                            | Etykieta `Auto` tylko przy wskazanym gapie; typ dystrybucji w panelu.                    | Nie sugerować edycji wyliczonej liczby.                                                                                                        |
| Gap zero/ujemny                              | Mały uchwyt na logicznej granicy zamiast pasa między dziećmi.                            | Obszar trafienia musi pozostać dostępny przy nakładaniu dzieci.                                                                                |
| Aktywne przeciąganie paddingu/gapu           | Wartość i geometria zmieniają się na żywo, zgodnie z gestami Figma.                      | Kolizje z resize, drag dziecka i limitami geometrii.                                                                                           |
| Multi-selection                              | Brak kontrolek Auto Layout; obecne zachowanie zaznaczenia.                               | Nie dotyczy.                                                                                                                                   |
| Bardzo mały zoom                             | Delikatny sygnał odstępu bez kolidujących etykiet i uchwytów.                            | Panel zachowuje pełną edycję.                                                                                                                  |

## Kontrole i szczegóły implementacyjne

- Geometria przerywanej granicy, paddingu, gapów i slotu wstawienia powinna pochodzić z jednego rozwiązania layoutu, także przy Wrap, transformacjach i różnych wersjach Auto Layoutu Figma. Rendering i hit-test muszą używać tych samych pozycji.
- Przy równych odległościach i nakładaniu obszarów trafienia potrzebny jest deterministyczny tie-break, bez naruszenia zasady „najbliższy cel”. Obecne trafienie w kształt używa kolejności warstw przy remisie; nowe uchwyty wymagają jawnego rozstrzygnięcia z resize i etykietą ramki.
- Przed implementacją trzeba potwierdzić, czy istniejący model instancji Crystal obsługuje nadpisanie gapu i paddingu z gestu canvasowego bez naruszenia zakazu zmian strukturalnych. Brak takiej ścieżki oznacza prace integracyjne, nie nową decyzję UX.
- Ekranowy próg kolizji uchwytów i ich margines trafienia dobrać podczas implementacji i sprawdzić na kilku poziomach zoomu. Nie ma potwierdzonej aktualnej wartości pikselowej Figma.
- Gest powinien używać obecnej sesji live edit i kończyć się jedną akcją historii; anulowanie przy Escape lub utracie wskaźnika musi przywrócić stan. Powiązanie z tokenem/variable ma zachować dotychczasową semantykę edycji wartości.

Terminy „authored numeric gap”, „Auto distribution” i „resolved spacing” opisują różne fakty. Na razie to ustalenie zadaniowe; brak podstaw do zmiany trwałego glosariusza produktu lub dodania ADR.
