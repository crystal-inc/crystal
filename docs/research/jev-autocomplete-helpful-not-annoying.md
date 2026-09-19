# Autocomplete na canvasie: pomocny, nie irytujący

Stan: 19 września 2026. Research źródeł pierwotnych: dokumentacja i cookbooki TypeSafe, kod publicznych repozytoriów, artykuły naukowe (pełne teksty PDF), dokumentacja i kod źródłowy edytorów. Bez uruchamiania aplikacji, bez wywołań API Jev, bez zmian w innych plikach. Dokument **rozszerza** istniejące notatki ([eksperyment](../canvas-autocomplete.md), [Jev: interfejs](jev-autocomplete-research.md), [Jev: możliwości kontekstowe](jev-contextual-capabilities.md), [literatura HCI](contextual-canvas-autocomplete-literature.md), [publiczne projekty](jev-public-projects-usage.md)) i nie powtarza ich treści.

**Metoda i poziomy dowodu.** Każde twierdzenie ma znacznik: **[kod]** — przeczytany kod źródłowy; **[dok]** — dokumentacja pierwszej strony; **[paper]** — liczba sprawdzona w pełnym tekście publikacji; **[autor]** — deklaracja autora projektu, nieodtwarzana; **[interp.]** — moja interpretacja dla Crystal. Uwaga metodologiczna: narzędzie streszczające strony dwukrotnie zmyśliło liczby (m.in. podało 25%/12% zamiast 51,5%/22,4% dla pracy o CUPS oraz odwróciło listę typów warstw w Figma AI). Dlatego wszystkie liczby poniżej pochodzą z bezpośredniego odczytu tekstu (PDF → tekst, surowy Markdown/HTML, kod), a nie ze streszczeń. Gdzie to się nie udało, jest to napisane wprost.

## Najważniejsze wnioski

1. **Koszt złej sugestii ponosi użytkownik jako czas weryfikacji, nie jako kliknięcie.** W badaniu 21 programistów weryfikowanie sugestii było najdłuższym stanem sesji (22,4%), a wszystkie stany „obsługi Copilota” razem zajmowały 51,5% czasu. [paper] Ghost na canvasie musi być oceniany jednym spojrzeniem, inaczej „pomoc” staje się nowym zadaniem.
2. **Częstotliwość zabija preferencję szybciej, niż buduje produktywność.** Skrócenie oczekiwania proaktywnego asystenta z 20 s do 5 s obniżyło odsetek osób wolących asystenta z 90% do 47%, mimo że produktywność rosła o 12–18% we wszystkich wariantach. [paper]
3. **Decyzja „czy pokazać” jest osobnym modelem od „co pokazać” i opłaca się.** Retrospektywnie na telemetrii 535 programistów można ukryć 25,3% sugestii z gwarancją, że 94,7% ukrytych byłoby odrzuconych; najważniejsze cechy to pewność modelu, długość sugestii i to, czy poprzednia została przyjęta. [paper] Copilot w produkcji miał filtr kontekstowy z progiem 15% i 11 cechami, w tym poprzednim accept/reject. [kod, inżynieria wsteczna strony trzeciej]
4. **Adaptacyjny backoff ma gotowy, otwarty wzorzec.** VS Code NES mnoży debounce ×1,5 za każde odrzucenie i ×0,8 za akceptację, z zanikiem wykładniczym 10 min i granicami 50–3000 ms; „poziom agresywności” wynika ze ważonego wyniku ostatnich 10 interakcji, a jawne ustawienie użytkownika zawsze wygrywa. [kod]
5. **Moment ma znaczenie mierzalne, i to w edycji diagramów.** Powiadomienia dostarczone na średnich punktach przełomu zadania dawały frustrację 2,6/7 wobec 4,5 natychmiast i 5,5 na drobnych punktach; treść trafna 3,59 wobec ogólnej 4,98. [paper] Drobna granica (koniec pojedynczego gestu) bywa gorsza niż brak zwłoki.
6. **Jev: próg „zwycięzca > none” bez marginesu jest kruchy.** Dokumentacja producenta pokazuje zmienność odpowiedzi między identycznymi wywołaniami (odch. std. ok. 0,01, odpowiedzi 0,43–0,53 przekraczające próg 0,5; zmiana etykiety w 2 z 8 pytań) i zaleca pasmo niepewności 0,30–0,70 dla Noul oraz minimum 0,60 dla Choice. [dok] Obecna polityka Crystal (dowolna przewaga nad `none`) będzie migotać na granicy. [interp.]
7. **`none` to za mało: nazwij powody milczenia.** Niezależny eksperyment pokazuje, że Noul nie odróżnia konfliktu dowodów od ich braku (oba ok. 0,5), a Choice z jawnie nazwanymi opcjami „dowody sprzeczne” i „dowody niewystarczające” rozdziela je; binarny Choice bez opcji ucieczki miał przechył kierunkowy skorelowany ze słowem obecnym w stanie. [autor, szkic nierecenzowany]
8. **Tab jest zajęty.** W Figmie Tab/Shift+Tab to „następne/poprzednie rodzeństwo”. [dok] Zed dokumentuje konflikt Tab z menu uzupełnień i daje tryb `subtle` z modyfikatorem. [dok] Dla projektantów przechodzących z Figmy nasze wiązanie kradnie istniejący nawyk. [interp.]
9. **Dla projektantów działają wąskie funkcje, nie generowanie całości.** NN/g (2025): narzędzia faktycznie przyjęte do codziennej pracy są „zdecydowanie wąskie”; First Draft dawał wyniki generyczne. [autor, organizacja badawcza] Tylko 32% ankietowanych przez Figmę ufa wynikom AI, a 31% projektantów używa AI w rdzeniu pracy projektowej. [autor]
10. **Ryzyko formalne:** Master Customer Agreement TypeSafe zakazuje „publish benchmarks or performance information about the Services”. [dok] Repozytorium Crystal jest publiczne i zawiera pomiary opóźnień i tokenów. Wymaga oceny przez właściciela konta; to nie jest porada prawna.

## 1. Jev: co nowego i jak wycisnąć z niego więcej

### 1.1 Stan dokumentacji (zmiany względem wcześniejszych notatek)

- Model nadal `jev-1.13.0`; `jev-latest` i `jev-preview` wskazują na niego; cena $0,042/M tokenów wejścia, wyjście bezpłatne; 250k tokenów/s i 1200 żądań/min; 64k tokenów na żądanie, 32k na stan plus najdłuższe pytanie. [dok: [Models](https://docs.typesafe.ai/models)] Bez zmian.
- **Język:** angielski jest głównym językiem treningu; inne języki „handled but not equally well”, z zaleceniem testów na własnych danych. [dok: [Models](https://docs.typesafe.ai/models)] Polskie nazwy warstw i teksty w dokumencie użytkownika są więc czynnikiem ryzyka, którego wcześniejsza notatka nie mogła potwierdzić.
- **Dane:** „Jev is not trained on customer requests or responses”; ZDR tylko dla kont enterprise. [dok: [Models](https://docs.typesafe.ai/models), [Legal](https://docs.typesafe.ai/legal)]
- **Brak cache stanu po stronie API.** Strona o stanie nie wspomina o prefiksowym cache, identyfikatorach stanu ani ponownym użyciu. [dok: [State](https://docs.typesafe.ai/concepts/state)] Każde żądanie płaci za pełny stan; oszczędności trzeba robić po swojej stronie.
- SDK JS: 0.5.7 (2026-09-11, pierwsze wydanie), 0.6.0 (2026-09-15, łamiąca zmiana: `Score.criteria` jako uporządkowana sekwencja). [dok: [changelog](https://docs.typesafe.ai/sdk/javascript/changelog)]
- Karta ograniczeń przejrzana 2026-09-17: dziewięć trybów awarii, w tym dosłowne czytanie, liczenie, daty, pośredniość, duży nieistotny stan, treść wroga, sprzeczne instrukcje, **brak niezmienników strukturalnych między formatami pytań**. [dok: [jaggedness](https://docs.typesafe.ai/model-jaggedness/jev-1.13)]
- Nowych prymitywów ani modeli nie znalazłem. Strumieniowania odpowiedzi w dokumentacji nie ma; przy jednym krótkim żądaniu nie miałoby zastosowania. [dok, brak wzmianki]

### 1.2 Techniki z dokumentacji producenta, których jeszcze nie stosujemy w pełni

| Technika | Źródło | Znaczenie dla Crystal [interp.] |
| --- | --- | --- |
| Pytania atomowe: „Break down complex or ill-defined questions into separate questions that each evaluate one property.” | [How to build](https://docs.typesafe.ai/concepts/how-to-build-with-system-one) [dok] | Jeden Choice łączy dziś „który wariant” i „czy teraz”. To wygodne, ale ukrywa przyczynę błędu. Tani dodatek w tym samym żądaniu: osobny Noul „czy użytkownik jest w trakcie innej czynności”, czytany tylko diagnostycznie. |
| Kryteria kontrastowe: co należy do opcji, co do sąsiedniej, przykłady; **te same nazwy pól we wszystkich opcjach**. | jw. [dok] | Opisy operacji w katalogu powinny mieć stały schemat (`target`, `property`, `before`, `after`, `evidence`, `scope`). |
| Odwołania ścieżką w backtickach do zagnieżdżonej wartości stanu, np. `` `support.tickets[0].message` ``. | jw. [dok] | Zamiast powtarzać dowody w opcji, wskazywać `` `scene.references[3]` ``. Mniej tokenów; producent zaleca to tam, gdzie usuwa niejednoznaczność. |
| Minimalny stan: „Include only the context relevant to the current questions… avoid distractions and context rot.” | jw.; [jaggedness](https://docs.typesafe.ai/model-jaggedness/jev-1.13) [dok] | 30k tokenów na scenę kart to dużo. Filtr po stronie kodu przed wysyłką jest zaleceniem producenta, nie optymalizacją kosztu. |
| Pasmo niepewności Noul 0,30–0,70 i minimum Choice 0,60. | [Noul consistency](https://docs.typesafe.ai/cookbooks/consistency_noul_cookbook), [Choice consistency](https://docs.typesafe.ai/cookbooks/consistency_choice_cookbook) [dok] | Z progiem 0,60 zgodność etykiet między powtórzeniami rosła z 90,8% do 99,2% przy automatycznej decyzji w 74,2% odpowiedzi. Dla ghosta: histereza zamiast ostrego progu. |
| Progi zależne od stawki: podłoga 0,6; operacja wysokiej stawki > 0,85, inaczej potwierdzenie. | [Confidence routing](https://docs.typesafe.ai/patterns/confidence-routing) [dok] | Zmiana radiusa jednego elementu i wstawienie 128 węzłów nie powinny mieć wspólnego progu. |
| Degradacja zamiast milczenia: przy confidence < 0,9 raportuj poziom ogólniejszy. 60 dokumentów, Jev 1.12: pewna połowa trafna w 90%, niepewna w 40%; zgłoszona poziom wyżej 70%; 39/60 → 48/60 użytecznych odpowiedzi. | [Classification using confidence](https://docs.typesafe.ai/cookbooks/classification_using_confidence) [dok] | Odpowiednik: przy średniej pewności nie ghost, tylko dyskretny wskaźnik „jest propozycja” albo propozycja rodziny („dopasuj do kart”) bez konkretnego wariantu. |
| Beam zamiast zachłannego zejścia w hierarchii; ścieżki beamu jako równoległe pytania; ocena ścieżki średnią geometryczną. Beam K=3: 4/4, zachłannie 2/4 (cztery hierarchie, Jev 1.12). | [Hierarchical classification](https://docs.typesafe.ai/cookbooks/hierarchical_classification) [dok] | Rola elementu → rodzina operacji → wariant można rozwiązać w jednym żądaniu dla kilku ról naraz, bez drugiego round tripu. Próba mała. |
| Batch 13 pytań: 0,27 s wobec 2,71 s sekwencyjnie; koszt 12,2× niższy, bo dokument dominuje w każdym żądaniu (Jev 1.12, pomiar producenta). | [Parallel questions](https://docs.typesafe.ai/cookbooks/parallel_questions) [dok] | Potwierdza architekturę jednego żądania. |
| Kaskada: tani model → weryfikacja Noul per pole (próg 0,7) → drogi model tylko dla oflagowanych. | [SDE cascade](https://docs.typesafe.ai/cookbooks/sde_cascade) [dok] | Odwrócenie ról możliwe dla Crystal: Jev jako bramka przed droższym generatorem (np. tekstu), nie odwrotnie. |
| Stałe (pytania i progi) w jednym miejscu, do przeglądu przez człowieka. | [Agent skill](https://docs.typesafe.ai/agent-skill) [dok] | Jeden moduł z instrukcjami i progami ułatwia audyt polityki wyświetlania. |

### 1.3 Nowe publiczne projekty istotne dla naszej architektury

Od poprzedniej notatki (18.09) wyszukiwarka GitHuba zwraca kilkadziesiąt repozytoriów; większość to klienci SDK, listy „awesome” i dema. Przeczytałem README (nie kod) poniższych; liczby gwiazdek pominięte celowo.

- **[jev-drone](https://github.com/RomanSlack/jev-drone)** — Jev jako warstwa taktyczna ok. 2,5 Hz nad kodem 50/500 Hz. Trzy wzorce do przeniesienia: (a) „Code decides *when* to ask” — na otwartym korytarzu wywołania nie ma; (b) **odcisk sceny**: niezmieniona sytuacja używa poprzedniego osądu; (c) **kod trzyma weto**: Jev może zaproponować `climb`, kod odmawia, gdy zmierzona krawędź przekracza pułap. Ablacja autora: bez Jev dron utyka na tej samej przeszkodzie, z Jev przechodzi tor; 80 wywołań na 65 s. [autor]
- **[typesafe-mario](https://github.com/fhshaik/typesafe-mario)** — stan jako obiektowy JSON pogrupowany znaczeniowo; arytmetyka czasu w kodzie, a do modelu trafia gotowy typowany fakt (`jump_must_start_this_decision`); w jednym żądaniu Choice (akcja), Noul (czy skok teraz) i Score (zagrożenie do wizualizacji); każdy krok logowany do JSONL z pełnym rozkładem. [autor] Odpowiednik dla nas: `gap_matches_row: true`, `radius_was_explicitly_edited: true` zamiast surowych liczb.
- **[pi-jev](https://github.com/y0usaf/pi-jev)** — bramka narzędzi agenta. Przenaszalne zasady operacyjne: **tryb shadow domyślnie** (werdykt widoczny, nic nie blokuje), **każda ścieżka błędu fail-open**, błędy raportowane najwyżej raz na minutę, identyczne wejście oceniane raz na `cacheSeconds` (120), wspólne żądanie dla równoległych wywołań, jawna sekcja „What leaves the machine” z limitami znaków, progi per pytanie w jednym pliku konfiguracyjnym. [autor]
- **[jevcal](https://github.com/abhixhek/jevcal)** — kalibracja progów na własnych danych: progi wybierane na jednej połowie i sprawdzane na drugiej, tryb `--conservative` (dolna granica 95%), lint sformułowań pod znane słabości modelu, `check` w CI wykrywający dryf po zmianie wersji pod aliasem `jev-latest`. README świadomie nie zawiera liczb o Jev, powołując się na ograniczenie w umowie. [autor] Wniosek praktyczny: **przypiąć `jev-1.13.0`, nie alias**, i mieć tani test dryfu.
- **[jev-typed-evaluation-collapse](https://github.com/mleyvaz/jev-typed-evaluation-collapse)** — szkic notatki terenowej (v0.3, nierecenzowany, mała próba). Noul: konflikt 0,50–0,57 i ignorancja 0,46–0,48 w jednym paśmie; Choice z opcjami „evidencia en conflicto”/„evidencia insuficiente” rozdziela przypadki; binarny Choice bez opcji ucieczki dawał przechył 0,67–0,85 ku etykiecie, której słowo występowało w stanie. [autor]

**Wnioski dla katalogu operacji [interp.]:**

1. Zastąpić pojedyncze `none` trzema nazwanymi opcjami milczenia: `none_insufficient_evidence` (brak wzorca), `none_conflicting_conventions` (dwie równoprawne konwencje), `none_user_busy_elsewhere` (wzorzec jest, moment zły). Decyzja wyświetlania ta sama, ale log mówi, *dlaczego* system milczał, a każda z przyczyn ma inną naprawę (więcej kontekstu, lista opcji na żądanie, późniejsza próba).
2. Uwaga na przechył leksykalny: nazwa opcji występująca dosłownie w stanie (np. opcja `shadow`, a w stanie wiele razy „shadow”) może przyciągać masę. Neutralne identyfikatory opcji plus opis.
3. Odcisk sceny + rodzina operacji jako klucz lokalnego cache decyzji, z unieważnieniem na zmianę dowodów. Dokumentacja nie daje cache po stronie API, więc to jedyna droga do tańszych powtórzeń.
4. Histereza: pokazać przy `p(zwycięzca) − p(none) ≥ m_on`, utrzymać do `≤ m_off`. Wartości do wyznaczenia na własnych sesjach, nie z dokumentacji.

## 2. Dlaczego sugestie inline irytują i co z tym robią inni

### 2.1 Dowody ilościowe

- **CUPS / „Reading Between the Lines”** (CHI 2024, 21 programistów, retrospektywne etykietowanie): weryfikacja sugestii 22,4% czasu sesji (najdłuższy stan, w pierwszej trójce u 14 z 21 osób); stany specyficzne dla Copilota łącznie 51,5%; oczekiwanie na sugestię 4,2%; odroczenie myślenia przechodzi w weryfikację z prawdopodobieństwem 0,54 („deference incurs verification”). [paper: [arXiv 2210.14306](https://arxiv.org/abs/2210.14306)]
- **„When to Show a Suggestion?” (CDHF)**, 535 programistów, telemetria z akceptacją 21,4%: model akceptacji AUC 0,780 (0,795 z personalizacją; 0,631 bez cech samej sugestii), ECE 0,10; ukrycie 25,3% sugestii przy 94,7% trafności ukrycia i uniknięcie generowania 12,9%; bez ograniczeń opóźnienia 52,9% przy 91,3%. Dwie najważniejsze cechy: pewność modelu sugestii i jej długość (same dają AUROC 0,71), dalej m.in. czy ostatnia sugestia została przyjęta. Autorzy ostrzegają przed prawem Goodharta i przed rankingiem po prawdopodobieństwie akceptacji, który premiuje krótkie sugestie. [paper: [arXiv 2306.04930](https://arxiv.org/abs/2306.04930)]
- **Acceptance rate** najlepiej przewiduje *odczuwaną* produktywność użytkowników Copilota, lepiej niż trwałość kodu. [paper, abstrakt: [arXiv 2205.06537](https://arxiv.org/abs/2205.06537)] Razem z poprzednim punktem: metryka użyteczna i łatwa do zepsucia.
- **Tryby akceleracji i eksploracji** (20 uczestników): w akceleracji użytkownik wie, co zrobić, i chce to zrobić szybciej; w eksploracji nie wie i przegląda opcje. [paper, abstrakt: [arXiv 2206.15000](https://arxiv.org/abs/2206.15000)] Ghost inline służy akceleracji; eksploracji służy jawnie wywołana lista.
- **„Need Help?”** (CHI 2025): proaktywny asystent +12–18% ukończonych zadań; preferencja wobec wersji nieproaktywnej 90% (Suggest), 80% (Suggest+Preview), **47% (Persistent Suggest: czekanie 5 s zamiast 20 s)**, różnice istotne (p = 0,005 i 0,03); uczestnicy opisywali wariant częsty jako „distracting” i „annoying”. [paper: [arXiv 2410.04596](https://arxiv.org/abs/2410.04596)]
- **Codellaborator** (CHI 2025, N=18): 398 proaktywnych interwencji — 53,3% angażujących, 12,1% zakłócających, 34,7% zignorowanych. Najskuteczniejsza zasada: interwencja na granicy podzadania; wyjątek: „ukończono blok kodu” odpalało za często i ok. 50% sygnałów ignorowano. Sygnały niejawne (komentarz, zaznaczenie zakresu) dawały wiele fałszywych alarmów. Zakłócenia skupiały się w fazie implementacji (32,7% zakłóceń), prawie nie występowały przy debugowaniu i refaktoryzacji. Progi bezczynności 30 s i zaznaczenia 15 s rosły o tę samą wartość po każdym zignorowaniu; akcja użytkownika anulowała oczekujące działania AI. [paper: [arXiv 2502.18658](https://arxiv.org/abs/2502.18658)]
- **Iqbal i Bailey** (CHI 2008, 16 użytkowników, w tym edycja diagramów): dostarczanie na punktach przełomu obniża frustrację i czas reakcji kosztem średniego odroczenia poniżej 1,5 min; w edycji diagramów frustracja 2,6 (Medium), 3,6 (Coarse), 4,5 (natychmiast), 5,5 (Fine); treść trafna 3,59, ogólna 4,98. [paper: [PDF](https://interruptions.net/literature/Iqbal-CHI08.pdf)]
- **Smart Compose**: wymóg p90 opóźnienia poniżej 60 ms; pokazywana tylko najlepsza sugestia i tylko gdy model jest „confident”; próg pewności ustawiany z docelowego pokrycia, osobno per język. [paper: [arXiv 1906.00080](https://arxiv.org/abs/1906.00080)]
- **Granice czasu reakcji**: 0,1 s natychmiastowość, 1,0 s nieprzerwany tok myśli, 10 s uwaga. [autor: [NN/g](https://www.nngroup.com/articles/response-times-3-important-limits/)] Nasze 0,3–1,6 s mieści się pod drugą granicą, ale nie pod pierwszą: ghost nie może wyglądać jak reakcja na gest, tylko jak propozycja po geście.
- **Clippy**: zespół Office nałożył na bayesowskie wnioskowanie Lumière „relatively simple rule-based system”, który wysuwał agenta z poradami; Horvitz pisze, że obawiali się rozpraszania i liczyli na powrót do podejścia bayesowskiego „coupled with designs… employing nonmodal windows that do not require dismissal when they are not used”. [autor: [Horvitz](http://erichorvitz.com/lum.htm)] Dwie lekcje: progi z kosztem uwagi oraz prezentacja, której nie trzeba zamykać.

### 2.2 Mechanizmy produkcyjne zweryfikowane w kodzie lub dokumentacji

- **VS Code NES, `userInteractionMonitor.ts`** (repo `microsoft/vscode-copilot-chat`, commit `5863f5a`). [kod]
  - Trzy zdarzenia: `accepted`, `rejected`, `ignored`. Zignorowanie **nie wpływa** na timing; domyślnie nie wchodzi też do wyniku (`includeIgnored: false`).
  - Debounce: mnożnik ×1,5 za odrzucenie, ×0,8 za akceptację, zanik `exp(−t / 10 min)`, zdarzenia starsze niż 10 min pomijane, wynik w granicach 50–3000 ms.
  - „User happiness score”: okno 10 ostatnich interakcji (30 przechowywanych), wagi rosnące z aktualnością, accept = 1, reject = 0, wynik ściągany do 0,5 proporcjonalnie do `liczba/10`; ≥ 0,7 → agresywność wysoka, ≥ 0,4 → średnia, niżej → niska.
  - Jawne ustawienie użytkownika ma pierwszeństwo przed wynikiem adaptacyjnym; po akceptacji pomijane jest minimalne opóźnienie odpowiedzi.
  - `RejectionCollector`: odrzucone edycje są pamiętane per dokument (LRU 20) i śledzone przez kolejne zmiany, żeby nie wracały.
- **VS Code, ustawienia i UI.** [dok: [inline suggestions](https://code.visualstudio.com/docs/editing/ai-powered-suggestions), [v1.102](https://code.visualstudio.com/updates/v1_102), [v1.106](https://code.visualstudio.com/updates/v1_106), [v1.110](https://code.visualstudio.com/updates/v1_110)]
  - Snooze z paska stanu i z ikony w gutterze, przyrost po 5 minut, polecenie z argumentem czasu do własnego skrótu.
  - Strzałka w gutterze pokazuje, *gdzie* jest sugestia; `editor.inlineSuggest.edits.showCollapsed` pokazuje zmianę dopiero po Tab-nawigacji lub hoverze.
  - `editor.inlineSuggest.minShowDelay` (domyślnie 0), `github.copilot.enable` per język, częściowa akceptacja słowo/linia.
  - Od v1.110 opcja **eagerness** w menu paska stanu: „more suggestions that might be less relevant, or fewer suggestions that are more likely to be useful”; początkowo wpływa głównie na timing.
- **Zed.** [dok: [edit-prediction.md](https://github.com/zed-industries/zed/blob/main/docs/src/ai/edit-prediction.md)]
  - Tryb `eager` (domyślny) albo `subtle` (sugestia widoczna dopiero przy przytrzymaniu modyfikatora, domyślnie `alt`).
  - `alt-tab` akceptuje zawsze; `tab` tylko w `eager` i nie wtedy, gdy otwarte jest menu uzupełnień; osobne przykłady „zawsze Tab” i „nigdy Tab”.
  - Debounce per dostawca (Copilot 75 ms, Codestral 150 ms, Zed 0 ms), jawne wywołanie omija debounce.
  - Wyłączanie: `show_edit_predictions: false` globalnie lub per język, `disabled_globs` per ścieżka, `provider: "none"` całkowicie.
- **Cursor Tab**: Tab akceptuje, Esc lub dalsze pisanie odrzuca, Cmd/Ctrl+→ akceptuje słowo; ze wskaźnika w pasku stanu: snooze na wybrany czas, wyłączenie globalne, wyłączenie per rozszerzenie pliku; skrót akceptacji do przemapowania. [dok przez streszczenie, nie surowy tekst: [Cursor docs](https://cursor.com/docs/tab/overview)]
- **JetBrains Full Line**: model lokalny, kod nie opuszcza urządzenia; Tab całość, Ctrl+→ słowo, End linia; „smart filtering to avoid showing suggestions that tend to be canceled explicitly or deleted right after they were accepted”; kontrole poprawności per język, żeby nie sugerować nieistniejących symboli. [dok: [JetBrains](https://www.jetbrains.com/help/idea/full-line-code-completion.html)]
- **Copilot (2022), inżynieria wsteczna**: filtr kontekstowy z progiem 15%, regresja logistyczna na 11 cechach (język, poprzedni accept/reject i czas od niego, długość ostatniej linii, ostatni znak); telemetria sprawdza po 15 s, 30 s, 2, 5 i 10 min, czy wstawiony tekst nadal jest w kodzie. [kod, analiza strony trzeciej, stan historyczny: [copilot-explorer](https://thakkarparth007.github.io/copilot-explorer/posts/copilot-internals.html)]
- **Wytyczne**: G3 czas usług wg kontekstu, G8 sprawne odrzucenie, G9 sprawna korekta, G10 zawężenie usługi przy wątpliwości, G13 nauka z zachowania, G14 ostrożna adaptacja, G17 globalne kontrole. [paper: [Amershi i in.](https://www.microsoft.com/en-us/research/wp-content/uploads/2019/01/Guidelines-for-Human-AI-Interaction-camera-ready.pdf)] PAIR: koszty fałszywych alarmów i pominięć rzadko są równe; użytkownik ma móc wyzerować personalizację i wykonać zadanie zwykłą drogą. [dok przez streszczenie: [PAIR](https://pair.withgoogle.com/chapter/feedback-controls/)]
- **PBD**: „Detect failure and fail gracefully”, „Make it easy to correct the system”, „Enable partial automation”, „Consider the bottom-line value of automation” — koszt wywołania, nauczenia i nadzoru musi być mniejszy niż zysk. [paper: [Lau 2009](https://ojs.aaai.org/aimagazine/index.php/aimagazine/article/view/2262)]

### 2.3 Reguły dla nieirytującego autocomplete na canvasie

Każda reguła ma precedens powyżej; wartości liczbowe to punkty startowe z cudzych domen, nie zmierzone optimum dla Crystal. [interp.]

**Kiedy pokazywać**

1. Tylko po zakończonym geście i tylko na granicy podzadania: ukończenie kompozytu (kontener z dziećmi, powrót do narzędzia Move, zmiana zaznaczenia po serii edycji), nie każde puszczenie myszy. Granica drobna była w edycji diagramów gorsza niż natychmiastowa (5,5 wobec 4,5).
2. Nigdy w trakcie przeciągania, edycji tekstu, otwartego pola właściwości lub menu. Akcja użytkownika anuluje żądanie w locie.
3. Najwyżej jedna automatyczna próba na granicę. Bez ponawiania co N sekund: 20 s → 5 s zmniejszyło preferencję z 90% do 47%.
4. Kod decyduje, *czy* pytać: brak wzorca referencyjnego, pusty dokument, niezmieniony odcisk sceny → brak żądania.

**Kiedy milczeć**

5. Histereza zamiast progu punktowego; pasmo niepewności traktować jak `none`. Punkt startowy z dokumentacji producenta: Choice < 0,60 i Noul 0,30–0,70 to „uncertain”.
6. Próg rośnie z zasięgiem zmiany: jedna właściwość < wiele celów < wstawienie poddrzewa < cokolwiek poza widokiem. Punkt startowy 0,6 / 0,85 z wzorca confidence routing.
7. Przy średniej pewności degradować, nie milczeć: wskaźnik dostępności sugestii bez ghosta, albo propozycja na żądanie.
8. Koszt weryfikacji jest kosztem sugestii: długość/rozmiar sugestii był drugą najważniejszą cechą przewidującą odrzucenie. Duże poddrzewa domyślnie zwinięte do obrysu z etykietą źródła.
9. Własne, jawne wartości użytkownika i odrzucone operacje nie wracają (już jest; precedens: `RejectionCollector`, Figma AI zmienia tylko warstwy z domyślną nazwą).

**Adaptacja**

10. Rozróżniać cztery zdarzenia: akceptacja, jawne odrzucenie (Esc), zignorowanie, akceptacja z szybkim cofnięciem lub korektą. Zignorowanie nie karze timingu (VS Code); szybkie cofnięcie karze najmocniej (JetBrains filtruje sugestie „deleted right after they were accepted”; Copilot mierzył przetrwanie po 15 s–10 min).
11. Backoff po odrzuceniu z zanikiem w czasie, z górną granicą, per rodzina operacji: start ×1,5 / ×0,8, zanik 10 min, maks. 3 s. Po trzech odrzuceniach tej samej rodziny w sesji rodzina przechodzi w tryb „tylko na żądanie” do końca strony (propozycja, bez precedensu liczbowego).
12. Adaptować ostrożnie i widocznie (G14, G18): poziom aktywności pokazany w kontrolce, zmiana odwracalna, jawne ustawienie użytkownika zawsze ponad adaptacją.
13. Nie optymalizować acceptance rate wprost. Raportować razem: akceptacje utrzymane po 30 s i 5 min, cofnięcia, odsetek sugestii zignorowanych, sugestie na minutę aktywnej pracy.

**Prezentacja**

14. Niemodalnie, bez konieczności zamykania: ghost znika sam przy kolejnej akcji. Żadnych dialogów ani toastów.
15. Pokazać, *gdzie* i *skąd*: etykieta źródła („jak pozostałe karty w tej sekcji”) i wskaźnik kierunku dla celu poza widokiem; nigdy akceptacja zmian niewidocznych na ekranie.
16. Częściowa akceptacja jako norma (słowo/linia w edytorach): Tab bierze jedną operację, kolejka jest jawna. To już jest; brakuje odrzucenia pojedynczej pozycji kolejki bez gubienia reszty.
17. Snooze jednym ruchem z miejsca, w którym sugestia się pojawia (precedens: gutter w VS Code), z czasem do wyboru.
18. Fail-open i cisza przy błędach: timeout, 429 lub błędna odpowiedź nie pokazują niczego i nie spowalniają edytora; komunikat o błędzie najwyżej raz na minutę (pi-jev).

## 3. Jak pracuje projektant i co da się zautomatyzować

### 3.1 Co mówią źródła

- Figma, wprowadzając Smart Selection, opisała eksplorację układu jako pracę z „repetitive tasks… This tedious work can take up a huge amount of time” i nazwała ją „monkey work”. [autor: [Figma blog](https://www.figma.com/blog/introducing-smart-selection/)] Smart Selection działa na zaznaczeniu ≥ 3 równo rozmieszczonych elementów; Tidy Up doprowadza bałagan do tego stanu. [dok, przez wyszukiwarkę: [Figma help](https://help.figma.com/hc/en-us/articles/360040450233-Arrange-layers-with-Smart-selection)] Sketch ma odpowiednik: Smart Distribute z uchwytem odstępu i zamianą miejsc. [dok, przez wyszukiwarkę: [Sketch](https://www.sketch.com/docs/designing/layer-basics/aligning-layers/)]
- **Figma AI „Rename layers”** używa zawartości, położenia i relacji do innych zaznaczonych warstw; **zmienia tylko warstwy z domyślną nazwą**, zachowuje nazwy nadane przez użytkownika, pomija warstwy w instancjach; zablokowanie lub ukrycie warstwy wyłącza ją z operacji. [dok: [Figma help](https://help.figma.com/hc/en-us/articles/24004711129879-Rename-layers-with-AI)] To najczystszy istniejący precedens reguły „nie ruszaj tego, co autor ustawił świadomie”.
- **Make Designs → First Draft**: funkcję wyłączono po tym, jak wynik dla aplikacji pogodowej przypominał aplikację Apple; przyczyną były zasoby w bazowym design systemie. [autor: [Figma](https://www.figma.com/blog/inside-figma-a-retrospective-on-make-designs/)] Wróciła z wyborem jednej z czterech bibliotek, od lo-fi do hi-fi. [autor: [Figma](https://www.figma.com/blog/figma-ai-first-draft/)] Lekcja dla insercji poddrzew: kopiowany szablon ma jawne pochodzenie w *tym* dokumencie.
- **NN/g (9.05.2025)**: najbardziej pomocne narzędzia, faktycznie przyjęte do codziennej pracy, są „decidedly narrow”; wąskie narzędzia „automating repetitive tasks with targeted suggestions based on strong pattern recognition”; generowanie całych projektów nie spełnia oczekiwań. [autor: [NN/g](https://www.nngroup.com/articles/ai-design-tools-update-2/)]
- **Ankiety Figmy** (deklaracje respondentów, dobór próby przez dostawcę): 78% zgadza się, że AI znacząco zwiększa efektywność, 32% może polegać na wynikach; 31% projektantów używa AI w rdzeniu pracy projektowej wobec 59% deweloperów w swoim; 54% projektantów widzi poprawę jakości. [autor: [raport 2025](https://www.figma.com/blog/figma-2025-ai-report-perspectives/)] W 2026: 76% respondentów wykonuje co najmniej połowę pracy na canvasie. [autor: [raport 2026](https://www.figma.com/blog/2026-ai-report/)]
- **Wywiady z projektantami**: doświadczeni projektanci widzą rolę GenAI jako asystującą, cenią sprawczość i przyjemność z pracy, chcą być decydentami (20 osób). [paper, abstrakt: [Li i in., CHI 2024](https://arxiv.org/abs/2309.15237)] Cenią narzędzia dające „greater control over ideation” (19 osób). [paper, abstrakt: [Khan i in., CHI 2025](https://arxiv.org/abs/2501.18778)]
- **Pierwowzory autocomplete poza kodem**: Excel Flash Fill „automatically fills your data when it senses a pattern”, pokazuje podgląd, Enter akceptuje, Ctrl+E wywołuje ręcznie, funkcję można wyłączyć. [dok: [Microsoft](https://support.microsoft.com/en-us/office/using-flash-fill-in-excel-3f9bcf1e-db93-4890-94a0-1578341f73f7)] Illustrator „Transform Again” (Cmd+D): strona Adobe zwróciła 403, **nie cytuję z pamięci**.
- **Modele uzupełniania layoutu**: LayoutTransformer (ICCV 2021) generuje i rozszerza układy; LayoutDM (CVPR 2023) generuje układy z ograniczeniami przez dyskretną dyfuzję. [paper, abstrakty: [2006.14615](https://arxiv.org/abs/2006.14615), [2303.08137](https://arxiv.org/abs/2303.08137)] Przewidują *ramki elementów* w zbiorach typu RICO, nie *następną czynność* w sesji; żaden nie raportuje badań z projektantami w trakcie pracy. Wcześniejsza notatka pokazuje, że przy układach referencyjnych najbliższy sąsiad wygrywał z GNN i Transformerem.
- Rozróżnienie PAIR: automatyzować zadania nieprzyjemne, gdzie wykonawcy zgadzają się co do „poprawnego” wyniku; wspomagać tam, gdzie ludzie lubią pracę albo nie ma zgody. [dok przez streszczenie: [PAIR](https://pair.withgoogle.com/chapter/user-needs/)] Spójność odstępów należy do pierwszej grupy, wybór stylu karty do drugiej.

### 3.2 Taksonomia mikrozadań

Oceny W/Ś/N (wysoka/średnia/niska) to **moja interpretacja**; nie znalazłem otwartych danych o częstości czynności w narzędziach projektowych. Priorytet = częstość × przewidywalność ÷ koszt błędu. „Koszt błędu” oznacza koszt *fałszywej sugestii* (rozproszenie plus ryzyko przyjęcia złej zmiany).

| # | Mikrozadanie | Częstość | Przewidywalność | Koszt błędu | Co rozstrzyga Jev | Co liczy kod |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Kontynuacja serii (kolejny kafel, wiersz) | W | W | N | Choice: kontynuować / dość / `none_*` | pozycja, kolizje, granice ramki |
| 2 | Wyrównanie odstępu do istniejącego rytmu | W | W | N | Choice: który rytm jest wzorcem | odstępy, kandydaci, snap |
| 3 | Propagacja świeżej edycji na odpowiedniki | W | Ś | Ś | Choice zakresu: nikt / rodzeństwo / rodzina ról na stronie | lista kandydatów, wartości chronione |
| 4 | Dopasowanie stylu nowego elementu do rodziny ról (radius, fill, efekt, typografia) | W | Ś | Ś | Choice rodziny referencyjnej; osobny Choice roli (diagnostycznie, cache) | wartości, tokeny, bindingi |
| 5 | Wyrównanie krawędzi lub środka względem sąsiada albo rodzica | W | Ś | N | Choice relacji spośród policzonych | geometria relacji |
| 6 | Uzupełnienie brakującego dziecka w częściowo zbudowanym kontenerze | Ś | Ś | Ś | Choice: które dziecko, wewnątrz czy obok | dopasowanie struktury, insety |
| 7 | Zastąpienie literału istniejącym tokenem o tej samej wartości | Ś | W | N | Noul per kandydat: czy semantyka tokenu pasuje do roli | równość wartości, zgodność typów |
| 8 | Nazwanie warstw z domyślną nazwą | W | Ś | N | Choice z zamkniętego słownika nazw *z dokumentu* (Jev nie generuje tekstu) | wykrycie nazw domyślnych |
| 9 | Zamiana powtarzalnej grupy na instancję istniejącego komponentu | Ś | Ś | W | Noul: ta sama funkcja co komponent X; Choice wariantu | dopasowanie struktury, nadpisania |
| 10 | Wypełnienie treścią (teksty, obrazy) | W | N | Ś | tylko wybór z zamkniętej puli treści; generowanie wymaga innego modelu | — |
| 11 | Zmiana rozmiaru serii (wsadowo) | Ś | W | Ś | jak #3 | proporcje, ograniczenia |
| 12 | Konwersja ręcznego układu na Auto Layout | Ś | Ś | W | Choice kierunku i grupowania spośród policzonych hipotez | hipotezy grupowania |
| 13 | „Lint”: odstępstwo od konwencji w gotowym elemencie | Ś | Ś | W (nagabywanie) | Noul: celowy wyjątek? | wykrycie odstępstwa |
| 14 | Eksploracja wariantów (duplikuj i zmieniaj) | W | N | W | rozpoznanie epizodu eksploracji → **milczenie** | — |

Wnioski [interp.]:

- Wiersze 1–5 to rdzeń: częste, o niskiej stawce, z wzorcem w dokumencie. Wiersze 3 i 4 już istnieją w eksperymencie; wiersz 7 (tokeny) jest tani i dobrze pasuje do modelu zamkniętego wyboru, bo kandydaci są policzalni, a decyzja czysto semantyczna.
- Wiersz 13 jest pułapką. To linter, nie autocomplete; wcześniejsza notatka ostrzega przed tym wprost. Powinien żyć w panelu wywoływanym jawnie, z własnym przełącznikiem, nigdy jako ghost.
- Wiersz 14: najcenniejsza decyzja Jev to czasem rozpoznanie, że użytkownik eksploruje. Dwa tryby Barke i in. sugerują, że w eksploracji ghost przeszkadza, a lista alternatyw na żądanie pomaga.
- Wiersz 8 wymaga zamkniętego słownika; bez niego to zadanie dla modelu generatywnego, a Jev może być najwyżej bramką „czy ta nazwa pasuje”.

## 4. Ustawienia: propozycja z precedensami

Zasada nadrzędna: mało ustawień widocznych, reszta pod „Zaawansowane”; każde jawne ustawienie wygrywa z adaptacją (tak robi VS Code). [interp.]

| Ustawienie | Propozycja dla Crystal | Precedens |
| --- | --- | --- |
| Włącznik główny i dostawca | Off / Local / Jev (już jest) | Zed `provider: "none"`; Gmail „Writing suggestions on/off” |
| Tryb wyzwalania | Automatyczny · Tylko na żądanie (Suggest i skrót) · Dyskretny (wskaźnik; ghost po przytrzymaniu modyfikatora) | Zed `eager`/`subtle`; VS Code `showCollapsed`; Flash Fill Ctrl+E |
| Aktywność (eagerness) | Mniej, pewniejsze ↔ Więcej; domyślnie adaptacyjna | VS Code v1.110 eagerness; agresywność low/medium/high w kodzie |
| Opóźnienie pokazania | liczba ms, domyślnie 0 ponad ustalenie gestu | VS Code `minShowDelay`; Zed `prediction_debounce` |
| Snooze | 5 / 15 / 60 min / do końca sesji; z kontrolki przy sugestii i ze skrótu | VS Code snooze (pasek stanu, gutter, polecenie z argumentem); Cursor snooze |
| Przełączniki rodzin | Styl · Odstępy i wyrównanie · Propagacja edycji · Insercje · Serie · Tokeny | VS Code `nextEditSuggestions.fixes`, `allowWhitespaceOnlyChanges`; pi-jev progi per pytanie |
| Zakres | Wyłącz dla tej strony / tego pliku; „nie sugeruj dla tej warstwy i potomków” | Zed `disabled_globs`, per język; Cursor per rozszerzenie; Figma: blokada/ukrycie wyłącza z AI |
| Zasięg sugestii | Tylko zaznaczenie · Zaznaczenie i rodzeństwo · Cała strona | VS Code `nextEditSuggestions.extendedRange` |
| Skróty | Akceptuj, akceptuj kolejkę, odrzuć, następna/poprzednia alternatywa — wszystkie przemapowalne; alternatywne wiązanie bez Tab w zestawie | Zed (osobne recepty „zawsze Tab” / „nigdy Tab”, `alt-tab`, `alt-l`); Cursor przemapowanie |
| Dane wysyłane do dostawcy | Sekcja „co opuszcza urządzenie”; przełączniki: teksty warstw, nazwy warstw, historia czynności; limit znaków | pi-jev „What leaves the machine”; JetBrains model lokalny; Figma: osobny przełącznik treningu na treści, niezależny od dostępu do funkcji |
| Pamięć i adaptacja | „Wyczyść pamięć sugestii dla tego pliku”; adaptacja wł./wył. | PAIR (reset do wersji niespersonalizowanej); Gmail „Personalization on/off”; G17 |
| Wyjaśnienie | Etykieta źródła zawsze; wynik modelu tylko w trybie deweloperskim | G11 w wytycznych Amershi i in.; obecny hover z udziałem Choice |
| Dostępność | Ghost nie tylko kolorem (obrys, etykieta); ogłoszenie dla czytników ekranu z opisem zmiany; respektowanie „reduce motion”; pełna obsługa z klawiatury | brak bezpośredniego precedensu w sprawdzonych źródłach — propozycja własna |

**Konflikt Tab.** Figma wiąże Tab z „Select Next Sibling”, Shift+Tab z poprzednim. [dok: [Figma help](https://help.figma.com/hc/en-us/articles/360040449873-Select-layers-and-objects)] Crystal używa tej samej pary do akceptacji. Bezpieczna reguła wzorem Zed: Tab akceptuje **tylko gdy ghost jest widoczny**, w pozostałych sytuacjach zachowuje znaczenie nawigacyjne (tak już działa Shift+Tab); do tego wiązanie alternatywne bez Tab i ustawienie „nigdy nie używaj Tab do akceptacji”. Otwarty problem: ghost pojawiający się w chwili, gdy użytkownik właśnie naciska Tab, żeby przejść do rodzeństwa — przyjmie zmianę, której nie widział. Minimalny czas widoczności ghosta przed aktywacją Tab (rzędu 150–250 ms) jest propozycją własną, bez precedensu w źródłach. [interp.]

## 5. Co jeszcze można zrobić

Pomysły uporządkowane wg stosunku wartości do ryzyka. [interp.]

1. **Tryb shadow z logiem decyzji.** Jev decyduje, nic się nie wyświetla, a log zapisuje: co by pokazano, co użytkownik zrobił w ciągu 30 s. Daje precision/recall bez irytowania kogokolwiek i jest warunkiem wstępnym kalibracji progów (wzorzec pi-jev i jevcal).
2. **Własny model „czy pokazać” nad Jev.** Kilka cech lokalnych (ostatni accept/reject i czas od niego, rodzina operacji, rozmiar zmiany, margines Choice, faza epizodu) w regresji logistycznej. CDHF osiągał AUC 0,63 bez żadnej wiedzy o treści sugestii. Inferencja poniżej 1 ms na CPU. Wymaga danych z punktu 1.
3. **Nazwane stany milczenia** i raport, które dominują (sekcja 1.3).
4. **Sugestie tokenów** (wiersz 7 taksonomii).
5. **Lista alternatyw na żądanie** dla trybu eksploracji: ten sam katalog, prezentacja top-3 z rozkładu Choice zamiast pojedynczego ghosta.
6. **Wskaźnik poza widokiem** zamiast ghosta dla odległych celów propagacji, z nawigacją przed akceptacją (precedens: gutter i long-distance NES).
7. **Przypięcie wersji modelu i test dryfu** na kilkunastu syntetycznych scenach uruchamiany ręcznie przy zmianie wersji.
8. **Panel „spójność”** jako osobna, jawnie wywoływana funkcja dla wiersza 13, z tym samym silnikiem decyzji.

## 6. Czego ten dokument NIE ustala

- **Żadna z liczb w sekcji 2 nie pochodzi z narzędzia projektowego.** Badania dotyczą kodu, poczty, powiadomień; edycja diagramów u Iqbal i Bailey to 8 osób na domenę. Przeniesienie na canvas jest hipotezą do sprawdzenia w trybie shadow.
- **Brak danych o częstości mikrozadań projektantów.** Nie znalazłem otwartego badania telemetrycznego ani obserwacyjnego z podziałem czasu pracy w Figmie/Sketchu. Liczników użyć wtyczek Figma Community nie udało się odczytać (strony renderowane po stronie klienta); sygnał „preferencji ujawnionych” pozostaje niezweryfikowany. Kolumny W/Ś/N w taksonomii to osąd.
- **Źródła nieotwarte lub otwarte pośrednio:** strona Adobe o Transform Again (403); dokumentacja Cursor, PAIR i Sketch/Smart Selection odczytane przez streszczenie lub wyszukiwarkę, nie z surowego tekstu; tldraw „make real”/computer, Canva Magic, Framer i Illustrator Actions nie były sprawdzane. „Expectation vs. Experience” (Vaithilingam i in.) nie zostało otwarte.
- **Analiza Copilota z 2022 r.** to inżynieria wsteczna strony trzeciej na starej wersji rozszerzenia; aktualne zachowanie pokazuje kod `vscode-copilot-chat`, ale progi sterowane eksperymentami (`getExperimentBasedConfig`) mogą w produkcji różnić się od wartości domyślnych w repozytorium.
- **Projekty społecznościowe Jev** oceniono po README, nie po kodzie ani uruchomieniu; mają po kilka dni. Szkic o „kolapsie” jest nierecenzowany i oparty na kilku przypadkach.
- **Kalibracja Jev na zadaniach canvasu pozostaje nieznana.** Progi 0,60 / 0,30–0,70 / 0,85 / 0,9 to przykłady producenta z innych domen (część na Jev 1.12). Producent sam pisze, że właściwe progi zależą od domeny.
- **Jakość dla języka polskiego** nie była mierzona przez nikogo; dokumentacja mówi jedynie, że poza angielskim jest gorzej.
- **Klauzula MCA o publikowaniu informacji o wydajności:** nie ustalono, czy i jak dotyczy konta używanego w Crystal ani już opublikowanych notatek. Ten dokument nie zawiera własnych pomiarów Jev; cytuje wyłącznie liczby opublikowane przez producenta.
- **Dostępność ghostów na canvasie** nie ma w sprawdzonych źródłach żadnego precedensu; wiersz w tabeli ustawień to propozycja.
