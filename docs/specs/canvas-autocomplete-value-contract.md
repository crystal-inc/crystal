# Canvas autocomplete — kontrakt wartości i scenariusze pracy

Data: 2026-09-27. Status: proponowany wzorzec produktu do audytu, nie opis obecnych możliwości ani obietnica wydania. Wyniki audytu są w [raporcie](../audits/2026-09-27-canvas-autocomplete.md).

## Cel

Autocomplete ma przewidywać najbliższy, lokalny krok projektanta i pozwalać wykonać go jednym świadomym zaakceptowaniem. Ma rozumieć układ i znaczenie elementów, zachowywać istniejące reguły dokumentu oraz oszczędzać więcej pracy, niż kosztuje ocena podpowiedzi. Poprawny XML, brak kolizji i odpowiedź HTTP 200 nie dowodzą tej wartości.

Intencja użytkownika: „jak Copilot w kodzie, tylko w designie”, z wartościami i scenariuszami wynikającymi z normalnej pracy. Założenie audytu: ciche podpowiedzi inline podczas samodzielnego projektowania; większe, wieloetapowe tworzenie całego ekranu pozostaje osobnym zadaniem. Nie zakładamy, że każda przerwa w pracy powinna generować nowy element.

**Doprecyzowanie intencji właściciela produktu (2026-09-28):** składnia `.crystal` podobna do JSX została zaprojektowana właśnie po to, by cały design miał własny język nadający się do uzupełniania i przewidywania kolejnych edycji jak plik w edytorze kodu. Dla autocomplete `.crystal` jest głównym środowiskiem modelu, nie dodatkiem do importu/eksportu ani opisem canvasu tworzonym tylko na potrzeby jednego requestu. Oczekiwany kontrakt: aktualna, zgodna z projektem reprezentacja językowa; konkretne miejsce/range pracy powiązane z gestem na canvasie; prefix/suffix albo edytowany fragment pochodzący z tej samej wersji dokumentu; wynik w tej samej składni, pokazany i zastosowany bez utraty semantyki. Okno kontekstu może być ograniczone, tak jak w edytorze kodu, ale jego zakres i pozycja edycji muszą być wierne dokumentowi. To wymaganie dotyczy doświadczenia i spójności języka; samo w sobie nie przesądza, czy trwałe przechowywanie projektu ma być tekstem czy obecnym `WorkspaceDoc`.

Przekład tego założenia na moduły, ich interfejsy i kolejność wdrożenia opisuje [kontrakt środowiska `.crystal`](./canvas-autocomplete-crystal-language.md).

Punktem odniesienia jest też najszybsza istniejąca operacja: Duplicate, powtórzenie przesunięcia, Auto Layout, instancja komponentu lub zmiana tokenu. Autocomplete daje wartość, gdy kończy intencję obejmującą kilka takich kroków albo wykrywa lokalną analogię; sam wolniejszy odpowiednik Duplicate to za mało.

## Wartości i reguły oceny

| ID  | Wartość dla projektanta  | Co musi wynikać z zachowania                                                                                                                            |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1  | Mniej powtarzalnej pracy | Jedno zaakceptowanie oszczędza mierzalne gesty, ustawianie i poprawki; propozycja ma sens w bieżącym zadaniu.                                           |
| V2  | Przewidywalny układ      | Zachowane odstępy, osie, rozmiary, padding i właściwy parent. W Auto Layout wynik jest zgodny z solverem, a nie tylko authored x/y.                     |
| V3  | Kontynuacja intencji     | Zaznaczenie, ostatnia operacja, jej zakres i kierunek wskazują, co kontynuować. Kolejność warstw nie zastępuje kolejności wizualnej.                    |
| V4  | Spójny design system     | Zachowane komponenty, instancje, bindings, warianty, typografia i role. Nie zamieniamy referencji na kopię wyglądu.                                     |
| V5  | Kontrola i zaufanie      | Widać dokładnie, co zmieni Tab; dokument nie zmienia się przed akceptacją; jeden Undo przywraca cały stan. Brak podpowiedzi jest pełnoprawnym wynikiem. |
| V6  | Płynna praca             | Podpowiedź pojawia się podczas naturalnej pauzy, nie przejmuje gestu ani skrótu, nie migocze i nie powraca po odrzuceniu bez zmiany intencji.           |
| V7  | Sprawdzalna użyteczność  | Mierzymy rezultat, oszczędzoną pracę i trwałość akceptacji, nie tylko parsowanie, zgodność próbek czy liczbę requestów.                                 |

### Kryteria twarde

1. Geometria rytmu wyprowadzona z jawnego, regularnego wzorca ma zachować jego dokładny krok. Dla authored geometrii tolerancja porównania to 0,01 jednostki dokumentu; dla końcowego renderowania dopuszczalne jest jedynie udokumentowane zaokrąglenie silnika. Przykład: w=100, x=0/120/240 oznacza następny x=360 i gap=20, nie „około 20”.
2. Podpowiedź nie zmienia niepowiązanych elementów, nie łamie relacji komponentów/tokenów i nie nadpisuje świadomych wyjątków. Zmiany wynikowe solvera są dozwolone, gdy są częścią pokazanej, poprawnej operacji.
3. Preview i commit mają ten sam wynik po rozwiązaniu layoutu, tekstu i instancji. Nie wystarczy zgodność surowego patcha.
4. Nie ma częściowego przyjęcia jednej logicznej podpowiedzi. Stale state, permission failure, niepoprawna referencja lub błąd wykonania oznaczają zero zmian.
5. Eskalacja wątpliwej intencji do losowej propozycji jest błędem. Sam brak kolizji lub dwa podobne wyniki modelu nie stanowią dowodu intencji.
6. Ukryte, zablokowane, niedostępne i obce semantycznie elementy nie stają się celem zwykłej podpowiedzi.
7. Wirtualny plik `.crystal`, wybrana pozycja edycji, ghost i wynik po Tab odpowiadają jednej wersji projektu. Model nie dostaje miejsca dopisania wyznaczonego wyłącznie końcem listy rodzeństwa, gdy designer wskazał inny element lub lukę. Zwijanie kontekstu nie może podawać go za dosłowną kopię pełnego pliku.

### Proponowane cele pomiarowe

To cele do zweryfikowania w badaniu użytkowników, nie wyniki obecnej implementacji: p95 od końca gestu do użytecznego ghosta ≤1 s; zero requestów podczas aktywnego gestu i zero kolejnych prób dla niezmienionego, odrzuconego kontekstu. Oddzielnie raportować model, sieć, debounce i renderowanie.

Na ustalonym zestawie scenariuszy chcemy ≥90% poprawnych propozycji wśród pokazywanych, przy osobnym pomiarze pokrycia scenariuszy pozytywnych. Samo zwiększenie liczby abstencji nie może poprawiać oceny. Akceptacja nie jest sukcesem, jeżeli po chwili wymaga poprawy odstępu, naprawy bindings lub cofnięcia. Nie agregować prostego szeregu i dużych nested designów do jednej „skuteczności”.

## Katalog normalnej pracy

Każdy scenariusz ma dodatni przykład i sytuację, w której należy milczeć. Oczekiwany rezultat określamy przed uruchomieniem modelu. Wynik może być równoważnym patchiem; nie wymagamy konkretnego nowego ID ani literalnej odpowiedzi modelu.

| ID  | Normalna praca i oczekiwany efekt                                                                                                               | Kiedy nie pokazywać / czego nie robić                                                                             | Wartości |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------- |
| S01 | Trzy karty 100×80, x=0/120/240, y=0. Następna zachowuje gap=20, styl i parent.                                                                  | Nie dodawać elementu w losowej wolnej pozycji ani zmieniać istniejących kart.                                     | V1,V2,V3 |
| S02 | Projektant buduje listę: y=0/96/192, h=80. Następny wiersz ma y=288 i gap=16.                                                                   | Nie przenosić sekwencji na inną oś tylko dlatego, że tam jest miejsce.                                            | V1,V2,V3 |
| S03 | Dwa kompletne rzędy po dwie karty: x=20/140, y=20/120, w=100,h=80. Kontynuacja: x=20,y=220.                                                     | Nie kontynuować bez końca poza layoutem; nie zgadywać wrap z przypadkowego rozmieszczenia.                        | V1,V2,V3 |
| S04 | Te same karty co S01, ale layer order c/a/b. Wizualna kontynuacja nadal x=360.                                                                  | Nie uznawać ostatniej warstwy za ostatni wizualny element.                                                        | V2,V3    |
| S05 | Sekwencja ma jawny brak w środku: x=0/120/360, oczekiwany slot x=240. Projektant wskazuje sąsiedni element/lukę.                                | Nie proponować x=480 tylko dlatego, że miejsce w XML jest na końcu parenta.                                       | V1,V2,V3 |
| S06 | Karty we frame o x=730, zagnieżdżonym i obracanym. Ghost i Tab trafiają do poprawnego parenta, przy identycznym lokalnym i światowym położeniu. | Nie podwajać parent transform ani interpretować zoomu jako skali dokumentu.                                       | V2,V5    |
| S07 | Wiersz Auto Layout gap=16, padding=24, dzieci Flow/Fill. Nowa karta zachowuje sizing i gap; solver układa cały wiersz.                          | Nie zapisywać ręcznie x/y zamiast semantyki Flow ani ignorować wynikowego przesunięcia rodzeństwa.                | V2,V4,V5 |
| S08 | Zmiana szerokości rodzica uruchamia wrap, min/max i Hug. Podgląd i akceptacja dają ten sam wynik solvera.                                       | Nie oceniać kolizji jedynie na nieaktualnej authored geometrii; nie wciskać układu poza constraints.              | V2,V5    |
| S09 | Powtarzalna karta zawiera ikonę, tytuł, opis i przycisk. Propozycja kontynuuje strukturę, hierarchię i role; nowe ID są niezależne.             | Nie kopiować przypadkowych danych osobowych ani wymyślać treści prezentowanej jako fakt.                          | V1,V3,V4 |
| S10 | Powtarzane karty to instancje komponentu. Nowa karta jest instancją tego samego wariantu z poprawnym źródłem i dozwolonym override.             | Nie detachować komponentu ani tworzyć pustego/sfałszowanego źródła.                                               | V1,V4,V5 |
| S11 | Radius, fill i gap są token-bound; aktywny Theme ma inne resolved wartości. Propozycja zachowuje bindings i efektywny Theme.                    | Nie wypiekać przypadkowej resolved wartości do gołego atrybutu.                                                   | V2,V4    |
| S12 | Projektant zmienia radius 8→12 na jednej z pięciu analogicznych kart. Ghost przenosi radius na pozostałe cztery, zachowuje ich pozycje i tekst. | Nie zmieniać footer, CTA ani celowego wyjątku tylko dlatego, że to również Rect.                                  | V1,V3,V4 |
| S13 | Jedna analogiczna karta ma świadomy wyjątek: inny kolor/status lub radius. Propagacja zachowuje ten wyjątek.                                    | Nie uznawać każdego podobnego kształtu za równoważną rolę.                                                        | V3,V4,V5 |
| S14 | Zmieniono kolor w A, po czym zaznaczono kartę w niezależnym B. Następna podpowiedź dotyczy B.                                                   | Nie używać starej historii A zamiast aktualnego focusa.                                                           | V3,V6    |
| S15 | Edytowano atrybut w dużej, 30-elementowej grupie. Propozycja obejmuje jasno pokazany, spójny zakres albo świadomie milczy.                      | Nie nazywać przypadkowych 4 najbliższych linii „całą propagacją”; nie zmieniać jedynie połowy logicznego zakresu. | V1,V3,V5 |
| S16 | Użytkownik dodaje, duplikuje lub przeciąga nową kartę. Ostatnia operacja mówi, czy kontynuujemy sekwencję, pozycję, czy styl.                   | Nie odtwarzać intencji wyłącznie z pojedynczego starego diffu atrybutów.                                          | V1,V3    |
| S17 | Zmiana nazwy/tekstu: „Krok 1”, „Krok 2”. Propozycja „Krok 3” zachowuje typografię, bounds i text sizing.                                        | Nie wymagać przebudowy Text na inny node; nie dodawać tekstu poza boxem.                                          | V1,V3,V4 |
| S18 | Elementy tekstu/ikony celowo nakładają się na tło karty; badge może wystawać. Dopuszczamy poprawną kompozycję.                                  | Nie mylić celowego overlap z błędem; nie akceptować overlap sąsiednich niezależnych kart.                         | V2,V4    |
| S19 | Zaznaczenie obejmuje różne parenty, locked/hidden element lub niedozwolony override instancji. Bezpieczny, jawny zakres albo brak propozycji.   | Nie działać na pierwszym ID, nie proponować operacji niemożliwej do zastosowania w całości.                       | V3,V5    |
| S20 | Pusta scena lub jeden arbitralny kształt bez wzorca. Właściwym wynikiem jest brak podpowiedzi.                                                  | Nie generować z niczego „następnej losowej rzeczy” po każdym kliknięciu.                                          | V3,V5,V6 |
| S21 | Podczas drag, resize, pan, wpisywania i pracy w panelu podpowiedź nie przeszkadza. Po istotnym zakończonym geście można ją zaproponować.        | Sam klik w Inspector, menu lub pusty canvas nie jest nową intencją designu.                                       | V5,V6    |
| S22 | Ghost jest lekki, ma czytelny zakres i sposób przyjęcia; Tab przyjmuje, Escape odrzuca. Zmiana grupy wielu elementów jest widoczna w całości.   | Nie przejmować Tab podczas wpisywania lub aktywnego menu; nie mylić preview z zapisanym designem.                 | V5,V6    |
| S23 | Podczas odpowiedzi zmienia się dokument, strona, zaznaczenie lub właściciel preview. Stary wynik znika i nie zapisuje niczego.                  | Spóźniona odpowiedź nie może wrócić na inną stronę ani nadpisać bieżącego preview.                                | V5,V6    |
| S24 | Tab przyjmuje compound kartę lub zmianę kilku kart; jeden Undo cofa wszystko, Redo odtwarza; reload zachowuje wynik.                            | Nie pozostawiać połowy karty po błędzie, utraconych overrides ani rozbieżnego layoutu.                            | V4,V5    |
| S25 | Po zaakceptowaniu podpowiedzi focus trafia do nowych elementów; następna propozycja kontynuuje zaakceptowany wzorzec.                           | Nie wracać do poprzedniego edit intent tylko dlatego, że jego diff ma mniej niż 10 s.                             | V1,V3,V6 |
| S26 | Po odrzuceniu propozycja nie wraca bez zmiany intencji. Kolejne aktywności w tym samym stanie nie rozpoczynają request storm.                   | Nie traktować aliasu ID albo nieistotnej zmiany nazwy jako nowej wartości.                                        | V5,V6    |
| S27 | Slow provider, timeout, 429, brak modelu, utrata uprawnień: canvas pracuje dalej; retry respektuje budżet; diagnoza rozróżnia przyczyny.        | Nie przeciążać usługi; nie ukrywać permanentnego błędu jako wiecznego „braku pomysłu”.                            | V5,V6,V7 |
| S28 | Bardzo duża scena i złożone SVG/teksty. Lokalny kontekst pozostaje trafny, ograniczenia są mierzone, wynik nie jest urwany.                     | Nie amputować źródła komponentu ani całkiem rezygnować z wartości tylko przez globalny rozmiar sceny.             | V1,V4,V6 |
| S29 | Przy pozytywnej propozycji oszczędzamy gesty i nie cofamy jej po chwili; przy niejednoznacznym wzorcu milczymy.                                 | Nie uznawać acceptance rate, parser success ani zgodności próbek za samodzielny wynik jakości.                    | V7       |
| S30 | Design zawiera dane prywatne. Kontekst wysyłany do modelu odpowiada potrzebie i zgodzie; benchmark używa scen syntetycznych.                    | Audyt nie publikuje danych projektanta ani nie rozszerza samowolnie zakresu ich przekazywania.                    | V5,V7    |

## Sposób zestawienia z implementacją

Dla każdego Sxx raport rozróżnia: potwierdzone, częściowe, niespełnione, niezmierzone. „Niespełnione” wymaga dowodu w kodzie lub odtworzenia zachowania; „niezmierzone” nie oznacza sukcesu ani porażki modelu. Co najmniej jeden pozytywny przykład i jeden przypadek wymagający abstencji na grupę wartości. Test podstawia również błędną, lecz parsowalną propozycję: jeżeli bramka jakości ją pokazuje, mamy potwierdzoną lukę nawet bez zewnętrznego requestu.

Oddzielne warstwy dowodów: (1) kontrakt kodu i pure replay; (2) fake transport + prawdziwe preview/accept/history; (3) syntetyczny live model z zapisanym wejściem, wersją i wynikiem; (4) rzeczywisty gest i render w web/native; (5) skuteczność w pracy użytkowników. Wynik niższej warstwy nie zastępuje wyższej. Raport wskazuje największą faktycznie wykonaną warstwę.

Wcześniejszy kontekst: [CRY-85](https://linear.app/crystal-design/issue/CRY-85/spec-current-figma-design-auto-layout-solver-ui-import-i-regresje), Done, Kamil Moskała — authored i resolved layout, atomowy reflow i jeden Undo; [CRY-162](https://linear.app/crystal-design/issue/CRY-162/components-and-instances-across-the-boundary), Done, Unassigned — źródła komponentów, instancje i overrides. To kontekst obecnego zakresu, nie nowe zadania synchronizacji. Pięć wyszukiwań nie znalazło bezpośredniego wcześniejszego kontraktu wartości autocomplete. Odniesienia zewnętrzne będą w [notatce źródłowej](../audits/2026-09-27-canvas-autocomplete-references.md).
