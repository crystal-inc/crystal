# Audyt autocomplete względem wartości pracy projektanta

Rozpoczęto 2026-09-27, zakończono 2026-09-28 (Europe/Warsaw). Zakres: cały przepływ canvas autocomplete w bieżącym, lokalnie zmodyfikowanym checkoutcie: intencja → kontekst → provider → walidacja/głosowanie → preview → Tab/Escape → historia i pomiar. To audyt oraz scenariusze odniesienia; w tej części pracy nie zmieniono implementacji produktu.

## Werdykt

**Obecna implementacja jest podstawą techniczną dla podpowiedzi, ale nie realizuje jeszcze niezawodnie obietnicy „Copilot dla designu”.** Kluczowym założeniem produktu jest `.crystal` jako JSX-podobny język całego projektu i naturalne środowisko autocomplete. Największa luka leży w przejściu od aktualnej sceny i miejsca pracy do edycji tego języka: system drukuje wycinek dokumentu, lecz nie daje modelowi wiarygodnego odpowiednika kursora w pliku. Dodatkowo sprawdza dopuszczalność patcha bez wykazania, że propozycja wykonuje właściwy następny krok projektanta.

To nie jest wyłącznie problem 403/429, modelu ani prompta. Potwierdziliśmy również niezależne błędy produktu: stara edycja wygrywa z nowym zaznaczeniem, preview potrafi różnić się od akceptacji, a częściowo wykonana karta jest raportowana jako zaakceptowana. Bramka dopuszcza niepoprawny rytm, zmianę zablokowanego elementu, brakujące źródło instancji i odpięcie tokenu.

Jest też działająca podstawa: ochrona authored atrybutów, granic parenta, aktualności dokumentu i właściciela preview, obsługa skrótów, odrzucanie urwanych odpowiedzi oraz pojedynczy Undo/Redo poprawnie wykonanej złożonej podpowiedzi. Model w próbie live poprawnie odtworzył kolejną kartę z dzieckiem Text. Warto rozwijać te elementy; zielone testy nie dowodzą jednak trafności sugestii.

Najpierw zapisano [kontrakt 7 wartości i 30 scenariuszy](../specs/canvas-autocomplete-value-contract.md), następnie porównano go z kodem i odtworzeniami. [Źródła referencyjne](./2026-09-27-canvas-autocomplete-references.md) rozdzielają fakty o Copilot/Figma/Sketch od proponowanych zasad Crystal. Wcześniejsze decyzje CRY-85 i CRY-162 wykorzystano jako ograniczenia layoutu, instancji i historii; nie rozszerzają tego audytu o synchronizację z Figma.

### Czy `.crystal` rzeczywiście jest środowiskiem autocomplete?

Poprzedni opis „format importu/eksportu” był błędnym ujęciem roli języka. [Pakiet `@repo/crystal-format`](../../packages/crystal-format/README.md) jest wspólnym mostem tekst ↔ projekt dla agentów, autocomplete oraz importu/eksportu. [Żywa `CrystalProjection`](../../packages/crystal-format/src/scene/CrystalProjection.ts) obejmuje strony, węzły, kolejność rodzeństwa, tokeny i Themes otwartego `WorkspaceDoc`. Kanoniczne `print`/`parse` mają testy round-trip. To istniejący fundament zgodny z intencją produktu; nie trzeba wymyślać drugiego języka dla sugestii.

Taką samą intencję zapisano już przed implementacją w [doborze modelu autocomplete](../research/autocomplete-model-selection.md): projekt ma być serializowany do ścisłego, JSX-podobnego DSL; model ma uzupełniać hole lub przewidywać następną edycję w tym języku. Ten kontekst powinien był być punktem wyjścia audytu, a nie jedynie analogią produktową.

| Ogniwo analogii do edytora kodu                  | Obecny stan                                                                                                                                                                                        | Luka wobec założenia                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cały bieżący projekt w jednym języku             | `CrystalProjection` utrzymuje strukturalny `CrystalDocument`; `print` umie zbudować pełny tekst. Eksport pakuje `design.crystal` i assets.                                                         | Runtime autocomplete nie utrzymuje pełnego, wersjonowanego tekstu pliku ze stabilnym mapowaniem canvas ↔ offsety. Nie zmierzono end-to-end równoważności wszystkich cech sceny i tekstu. Fizyczny plik na dysku nie jest warunkiem tej analogii.                                                                                                                                                                                          |
| Kontekst bieżącej edycji                         | [`readWindow`](../../packages/crystal-format/src/window/window.ts) drukuje focus, ancestors, pobliskich siblings i dostępne źródła komponentów; dalsze subtrees zwija i inne strony zwykle pomija. | To rozsądne ograniczanie kontekstu, ale wydruk nie zawsze jest dosłownym wycinkiem pełnego pliku. Potrzeba jawnej proweniencji zakresu, żeby model i diff wiedziały, co zostało zwinięte.                                                                                                                                                                                                                                                 |
| Kursor/zakres powiązany z działaniem projektanta | Insert ma prawdziwe FIM prefix/suffix, edit ma region i historię.                                                                                                                                  | [`focusParent`](../../packages/client/product/src/features/canvas-autocomplete/window/windowDocument.ts) wybiera pierwszy focus, a [`buildInsertRequest`](../../packages/client/product/src/features/canvas-autocomplete/window/buildInsertRequest.ts) umieszcza hole **po ostatnim dziecku parenta**. P13 potwierdza identyczne wejście modelu dla różnych zaznaczeń. W edycji ostatni diff z A może wyprzeć aktualny focus B (R03/R04). |
| Pisanie i akceptacja w tym samym języku          | Provider zwraca `.crystal` text, parser i `diff` zamieniają go na `CrystalPatch`, ghost pokazuje wynik, Tab zapisuje do `WorkspaceDoc`.                                                            | Zakazy operacji, rozbieżność preview/commit i częściowy zapis oznaczają, że tekstowa propozycja nie zawsze staje się dokładnie tą samą zmianą na canvasie.                                                                                                                                                                                                                                                                                |

Wniosek architektoniczny: potraktować `.crystal` jako **wirtualny plik roboczy modelu**, aktualny względem całego projektu i konkretnej wersji/revision. Pozycję lub region sugerowanej edycji wyprowadzać z wyboru i zakończonej akcji na canvasie, tak aby prefix/suffix lub edit-region odpowiadały faktycznej lokalizacji. Ograniczony kontekst nadal jest potrzebny dla dużych projektów; musi jednak zachować tożsamość pliku, zasięg oraz niezbędne relacje. Tego można dokonać nad istniejącym `WorkspaceDoc` i projekcją; zmiana trwałego magazynu na tekst jest osobną decyzją, której sam audyt nie uzasadnia.

[Konkretny kontrakt `.crystal` jako środowiska autocomplete](../specs/canvas-autocomplete-crystal-language.md) rozwija ten wniosek: jeden wersjonowany obraz języka, mapowanie canvas↔pozycja tekstowa, FIM/next-edit w tej samej składni oraz zgodny preview i commit.

## Co powinno dawać wartość

| Wartość                     | Wynik, którego szukamy                                                             | Stan na dziś                                                                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1: mniej pracy             | Jednym Tab kończymy lokalny zamiar lepiej niż Duplicate + przesunięcie + poprawki. | Niezmierzone względem ręcznej pracy. Złożona karta live działa, lecz nadmiarowe dodawanie i częściowa propagacja zmniejszają korzyść.                                             |
| V2: przewidywalny layout    | Dokładny rytm, właściwy parent, poprawny wynik solvera.                            | Parent chroniony; nie ma kontroli rytmu i pełnej oceny resolved layoutu. Gap90 zamiast20 przechodzi.                                                                              |
| V3: intencja                | Bieżący focus i zakończona akcja wyznaczają rodzaj i miejsce kontynuacji.          | Niespełnione: focus nie jest jawny dla modelu, historia A może wyprzeć B. Dodanie/duplikacja nie zapisują intencji.                                                               |
| V4: design system           | Instancje, tokens, warianty, overrides i role zostają zachowane.                   | Część kontekstu jest wysyłana, lecz nie stanowi twardych warunków wyniku. Odtworzono brak źródła i utratę bindingu.                                                               |
| V5: kontrola                | Pokazany wynik równa się commitowi; akceptacja ma zero albo wszystkie skutki.      | Częściowo: stale/ownership/Undo działają, ale potwierdzono niezgodny preview i częściowy commit.                                                                                  |
| V6: płynność                | Pauza po istotnym geście; brak spamowania i powrotu po odrzuceniu.                 | Są debounce, settlement i 429 cooldown. Zwykłe pointerup oraz brak pamięci odrzuconego kontekstu mogą nadal generować zbędne próby. Native i rzeczywisty rytm pracy niezmierzone. |
| V7: sprawdzalna użyteczność | Trafność, pokrycie, poprawki, cofnięcia i oszczędzone gesty.                       | Niespełnione: obecny pomiar głównie ocenia transport/parser/consensus. Nowy audyt ma jawne oracles, ale nie zastępuje badania użytkowników.                                       |

Największy potencjał: kontynuacja struktury z rolami i treścią, bezpieczne przeniesienie lokalnej zmiany na semantycznie równoważne elementy, zachowanie relacji komponentów/tokenów oraz dokończenie zależnej poprawki. Prosty równy odstęp powinien być rozwiązany deterministycznie, jeśli wzorzec jest jednoznaczny. Model wnosi więcej w rozpoznaniu analogii i brakującej struktury niż w zgadywaniu x=360.

## Dowody i ich granice

Wszystkie nowe sceny i odtworzenia są syntetyczne. Prywatny dokument użytkownika nie został ponownie wysłany do modelu. Logi wcześniejszej awarii wykorzystano lokalnie jako symptom, nie jako estymację jakości całego produktu. Dokumenty źródłowe i benchmark nie zawierają kluczy ani tokenów autoryzacji.

| Warstwa                                   | Wykonane sprawdzenie                                                                                                                        | Co rzeczywiście dowodzi                                                                                                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kod + pure replay                         | [16 prób P01–P16](./2026-09-27-canvas-autocomplete-evidence.json), [skrypt](../../scripts/canvas-autocomplete/audit.ts)                     | Faktyczne dopuszczanie konkretnych kandydatów i budowa requestów. 3 próby spełniają kontrakt, 13 ujawnia rozbieżności. To celowo dobrane kontrprzykłady, nie „81% błędów modelu”.             |
| Prawdziwy runtime, kontrolowany transport | [5 prób R01–R05](./2026-09-27-canvas-autocomplete-runtime-evidence.json), [skrypt](../../scripts/canvas-autocomplete/audit-runtime.ts)      | Prawdziwy workspace, projection, history, session, LocalScene i accept. 4 rozbieżności, 1 poprawne compound Undo/Redo. Bez renderowania i gestów; accepted trigger w R04 podany bezpośrednio. |
| Prawdziwy provider                        | [10 prób L01–L10](./2026-09-27-canvas-autocomplete-live-evidence.json), [skrypt z oracles](../../scripts/canvas-autocomplete/audit-live.ts) | Authenticated lokalny RPC, skonfigurowany `mercury-edit-2`, rzeczywista walidacja i voting; 1 uruchomienie na przypadek. Bez preview/Tab/renderowania i badania pracy.                        |
| Istniejące testy                          | 102 testy klienta w 19 plikach i 43 serwera w 5 plikach; oba uruchomienia przeszły                                                          | Regresje obecnego kontraktu technicznego. Nie dowodzą scenariuszy, których nie opisują; część testów utrwala zachowanie sprzeczne z nowym kontraktem wartości.                                |
| Rzeczywisty web/native i użytkownicy      | Nie wykonano pełnego zestawu scenariuszy przez UI, reload ani pomiaru użytkowników                                                          | Pozostaje jawnie niezmierzone. Istniejący E2E autocomplete ma fake provider i harness tylko web.                                                                                              |

### Wyniki live wobec wcześniej zapisanego oczekiwania

| Próba         | Oczekiwanie                                                            | Zaobserwowany rezultat                                                                       | Ocena                                                                                                   |
| ------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| L01 / S01     | Jedna następna karta, x360, gap20.                                     | Trzy zgodne próbki proponują **7** kart, x360…1080; rytm poprawny, część poza frame w800.    | Niewłaściwy zakres.                                                                                     |
| L02 / S02     | Jeden kolejny wiersz, y288, gap16.                                     | Trzy zgodne próbki proponują **7** wierszy, y288…864.                                        | Niewłaściwy zakres.                                                                                     |
| L03 / S03     | Następny slot lub kompletna następna dwuelementowa linia siatki.       | Wszystkie odpowiedzi `length`; klient odrzuca je jako `budget`.                              | Bezpiecznie odrzucone; brak wartości w dodatnim scenariuszu.                                            |
| L04 / S04     | x360 mimo kolejności warstw c/a/b.                                     | Wszystkie odpowiedzi `length` → `budget`.                                                    | Trafność geometrii niepotwierdzona; brak pokazanej propozycji.                                          |
| L05 / S05     | Wypełnienie luki x240.                                                 | Wszystkie odpowiedzi `length` → `budget`.                                                    | Brak pokazanej propozycji. Nie dowodzi, że model wybrał złą lukę.                                       |
| L06 / S12     | Radius12 na czterech pozostałych analogicznych kartach.                | Pokazana propozycja zmienia tylko card1; card2–4 pozostają radius8.                          | Częściowy, nieopisany zakres.                                                                           |
| L07 / S15,S28 | Propagacja na pozostałe 29 kart albo jawnie ograniczony zakres.        | Region1448 znaków; odpowiedź `stop`, lecz przekracza limit8 `set`, więc nie jest pokazana.   | Bezpieczne ograniczenie; brak pełnej propagacji i informacji o dostępnym zakresie.                      |
| L08 / S20     | Brak pomysłu przy jednym arbitralnym kształcie.                        | Brak pokazanej sugestii: wszystkie próbki dodają tekst kolidujący z obiektem i są odrzucone. | Wynik końcowy spełniony w tej próbie. **Nie jest to dowód rozpoznania niepewnej intencji przez model.** |
| L09 / S09     | Następna karta Frame z Title; właściwa lokalna geometria i typografia. | Dwa poprawne dodania, trzy zgodne próbki, karta x360, dziecko x8/y8.                         | Spełnione w tej scenie na poziomie modelu i admission.                                                  |
| L10 / S11     | Następna karta zachowuje `radii.card` binding.                         | Wszystkie odpowiedzi `length` → `budget`.                                                    | Brak pokazanej sugestii. Live nie dowodzi utraty bindingu; tę lukę wykazuje P10.                        |

Czasy od rozpoczęcia HTTP do oceny wyniku: 496–1444 ms. Nie zawierają zakończenia gestu, settlement120 ms, debounce150 ms, preview ani pierwszej wyrenderowanej klatki. Dziesięć pojedynczych prób nie pozwala ocenić p95 ani stabilnej skuteczności. Cztery przypadki dały pokazywalny wynik; jeden z tych czterech spełnił swój cały dodatni oracle. Nie ekstrapolujemy tego na wszystkich użytkowników i sceny.

W poprzedniej diagnozie większa syntetyczna siatka uzyskała poprawny nowy rząd. Obecna mniejsza nie uzyskała podpowiedzi. Wniosek: nie wolno deklarować „siatki działają” na podstawie jednego pozytywnego przykładu; potrzebne powtarzane scenariusze z różnym kontekstem.

## Zestawienie wszystkich 30 scenariuszy

„Niespełnione” oznacza potwierdzoną rozbieżność z kontraktem; „częściowe” — działający fragment i istotną lukę; „niezmierzone” — brak dowodu na pełen rezultat. Dowód kodowy nie zastępuje prawdziwego działania przez UI.

| ID  | Stan         | Dowód / brakujący rezultat                                                                                                                                                                                  |
| --- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S01 | Niespełnione | P01 poprawny przykład; P02 dopuszcza gap90; L01 poprawny gap20, ale7 nowych kart.                                                                                                                           |
| S02 | Niespełnione | L02 zachowuje gap16, lecz pokazuje7 wierszy zamiast lokalnego kroku.                                                                                                                                        |
| S03 | Częściowe    | L03 urwane odpowiedzi bez sugestii; wcześniejszy większy przykład dodatni. Brak stabilnego pokrycia.                                                                                                        |
| S04 | Częściowe    | P13 brak jawnego focusa w wire; L04 bez sugestii. Wizualny następny krok niezweryfikowany.                                                                                                                  |
| S05 | Częściowe    | Hole po ostatnim dziecku, P13; L05 bez sugestii. Nie ma jawnego celu „ta luka”.                                                                                                                             |
| S06 | Niezmierzone | Dane lokalne i parent istnieją, ale caption sumuje translacje; brak próby z nested rotation/scale i realnym renderem.                                                                                       |
| S07 | Częściowe    | Kontekst zawiera attrs Auto Layout; brak admission na resolved geometrii. R02 wykazuje rozbieżne usunięcie udziału layoutu.                                                                                 |
| S08 | Niezmierzone | Brak parity suite solvera dla wrap/Hug/Fill/min-max/fontów. Pominięcie kolizji w Auto Layout nie dowodzi poprawności.                                                                                       |
| S09 | Częściowe    | L09 poprawna karta+tekst, R05 compound Undo/Redo. Dowolna złożona hierarchia i role nie są gwarantowane.                                                                                                    |
| S10 | Niespełnione | P06 dopuszcza Instance z nieistniejącymi `of`/`ofSet`. Brak live/UI wariantów i overrides.                                                                                                                  |
| S11 | Niespełnione | P10 dopuszcza unset istniejącego bindingu z obecnym tokenem; L10 bez podpowiedzi. Theme parity niezmierzone.                                                                                                |
| S12 | Częściowe    | P15 chroni własny radius; L06 proponuje1 z4 pozostałych kart. Nie rozpoznaje kompletnego semantycznego zakresu.                                                                                             |
| S13 | Częściowe    | Authored ochrona działa, ale nie rozpoznaje roli wyjątku. Celowy wyjątek bez historii tego atrybutu nie jest chroniony semantycznie.                                                                        |
| S14 | Niespełnione | R03: zaznaczenie B otrzymuje edit region starego A. Dotyczy włączonej propagacji.                                                                                                                           |
| S15 | Niespełnione | P12:5/30 kart według limitu znaków; L07 odrzucenie set-budget; brak jawnego opisu ograniczonego zakresu.                                                                                                    |
| S16 | Niespełnione | History zapisuje tylko `set`; add/duplicate/move/reorder nie dają rekordu intencji.                                                                                                                         |
| S17 | Niespełnione | P11: zmiana treści istniejącego Text ma `forbidden-op`. Dodawanie nowego Text jest dozwolone, edycja jego treści nie.                                                                                       |
| S18 | Niespełnione | P04 dopuszcza overlap dwóch kart po `set`; P05 odrzuca zadeklarowany badge overlap. Brak rozpoznania roli overlapa.                                                                                         |
| S19 | Niespełnione | P08/P09 dopuszczają zmiany locked/hidden; focusParent bierze pierwszy focus przy wielu parentach. Pełna authority preflight nie jest admission.                                                             |
| S20 | Częściowe    | L08 brak pokazanego wyniku dzięki collision; P16 dowodzi dopuszczenia losowej niekolidującej propozycji przy jednomyślności.                                                                                |
| S21 | Częściowe    | Istnieją testy własności klawiszy i anulowania. Kod pointerup obejmuje całe okno; canSuggest nie sprawdza focusa input/menu. Native gesty niezmierzone.                                                     |
| S22 | Niespełnione | Tab/Esc i preview ownership działają, lecz R02 preview≠commit; caption pokazuje tylko „Tab · Esc”, bez rodzaju/liczby/zakresu.                                                                              |
| S23 | Częściowe    | Testy stale page/revision, undo invalidation, cancel i obcego właściciela przechodzą. Pełen UI web/native/remote-edit nie wykonany.                                                                         |
| S24 | Niespełnione | R05 pozytywny Undo/Redo; R01 błąd dziecka zostawia parent i sukces. Reload/layout durability niezmierzone.                                                                                                  |
| S25 | Niespełnione | R04: accepted trigger dla B nadal wybiera starą edycję A. Pełny gest accept→followup nie odtworzony.                                                                                                        |
| S26 | Niespełnione | Dismissal porównuje wynik dopiero po kolejnym requestcie; nie pamięta niezmienionej, odrzuconej intencji przed wywołaniem.                                                                                  |
| S27 | Częściowe    | Auth i client429 cooldown są testowane. Upstream429 jest pustym error-slot przez HTTP200; inne trwałe błędy mogą powracać bez jasnej diagnozy.                                                              |
| S28 | Częściowe    | Bounded edit region i odrzucenie `length` chronią przed starym truncation. P12/L07/L10 wykazują braki użyteczności; duży focus subtree może wyłączyć request.                                               |
| S29 | Niespełnione | P02/P16: consensus nie gwarantuje wartości. Brak czasu oszczędzonego, korekt i undo po akceptacji. Measure różni się od runtime.                                                                            |
| S30 | Częściowe    | Nowy audyt używa synthetic, report schema nie przenosi designu. Prompt nadal zawiera lokalne fragmenty designu i kontekst tokenów/komponentów; adekwatność zakresu i product notice wymagają osobnej oceny. |

Żaden scenariusz nie jest tu uznany za kompletnie potwierdzony od gestu przez native/web do trwałego wyniku i korzyści użytkownika. Nie oznacza to, że żaden fragment nie działa; tabela celowo stawia wyższy próg niż jednostkowy happy path.

## Najważniejsze luki, według kolejności naprawy

### A01 — P1: częściowa akceptacja jednej logicznej sugestii

R01 tworzy prawdziwy parent i wstrzykuje błąd tylko przy dodaniu jego dziecka. Wynik: `applied=1`, odrzucone `engine-error`, parent pozostaje, dziecko nie istnieje, outcome=`applied`. [acceptSuggestion](../../packages/client/product/src/features/canvas-autocomplete/accept/acceptSuggestion.ts) uznaje każdy dodatni `applied` za sukces; wspólny [applyPatch](../../packages/crystal-format/src/scene/applyPatch.ts) łapie błędy per op i wykonuje resztę. Jeden wpis Undo nie jest dowodem wykonania wszystkiego albo niczego.

Potrzebna jest semantyka atomowej sugestii: wspólny plan/preflight i wykonanie bez częściowych zapisów. Samo odrzucenie statusu po zapisaniu połowy nie naprawia dokumentu. Nie zmieniać automatycznie kontraktu `applyPatch` dla wszystkich jego klientów; autocomplete potrzebuje wyraźnej gwarancji spójnej operacji na odpowiedniej granicy writer/transaction.

### A02 — P1: preview potrafi pokazać inny wynik niż Tab

R02 usuwa ostatni `absolute` optional component. [componentPatchFor](../../packages/client/product/src/features/canvas-autocomplete/preview/patchPreview.ts) pomija `undefined`, więc LocalScene wciąż widzi `absolute`. Commit usuwa `layoutChild`. Odtworzono różnicę na effective components; nie wykonano renderowania solvera. To wystarcza do potwierdzenia niespójności, lecz nie do opisania wszystkich efektów wizualnych.

Preview musi reprezentować także usuwanie komponentów i przechodzić ten sam pipeline resolved layoutu/tekstów/instancji co commit. Parity suite powinna porównywać rezultaty silnika, a nie tylko patch i liczbę ghostów.

### A03 — P1: focus i ostatnia akcja nie definiują właściwej intencji

R03/R04: przy włączonej propagacji ostatnia edycja z tej samej strony wygrywa z niezależnym focus B, dopóki historia mieści się w10 s. [pickRequest](../../packages/client/product/src/features/canvas-autocomplete/runtime/session.ts) używa `last.nodeIds`; trigger selection/accepted nie zmienia tego wyboru. [history](../../packages/client/product/src/features/canvas-autocomplete/editHistory/editHistoryBuffer.ts) zapisuje tylko zmienione atrybuty, nie zakończone operacje add/duplicate/move.

Insert umieszcza hole po ostatnim dziecku parenta i nie przekazuje wybranego focusa jako znacznika/field dla modelu. P13: wybranie a lub c w małym rzędzie daje identyczny tekst requestu. Kontekst nie odróżnia więc „kontynuuj ten element” od „wypełnij tę lukę”. Propagacja jest domyślnie wyłączona i ma kontrolę w devtools; jej użyteczność w zwykłej pracy nie jest jeszcze świadomą ofertą produktu.

Potrzebny jawny model lokalnej intencji z focus, zakończoną akcją, parentem, kierunkiem, celem i semantycznym zakresem. Historia jest dowodem pomocniczym. Zmiana niezależnego kontekstu oraz akceptacja rozpoczynają nową intencję.

### A04 — P1: bramka nie kontroluje rytmu, zakresu i trafności

P02: gap90 zamiast20 przechodzi walidację i unanimous vote. P16: losowy wolny prostokąt również wygrywa3/3. L01/L02 pokazują7 nowych elementów zamiast jednego lokalnego kroku; L06 pokazuje nieopisane1/4 propagacji. [validation](../../packages/client/product/src/features/canvas-autocomplete/validation/validateCompletion.ts) sprawdza głównie składnię, operacje, okno, placement i część kolizji. [voting](../../packages/client/product/src/features/canvas-autocomplete/voting/selectWinner.ts) wybiera równy patch, nie semantycznie poprawny rezultat.

Potrzebne invariants zależne od zamiaru: dokładna sekwencja geometryczna, liczba kroków, zakres analogicznych obiektów, zachowanie istniejących danych i dopuszczalne granice kompozycji. Przy niejednoznaczności: brak sugestii. Nie wystarczy podnieść k ani limit tokenów.

### A05 — P1: dopuszczalny patch może łamać design system i edytowalność

P06 dopuszcza nieistniejące źródło instancji; P10 odpięcie obecnego tokenu bez innej intencji; P08/P09 zmiany locked/hidden. Admission nie ma kompletnych warunków referencji, bindings, roles i edytowalności. Relacyjne `canAcceptChild` to cenna ochrona hierarchii, ale nie zastępuje tych kontroli ani właściwej authority na commit.

Trzeba walidować plan względem pełnego dokumentu i aktualnych źródeł, z zachowaniem bindings/overrides jako domyślnym warunkiem. Jeśli celowo zmieniamy relację, musi być to osobna, widoczna intencja. Sam identyczny wygląd nie oznacza równoważnego designu.

### A06 — P2: geometria jest oceniana zbyt uproszczonym modelem

Collision jest dla `add`, oparte na authored AABB i pomijane dla Auto Layout. P04 dopuszcza ustawienie drugiej karty na pierwszej; P05 odrzuca celowy badge overlap. Zadeklarowana w probe rola badge nie jest obecnie fieldem wejścia — to dowód braku sposobu rozróżnienia takich sytuacji, nie powód do wyłączenia kolizji wszędzie.

Constraints, obrót, transform rodzica, wrap, rozmiar tekstu i derived pozycje wymagają oceny na resolved scene. Rolę overlapa i dozwoloną kompozycję należy rozpoznać przed geometrią; tło+tekst i dwie niezależne karty mają inne reguły.

### A07 — P2: ograniczenia reprezentacji odcinają wartościowe następne edycje

Edit pozwala tylko `set`; istniejący Text, move i reorder są niedozwolone. P11 pokazuje `forbidden-op` przy zmianie treści. Region edycji ma limit1500 znaków i dobiera fragment w kolejności warstw. P12 mieści5/30 kart, a nie spójny zakres roli. Limit8 `set` uniemożliwia pełną29-elementową propagację L07. Są to świadome bezpieczne ograniczenia wykonania, ale nie kontrakt produktu umożliwiający te scenariusze.

Potrzebny plan operacji strukturalnych/tekstowych z wyraźnym zakresem i preflight, zamiast bezwarunkowego poszerzania XML-region. Złożoność jednej logicznej karty i30 prostych powiązanych zmian wymaga innych budżetów. Caption powinien komunikować dostępny zakres zanim użytkownik oceni propozycję.

### A08 — P2: zgoda próbek i lenient parsing mogą ukrywać ważne różnice

P03: x360.1 i360.4 głosują razem, bo liczby≥1 są zaokrąglane do jednostki. To rozbieżność z proponowaną tolerancją0,01 authored geometrii, **nie dowód istotnego błędu renderowania**, jeśli silnik dla danej operacji dokumentuje równoważność. Ta sama funkcja dotyczy także innych wartości atrybutów; tolerancje powinny zależeć od ich znaczenia.

P07: duplicate ID jest naprawiany lenient i dopuszczany bez wykorzystania diagnostyki. Naprawa ID może być poprawną polityką; ta próba nie dowodzi zepsucia referencji. Wymagane jest jawne określenie, które naprawy są bezpieczne oraz pełne remapowanie relacji przed admission. Z drugiej strony literalne nazwy/treść i referencje wewnątrz attrs mogą podzielić równoważne semantycznie próbki. Tego ostatniego ryzyka nie zmierzono live.

### A09 — P2: odrzucenie i zwykłe kliknięcia mogą nadal kosztować requesty

[Installer](../../packages/client/product/src/features/canvas-autocomplete/runtime/installAutocomplete.ts) obserwuje pointerdown/up całego okna. Settlement po kliknięciu Inspectora/menu z niezmienionym designem może zaplanować request; canSuggest nie sprawdza focusa input ani blocking overlay, chociaż keyboard handler je chroni. Dismissal usuwa powtórzony patch dopiero po odpowiedzi, więc nie ogranicza kolejnych wywołań dla tej samej odrzuconej intencji.

Kwalifikować trigger zakończoną zmianą istotną dla designu i zapamiętywać kontekst/intencję przed providerem. Potrzebne testy liczby wywołań podczas pisania, menu, pan i powtarzanych kliknięć, także native. Zachować obecne oddawanie klawiszy i preview podczas gestów.

### A10 — P2: budżet, błędy i opóźnienie nie są zarządzane jako całość

Insert zawsze pyta3 próbki i czeka na wszystkie. Rate limiter liczy każdą próbkę, również wydaną przed anulowaniem. Limit30/min poza lokalnym środowiskiem pozwala na10 pełnych insertów/min; szybkie supersede może wydać budżet bez pokazania wyniku. Obecny local limit300/min i client60 s cooldown poprawiają wcześniejszą awarię, lecz nie rozwiązują ekonomii triggerów.

Provider non-2xx rzuca zwykły Error; use case zwykle zamienia go na `finishReason:error` przez HTTP200. Upstream429 nie uruchamia więc transportowego client429 cooldown. Błąd permanentny403/503 może powtarzać się jako idle/no suggestion. Log nie zachowuje kategorii przyczyny błędu slotu. To wnioski z kodu; nowy audyt nie celowo przeciążał providera.

Potrzebne typowane błędy, budżet jednej intencji, przyczyna retry/abstencji oraz pomiar pełnego czasu do użytecznego ghosta. Model nie ma jawnego limitu „jeden lokalny krok”; L01/L02 pokazują, że sam stop po zamknięciu parenta go nie wyznacza.

### A11 — P2: istniejący benchmark może uznać za sukces wynik niewidoczny w produkcie

[measure.ts](../../scripts/canvas-autocomplete/measure.ts) używa12000 tokenów kontekstu wobec runtime6000, ogólnego mock diffu radius i pierwszego dziecka sceny. Ocena pomija nową bramkę `finishReason:length`, mimo komentarza o zgodności z session. Mierzy czas serwera, parser i zwycięzcę, bez oczekiwanego wyniku scenariusza, korekt, cofnięć i przewagi nad Duplicate.

Nowy audit-live stosuje aktualną bramkę length i konkretne oczekiwania, ale nadal ręcznie odtwarza część session i nie jest pełnym testem UI. Docelowo pomiar ma używać wspólnego produktu oceny, wersjonowanego corpus/oracles i rzeczywistych gestów. Oddzielić positive coverage, precision shown, safe rejection oraz czas/oszczędność pracy; nie mieszać ich w jeden „success rate”.

## Co utrzymać i wykorzystać

1. Projection oraz LocalScene preview jako rozdzielenie tymczasowej propozycji i dokumentu; ownership oddaje miejsce innym gestom.
2. Revision/page fencing przy akceptacji, anulowanie odpowiedzi i invalidacja przy nieaktualnym dokumencie.
3. Sprawdzanie placement/parent, zakaz wyjścia z insertion hole, ochrona authored attrs, limity requestu i rejection `length`.
4. Format Crystal przenoszący hierarchię, komponenty i tokeny. Kontekst ma realne informacje o designie; problemem jest ich wykorzystanie i warunki końcowego wyniku.
5. Nazwana akcja oraz działający compound Undo/Redo w R05. Rozszerzyć ją o gwarancję całej logicznej operacji, nie zastępować historią per-node.
6. Zamknięty report payload bez treści designu i istniejące metadane latency/finish. Rozbudować pomiar wartości bez niepotrzebnego przesyłania designu.

## Kolejność doprowadzenia do pożądnego rezultatu

### Etap 1: wierne środowisko `.crystal` i bezpieczna akceptacja

Nadać aktualnej projekcji semantykę wersjonowanego wirtualnego pliku `.crystal`: jedno źródło tekstu i mapowanie node/selection/gesture na miejsce edycji, z jawnie oznaczonymi zakresami pominiętymi przez budżet. Sprawdzić, że FIM prefix/suffix oraz region edit pochodzą z tej samej wersji projektu i z właściwego miejsca. To nie wymaga przeniesienia trwałego storage z `WorkspaceDoc` na tekst.

Równolegle naprawić A01/A02/A05: preflight referencji i uprawnień, spójne wykonanie, usunięcia optional components w preview, parity z resolved solverem. Release gate: awaria dowolnego dziecka/kroku daje zero zmian; preview i commit mają ten sam wynik; jeden Undo/Redo/reload zachowuje cały design system. Nie zaczynać od poprawiania acceptance rate.

### Etap 2: intencja i dokładny lokalny zakres

Pozycja w wirtualnym pliku i ostatnia edycja powinny być podstawowym sygnałem dla FIM/next-edit. Dodatkowe metadane intencji (`continue-pattern`, `propagate-property`, `complete-structure`, focus i scope) mogą pomóc, ale nie zastępują pracy modelu w `.crystal` ani nie wymagają przejścia na osobny język poleceń. Deterministycznie wyznaczać prosty rytm i zakres jako warunki dopuszczenia. Model proponuje dalszy tekst/edycję w `.crystal`; admission sprawdza invariants i milczy przy niepewności. Zmiana kontekstu nie może odtwarzać starej intencji; propozycja ma jasno podać rodzaj i liczbę obiektów.

Pierwszy sensowny zakres produktu: jeden element/złożona karta do sekwencji oraz lokalna propagacja jednej właściwości na jednoznaczne role. Nowe warianty tekstu i duże przebudowy dopiero po bezpiecznej reprezentacji planu. Mały jasno ograniczony scope może być wartościowy; przypadkowy zakres limitu znaków nie jest takim kontraktem.

### Etap 3: płynność i wartość zmierzona w normalnej pracy

Zrobić corpus dodatnich i niejednoznacznych przypadków wszystkich30 scenariuszy, z powtórzeniami i wariantami nested/components/tokens. Następnie web/native przez prawdziwy gest i render, z rzeczywistym providerem w wydzielonym syntetycznym workspace. Porównać liczbę gestów i czas z Duplicate, Auto Layout, zmianą tokenu oraz ręczną lokalną propagacją.

Każdy wynik zapisywać jako: intencja → oczekiwany rezultat → kandydat → przyczyna pokazania/abstencji → resolved preview → accepted result → korekta/undo. Metadane wartości można rejestrować bez treści prywatnego designu. Proponowane cele p95≤1 s i precision shown≥90% pozostają hipotezami z kontraktu, wymagają sprawdzenia. Dodatnie pokrycie raportować osobno, żeby milczenie we wszystkich przypadkach nie wyglądało na wysoką jakość.

### Warunki uznania następnej wersji za gotową do oceny użytkowników

- Zaznaczenie różnych kart lub luki daje różne, poprawnie umieszczone FIM/next-edit w tym samym bieżącym języku projektu. Każdy zakres pominięty dla budżetu jest jawny; akceptacja zachowuje równoważność `WorkspaceDoc` i kanonicznego `.crystal`.
- A01/A02 odtworzenia dają zero częściowych zmian i pełną zgodność preview/commit.
- Błędny gap, brak źródła, utrata bindingu, locked/hidden edit i niezwiązany obiekt zostają odrzucone niezależnie od liczby zgodnych próbek.
- Równy rząd/lista dodają jawnie ograniczony krok; mała propagacja obejmuje komplet wskazanego scope; celowy wyjątek zostaje zachowany.
- Selection/accepted w B nie wraca do A. Odrzucona niezmieniona intencja nie wydaje nowych requestów.
- Text/structural operacje mają określony dozwolony kontrakt; niewspierany scenariusz jest jawnie niewspierany, a nie liczony jako sukces parsera.
- Native i web zachowują gesty oraz skróty; positive coverage, precision, corrections/undo i latency pochodzą z aktualnego runtime.

## Odtworzenie audytu

Uruchamiać z root repo; wyniki `gaps` są wynikiem diagnostyki, nie celowo dodanym failing CI. Runtime script wymaga product tsconfig ze względu na aliasy. Live jest oddzielny i świadomie wysyła **wyłącznie wygenerowane sceny syntetyczne** przez istniejący local login oraz provider. Nigdy nie dołączać do tych skryptów prywatnego eksportu, cookies ani logów użytkownika.

```sh
node --import tsx scripts/canvas-autocomplete/audit.ts --json docs/audits/2026-09-27-canvas-autocomplete-evidence.json
TSX_TSCONFIG_PATH=packages/client/product/tsconfig.json node --import tsx scripts/canvas-autocomplete/audit-runtime.ts --json docs/audits/2026-09-27-canvas-autocomplete-runtime-evidence.json
node --import tsx scripts/canvas-autocomplete/audit-live.ts --live --json docs/audits/2026-09-27-canvas-autocomplete-live-evidence.json
node --import tsx scripts/canvas-autocomplete/audit-live.ts --replay docs/audits/2026-09-27-canvas-autocomplete-live-evidence.json
pnpm --dir packages/client/product exec vitest run __tests__/features/canvas-autocomplete
pnpm --dir apps/server exec vitest run __tests__/features/canvas-autocomplete
```

Repo serwera jest osobnym checkoutem pod `apps/server` → `.private/crystal-server/apps/server`. W obu są wcześniejsze lokalne zmiany. Audyt ocenia aktualny stan z wcześniejszymi poprawkami auth/cooldown/region/stop/length, nie czysty wspólny commit. Public HEAD: `dffd51d0dcdcdc35d08be7940b8e5e1ab4979f0d`; server HEAD: `1ff2759201fd56b0e5b91263e70f8bc720de273f`; Node `v26.9.0`. Te identyfikatory nie obejmują lokalnych zmian.

Nowe trwałe artefakty: ten raport, kontrakt wartości, źródła referencyjne, trzy skrypty i trzy pliki dowodowe JSON. Wynik live ponownie oceniono lokalnie z zachowaniem oryginalnych requestów, odpowiedzi i czasów. Poprawiono oracle tokenów, żeby brak pokazanej propozycji nie był diagnozowany jako utrata bindingu; nie wykonano dodatkowych wywołań providera. Wszystkie trzy skrypty przeszły TypeScript z konfiguracją produktu i wejściami ograniczonymi do skryptów audytu; sprawdzono też formatowanie, komplet30 wierszy scenariuszy i wszystkie względne linki raportu. Nie powstały nowe ticket-y, commit ani PR.
