# Canvas autocomplete — replay po poprawkach, 28.09.2026

Odtworzyłem **te same** 13 zapisanych odpowiedzi `mercury-edit-2` z [audytu ręcznego](./2026-09-28-canvas-autocomplete-manual-qa.md) przez aktualny kod budowania kandydatów, walidacji, głosowania i lokalnego fallbacku. Nie wysyłałem nowych próśb do modelu. Kryteria oceny pozostały scenariuszowe: geometria, styl, hierarchia, granice frame'a, pełny zakres zmiany albo uzasadniona cisza. Poprawnie regularna kontynuacja może obejmować dowolną liczbę elementów mieszczących się w obszarze.

| Scenariusze   | Wynik replayu                              | Zmiana                                                                                                                        |
| ------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| L01, L02      | Widoczna kontynuacja                       | L01 zachowuje tylko poprawne karty mieszczące się w przycinanym frame'ie; L02 nadal zachowuje pionowy rytm.                   |
| L03, L10, L11 | Widoczna kontynuacja                       | Ucięta limitem odpowiedź daje kompletny, zwalidowany prefiks.                                                                 |
| L04, L05      | Widoczna pojedyncza karta                  | Gdy wszystkie odpowiedzi modelu są puste, ostrożny fallback geometrii rozpoznaje wizualny koniec szeregu lub pojedynczą lukę. |
| L06, L07      | Spójna zmiana wszystkich równoważnych kart | Model potwierdza zmianę atrybutu, kod rozszerza ją poza mały region edycji i ponownie waliduje całą łatkę.                    |
| L08, L12      | Cisza                                      | Brak uzasadnionej bezpiecznej propozycji.                                                                                     |
| L09           | Widoczna karta z dzieckiem                 | Zachowana struktura, ale tekst nadal jest mało wartościowy.                                                                   |
| L13           | Widoczna kontynuacja                       | Powtórzone przez model ID nowych warstw zostają naprawione; istniejące ID pozostają chronione.                                |

**13/13 scenariuszy spełnia ustalony kontrakt replayu**, z czego 11 daje propozycję i 2 poprawnie milczą. To jest wynik na jednej zapisanej próbce, nie odsetek trafności produktu. Replay nie sprawdza świeżych odpowiedzi modelu, jakości znaczeniowej tekstu, pełnej różnorodności projektów ani gestów w aplikacji natywnej po tych zmianach. Czas odpowiedzi z zapisanych żądań pozostaje 328–1611 ms; poprawki lokalnego admission nie skracają czasu modelu.

W osobnej instancji natywnej Crystal 3111 sprawdziłem też świeżą odpowiedź dostawcy w projekcie testowym: trzy prostokąty `80×30` w pionowym frame'ie, na `y=10,54,98`. Po zaznaczeniu ostatniego ghost pokazał czwarty przy `y=142` i tekst „Add 1 layer”. Tab dodał dokładnie jedną warstwę; pojedyncze ⌘Z ją cofnęło. API odpowiedziało HTTP 200 i zarejestrowało decyzję `accepted`. Jest to jedna udana próba end-to-end, nie dowód, że każde nowe żądanie otrzyma trafną podpowiedź.
