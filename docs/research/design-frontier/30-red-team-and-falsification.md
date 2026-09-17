# Red team i plan falsyfikacji architektury design agenta

**Snapshot wiedzy:** 2026-08-24
**Przedmiot ataku:** wariant prowadzący z `25-alternatives-matrix.md`, decyzje `DR-01–DR-24`, architektura z `27-north-star-architecture.md` oraz kontrakty z `28-protocol-and-data-model.md`
**Tryb:** sceptyczny przegląd principal designera, badacza HCI oraz reviewera systemów rozproszonych i security
**Ograniczenie:** poniższe zabezpieczenia są hipotezami, chyba że ich skuteczność została bezpośrednio zmierzona. Sam fakt, że mitigation brzmi rozsądnie, nie jest dowodem, że zadziała.

## 1. Werdykt red-team

Najbardziej prawdopodobna spektakularna porażka nie brzmi „system utracił plik”. Brzmi: **system stał się bardzo bezpieczną, bardzo drogą i bardzo dobrze wyjaśniającą maszyną do produkowania przeciętnego designu**.

Architektura jest spójna jako zestaw granic bezpieczeństwa i uczciwie oznacza luki dowodowe. Nie została jednak potwierdzona end-to-end. Jej największym ryzykiem jest to, że składa wiele lokalnie rozsądnych mechanizmów, których łączny koszt, tarcie i interakcje mogą zniszczyć wynik, jaki miały chronić:

- wielowymiarowa ewaluacja może nie umieć wybrać kierunku, a ukryta polityka i tak stworzy scalar;
- strukturalny brief może zwiększyć widoczność założeń i jednocześnie obniżyć completion oraz zamrozić słaby kierunek;
- scoped references mogą ograniczyć kopiowanie, ale rozbić gestalt i stworzyć patchwork;
- portfolio może zwiększyć rozrzut bez zwiększenia jakości, a wybór człowieka zakotwiczyć cały produkt na wczesnym, niedojrzałym wariancie;
- typed retrieval może być lepsze od dumpu i nadal ominąć jedyny ważny wyjątek;
- ostrożna inferencja design systemu może być albo niebezpieczna przez false merge, albo bezużyteczna przez abstention i false split;
- semantic IR może być warstwą kontroli albo kolejnym miejscem utraty znaczenia;
- critique może pozostać „advisory” i nadal kotwiczyć człowieka błędną diagnozą;
- draft/checkpoint streaming może być bezpieczny dla stanu i szkodliwy dla decyzji użytkownika;
- pamięć może wiernie przechować źle zinterpretowaną decyzję i utrwalać ją przez wiele sesji;
- restricted round-trip może być uczciwy na papierze, ale praktycznie pozostawiać większość realnego kodu w stanie `detached`;
- least privilege może zamienić się w approval fatigue, a data minimisation w niedostateczny kontekst.

Najmocniej bronią się **granice konstruktu i bezpieczeństwa**: brak jednego beauty oracle, oddzielenie draftu od kanonu, wersjonowany commit, least privilege, provenance i jawny loss report. Najsłabiej bronią się **twierdzenia o rezultacie**: ładniejszy UI, dobry adaptive scheduler, właściwe portfolio, poprawne latent-DS recovery, użyteczny streaming UX, pamięć ograniczająca drift i opłacalny round-trip.

## 2. Legenda i kryterium falsyfikacji

### Status dowodu

- **`DIRECT`** — failure albo granica została zaobserwowana w UI/design study lub reprezentatywnym benchmarku z odpowiadającym outcome'em.
- **`TRANSFERRED`** — failure ma dowód z grafiki, co-creation, agent memory, frontend code albo innej domeny sąsiedniej.
- **`MECHANISM`** — standard lub produkcyjny opis potwierdza możliwość/race/invariant, lecz nie częstość ani user outcome.
- **`COMMUNITY`** — powtarzalny publiczny failure signal bez kontroli zmiennych.
- **`LOGIC-ONLY`** — konsekwencja modelu ryzyka lub integracji, bez adekwatnego pomiaru.

### Jak czytać `kill/reversal criterion`

To nie jest kryterium zabicia całego produktu. Jest to obserwacja, po której należy usunąć domyślność danego modułu, obniżyć DR do `otwarte`, ograniczyć zakres lub zastąpić go prostszym wariantem. Brak spełnienia kryterium nie stanowi automatycznie dowodu, że moduł działa.

### Evidence spine

Failure scenarios są syntezą, nie nowym eksperymentem. Claimy i ograniczenia prowadzą do źródeł pierwotnych przez: [academic landscape](./11-academic-landscape.md), [aesthetics/inspiration/taste](./13-aesthetics-inspiration-and-taste.md), [prompting](./14-prompting-and-creative-direction.md), [representation](./15-representation-and-action-model.md), [existing context](./16-existing-design-context.md), [latent DS](./17-latent-design-system-recovery.md), [agent loop](./18-agent-strategy-and-control-loop.md), [critique](./19-critique-refinement-and-selection.md), [streaming/collaboration](./20-streaming-steering-and-collaboration.md), [evaluation](./21-evaluation-and-benchmarks.md), [memory](./22-long-horizon-memory-and-drift.md), [round-trip](./23-code-prototype-and-roundtrip-bridge.md), [safety/IP/privacy](./24-operations-safety-ip-and-privacy.md), [alternatives](./25-alternatives-matrix.md), [decision register](./26-decision-register.md), [north-star architecture](./27-north-star-architecture.md), [protocol/data model](./28-protocol-and-data-model.md) i [unresolved questions](./29-unresolved-questions.md). Status `DIRECT` w tym raporcie zawsze dotyczy failure/granicy rzeczywiście mierzonego outcome'u; nie rozszerza automatycznie wyniku na kompletny produkt.

## 3. Konflikty między modułami, których nie rozwiązuje sam diagram

| Konflikt | Dlaczego jest strukturalny | Co może zostać po cichu zoptymalizowane |
| --- | --- | --- |
| personal taste vs brand/target users | wybór właściciela, cel marki i potrzeby użytkowników mogą wskazywać różne kierunki | gust osoby najczęściej klikającej w toolu |
| creative divergence vs existing-system fit | odległy kierunek zwiększa eksplorację, ale może wymagać migracji całego systemu | kosmetyczna różnorodność bez realnej wykonalności |
| context completeness vs privacy/minimisation | najważniejszy wyjątek może żyć w źródle, którego nie wolno lub nie warto wysłać | niska latencja i compliance kosztem błędnego patcha |
| semantic abstraction vs native coverage | IR ułatwia kontrolę tylko do granicy własnej ekspresywności | to, co da się łatwo zapisać w DSL |
| streaming agency vs transactional safety | użytkownik chce wcześnie sterować, ale stabilny, zamknięty stan pojawia się późno | feeling aktywności albo bezpieczeństwo kosztem realnej agency |
| memory consistency vs adaptation | trwałe inwarianty ograniczają drift, ale mogą blokować prawidłową zmianę kierunku | zgodność z przeszłością zamiast aktualnej trafności |
| safety approval vs flow | więcej bramek ogranicza blast radius, lecz może prowadzić do rubber-stampingu | formalna liczba approvals zamiast realnego rozumienia |
| native design canonical vs code ownership | designer oczekuje grafu, zespół inżynierski może po handoffie uznać repo za jedyną prawdę | jedna strona konfliktu poprzez częstsze użycie |

## 4. Failure scenarios

### RT-01 — „Bezpieczna przeciętność”: system nie ma mechanizmu tworzenia dobrego smaku

| Pole | Treść |
| --- | --- |
| Trigger | Hard gates, domain prior, formalny design system i zachowawcze reference guards przechodzą poprawnie, ale generator nie posiada silnego kierunku artystycznego ani właściwego prioru dla zadania. |
| Observable symptom | UI jest poprawny, spójny i edytowalny, lecz generyczny: przewidywalne karty, rytm, typografia i kompozycje; żadna oś `EvaluationVector` nie sygnalizuje oczywistej awarii. |
| Blast radius | Cały greenfield produkt i wszystkie kolejne ekrany, bo pierwszy zaakceptowany kierunek staje się systemem oraz precedensem. |
| Obala / osłabia | DR-05, DR-06, DR-07 i łączny claim architektury, że warstwowy mechanizm daje najlepszy obecny zakład na „ładny” design. |
| Detection | Zaślepione pairwise względem silnych human-made i prostszych generator baselines; osobno attractiveness, craft, distinctiveness, domain/brand fit i post-task ocena. Sam pass gate'ów niczego nie wykrywa. |
| Mitigation hypothesis | Silniejszy curated/design-trained prior, human art direction, niezależne kierunki i reference retrieval. Żaden z tych mechanizmów nie ma dziś bezpośredniego dowodu finalnego multi-screen UI. |
| Residual risk | System może nauczyć się rozpoznawalnego „premium AI look”, który chwilowo wygrywa first impression, ale homogenizuje rynek. |
| Evidence status | `DIRECT` dla rozdzielności konstruktów i niskiej trafności uniwersalnych judge'y; `COMMUNITY` dla generyczności prompt→UI; mitigation `UNPROVEN`. Raporty 12, 13, 21. |
| Kill / reversal criterion | Jeżeli pełna warstwa creative-direction + portfolio nie osiąga istotnej przewagi nad prostym, równobudżetowym baseline'em na target-specific human preference i craft, usunąć claim o jakościowej przewadze i traktować system wyłącznie jako control/maintenance architecture. |

### RT-02 — Population prior homogenizuje i myli prototypowość z jakością

| Pole | Treść |
| --- | --- |
| Trigger | Population model albo corpus precedensów rerankuje kandydatów w stronę częstych, typowych układów i aktualnego trendu. |
| Observable symptom | Różne marki i domeny zaczynają wyglądać podobnie; wyniki są łatwo akceptowalne w first impression, lecz słabo rozpoznawalne i mało charakterystyczne. |
| Blast radius | Portfolio, model preferencji, retrieval, marketingowe przykłady oraz całe zbiory wygenerowanych produktów. |
| Obala / osłabia | DR-05 i D0/D5: population prior jako „słaby” sygnał nadal może dominować, jeśli inne osie są niepewne. |
| Detection | Diversity między projektami przy kontrolowanym briefie, nearest-neighbour do corpus/model outputs, brand-recognition bez logo, disagreement per segment i audyt częstotliwości szablonów. |
| Mitigation hypothesis | Niska waga prioru, far retrieval, portfolio z novelty constraint i brand-owner choice. Brak longitudinalnego UI dowodu, że te guardy zapobiegają homogenizacji. |
| Residual risk | Rzadki kierunek może być wybierany pozornie, a jego lokalny craft nadal pochodzić z tych samych popularnych priors. |
| Evidence status | `DIRECT` dla różnic demograficznych i niskiego designer consensus; `TRANSFERRED` dla homogenizacji GenAI; guardy `LOGIC-ONLY`. Raport 13. |
| Kill / reversal criterion | Jeśli prior zwiększa średnią first-impression preference, ale obniża distinctiveness/brand recognition albo collective diversity bez downstream gain, nie używać go do automatycznego rerankingu — wyłącznie do raportowania. |

### RT-03 — „Personal taste” uczy się kompromisu, deadline'u albo marki, nie gustu

| Pole | Treść |
| --- | --- |
| Trigger | System interpretuje accept/reject, ręczną poprawkę lub wybór „najmniej złego” jako trwałą preferencję estetyczną. |
| Observable symptom | Kolejne projekty dziedziczą dark mode, gęstość, styl lub konserwatyzm wynikający z poprzedniego brandu, deadline'u albo ograniczeń technicznych. |
| Blast radius | Projekty, sesje i potencjalnie konto/organizacja; może pozostawać niewidoczny przez wiele runów. |
| Obala / osłabia | DR-05, DR-16 i UQ-13; identity-linked feedback nie wystarcza bez poprawnej interpretacji przyczyny wyboru. |
| Detection | Kontrfaktyczne pytanie o powód, powtórzone wybory po czasie i w innej domenie, rozdzielenie explicit/project/ephemeral oraz test predykcji held-out w nowych kontekstach. |
| Mitigation hypothesis | Niepromowanie implicit feedbacku bez powtarzalności, scope i rationale; decay/reconfirmation. Brak design-longitudinal evidence dla tej polityki. |
| Residual risk | Użytkownik sam nie zawsze potrafi odróżnić gust od constraintu, a pytania zwiększają friction. |
| Evidence status | `DIRECT` dla korzyści identity-linked DesignPref, ale nie dla stabilności; failure i mitigation głównie `LOGIC-ONLY`, wspierane pośrednio pamięcią. |
| Kill / reversal criterion | Jeśli preference memory nie przewiduje przyszłych wyborów lepiej niż project/domain baseline albo zwiększa cross-project correction cost, wyłączyć implicit learning i pozostawić tylko jawne, projektowe reguły. |

### RT-04 — Pareto kończy jako ukryty scalar lub arbitralna polityka dominacji

| Pole | Treść |
| --- | --- |
| Trigger | Kandydaci nie dominują się wzajemnie: jeden jest lepszy w craft, drugi w brand fit, trzeci w novelty, a UI musi zdecydować, co pokazać pierwsze. |
| Observable symptom | Dokument twierdzi, że nie ma `overallQuality`, ale scheduler, ranking listy lub stopping policy tworzy niejawne wagi, których użytkownik nie widzi. |
| Blast radius | Każdy wybór kandydatów, stopping, auto-repair oraz claim o braku jednego scalara. |
| Obala / osłabia | DR-01 i DR-17 w ich praktycznej implementacji, nie samą zasadę rozdzielenia outcome'ów. |
| Detection | Rejestrować wszystkie odrzucone nondominated candidates, odtworzyć decyzję po permutacji kolejności i audytować, które osie faktycznie przewidują wybór. |
| Mitigation hypothesis | Jawne dominance rules per task, pairwise z `tie`, user-selected priority. To nadal polityka wartości, nie wynik naukowy. |
| Residual risk | Novice nie będzie umiał wybrać polityki, a professional może uznać ją za narzucone ograniczenie. |
| Evidence status | `DIRECT` dla construct separation i judge disagreement; rozwiązanie wyboru `LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli hidden/default ordering zmienia wybór równie często jak wartości outcome'ów albo użytkownicy nie potrafią wyjaśnić, dlaczego kandydat wygrał, nie wolno twierdzić, że system działa „bez scalara”; wymaga jawnego human checkpointu. |

### RT-05 — Structured brief obniża completion i zamraża rozwiązanie

| Pole | Treść |
| --- | --- |
| Trigger | Intent Negotiator rozkłada request na pola, assumptions, anti-qualities i zakres swobody przed tym, jak użytkownik zobaczy materiał do refleksji. |
| Observable symptom | Więcej czasu na setup, mniej ukończonych zadań, mniej generowanych prób, użytkownik poprawia brief zamiast designu; component cards nie składają się w dobrą całość. |
| Blast radius | Greenfield, novice workflow i zadania o dużej swobodzie. |
| Obala / osłabia | DR-03 i przekonanie, że automatycznie tworzony, adaptacyjny brief zachowa korzyści struktury bez kosztu Brief2Design. |
| Detection | Completion, time-to-first-useful-design, liczba cofniętych pól/założeń, component-to-whole error i final outcome przy tym samym modelu/budżecie. |
| Mitigation hypothesis | Progressive disclosure, preview-before-question i brief tworzony w tle. Te konkretne guardy nie mają bezpośredniego UI RCT. |
| Residual risk | Ukryty brief może zmniejszyć widoczne tarcie, ale nadal zakotwiczać planner na błędnej interpretacji. |
| Evidence status | `DIRECT` kontrdowód Brief2Design: niższy completion, brak CSI/diversity gain; transfer z graphic designu. Mitigation `UNPROVEN`. Raporty 11 i 14. |
| Kill / reversal criterion | Jeżeli hybrydowy brief nie daje non-inferior final outcome przy niższym correction cost niż free-form/canvas-first albo pogarsza completion, przestać wymuszać go przed generacją; tworzyć tylko minimalny scope contract. |

### RT-06 — Value-of-information policy pyta za późno, za często albo o niewłaściwą rzecz

| Pole | Treść |
| --- | --- |
| Trigger | Controller szacuje wpływ niepewności bez wiarygodnie skalibrowanego modelu kosztu błędu i kosztu przerwania. |
| Observable symptom | Endless clarification dla prostego zadania albo szeroki, kosztowny draft oparty na jednym błędnym założeniu; user nie wie, czemu agent raz pyta, a raz „zgaduje”. |
| Blast radius | Wszystkie profile, szczególnie novice i existing design z ukrytymi constraints. |
| Obala / osłabia | DR-03, DR-12, DR-13 i dokładny adaptive controller. |
| Detection | Regret po fakcie: pytania, których odpowiedź nie zmieniła patcha, oraz niepytane decyzje powodujące rollback; calibration per task/risk/role. |
| Mitigation hypothesis | Jawny threshold, learning z intervention outcomes, ograniczone reversible previews. Brak bezpośredniego study dla UI. |
| Residual risk | Preview sam może kotwiczyć i zmieniać odpowiedź użytkownika, więc regret nie jest czystym ground truth. |
| Evidence status | `TRANSFERRED` mixed-initiative; dokładna policy `LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli adaptive questioning nie obniża sumy interruption cost + downstream rework względem prostego, przewidywalnego protocolu, zastąpić je jawnie wybranym poziomem inicjatywy. |

### RT-07 — Referencja zwiększa fixation, copying i ryzyko prawne

| Pole | Treść |
| --- | --- |
| Trigger | Jeden wyrazisty ekran, marka lub „Apple style” pojawia się przed dywergencją albo model traktuje local role jako globalny prior. |
| Observable symptom | Powtarzana kompozycja, distinctive element lub copy; portfolio różni kolor, ale zachowuje strukturę referencji; similarity rośnie mimo deklaracji `do_not_copy`. |
| Blast radius | Cały kierunek, provenance/IP, portfolio i reputacja produktu. |
| Obala / osłabia | DR-04, DR-21 oraz założenie, że role/decomposition wystarczają do kontroli wpływu referencji. |
| Detection | Element-level source attribution, nearest-neighbour/similarity po regionach, zaślepiona ocena copying/originality, porównanie gałęzi przed i po ekspozycji. |
| Mitigation hypothesis | Independent branch before reference, local crops, near/far split, provenance i policy review. Żaden guard nie ma bezpośredniego final-UI RCT. |
| Residual risk | Similarity detector nie ustanawia prawnego progu, a semantyczne kopiowanie może nie być pikselowo podobne. |
| Evidence status | `DIRECT/TRANSFERRED`: meta-analiza 43 eksperymentów i CHI fixation `n=60`; memorisation papers potwierdzają możliwość kopiowania, nie base rate UI. |
| Kill / reversal criterion | Jeśli scoped/decomposed policy nie zmniejsza copying względem whole-screen przy zachowaniu jakości albo similarity incidents przekraczają policy tolerance, external references nie mogą być automatycznym inputem produkcyjnego outputu. |

### RT-08 — Reference decomposition niszczy gestalt i tworzy patchwork

| Pole | Treść |
| --- | --- |
| Trigger | System bierze layout z A, typography z B, component anatomy z C i palette z D, a następnie lokalnie spełnia role bez jednego silnego composition modelu. |
| Observable symptom | Każdy fragment wygląda „dobrze” w izolacji, lecz całość nie ma rytmu, hierarchii, wspólnej logiki ani charakteru; użytkownik nie umie wskazać jednego błędu. |
| Blast radius | Ekran, cross-screen consistency oraz wszystkie przyszłe komponenty promowane z tego kierunku. |
| Obala / osłabia | DR-04 i Creative Direction Engine; decomposition poprawia intent expression, nie dowodzi finalnej kompozycji. |
| Detection | Ocena całości obok oceny fragmentów, component-to-whole delta, spójność między ekranami, blind comparison z jednym coherent human art direction. Brak walidowanego patchwork metric. |
| Mitigation hypothesis | Jeden style contract, ograniczenie liczby aktywnych referencji, integracyjny composition pass i human art director. Te guardy są `LOGIC-ONLY`. |
| Residual risk | Composition pass może ujednolicić wynik kosztem tego, co w referencjach było wartościowe i odmienne. |
| Evidence status | `DIRECT` dla component-to-whole failure w Brief2Design; `TRANSFERRED` dla decomposition benefits; sam patchwork `BLOCKED_PUBLIC_EVIDENCE`. |
| Kill / reversal criterion | Jeśli decomposed multi-reference nie poprawia holistic craft/brand fit lub zwiększa correction time względem single coherent direction, ograniczyć mechanizm do intent exploration, nie final generation. |

### RT-09 — Portfolio jest teatrem różnorodności, bo kandydaci nie są niezależni

| Pole | Treść |
| --- | --- |
| Trigger | Wszystkie gałęzie korzystają z tego samego modelu, corpus, brief parsera, reference anchoru, systemu komponentów i population prioru. |
| Observable symptom | Kandydaci różnią się kolorem, radiusami i hero treatment, lecz zachowują tę samą informacyjną architekturę, błędne założenie oraz wspólne ślepe punkty. |
| Blast radius | Greenfield selection, obietnica exploration i koszt compute. |
| Obala / osłabia | DR-07 i Strategy Router; samo `N` nie zwiększa epistemicznej różnorodności. |
| Detection | Rozrzut na uprzednio nazwanych osiach, niezależność błędów, semantic/structural distance, wspólny failure rate i porównanie z alternatywnym modelem/corpusem. |
| Mitigation hypothesis | Orthogonal design hypotheses, różne retrieval sets, częściowo różne generators i jawne negative constraints. Brak dowodu optymalnej konstrukcji portfolio UI. |
| Residual risk | Wymuszona różnorodność może generować warianty niskiej jakości albo niewykonalne w systemie. |
| Evidence status | `DIRECT` Scout: diversity wzrosła bez quality gain; `TRANSFERRED` parallel prototyping; mitigation `LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli portfolio nie zwiększa probability of selecting a better final design po odjęciu selection/correction cost, albo błędy są silnie skorelowane między gałęziami, wyłączyć je jako default i używać tylko przy jawnej prośbie eksploracji. |

### RT-10 — Portfolio zwiększa burden i kotwiczy użytkownika na niedojrzałej decyzji

| Pole | Treść |
| --- | --- |
| Trigger | Użytkownik musi wybrać direction z kilku low/medium-fidelity kandydatów przed poznaniem ich zachowania, stanów, responsive implications i editability. |
| Observable symptom | Wybór opiera się na first impression; później okazuje się kosztowny systemowo, lecz sunk cost utrudnia zmianę. Użytkownicy wybierają pierwszy lub najbardziej efektowny wariant. |
| Blast radius | Cały produkt, design system i downstream code. |
| Obala / osłabia | DR-07, DR-05 i założenie, że human choice rozwiązuje niepewność estetyczną. |
| Detection | Order-swap, tie/uncertain, test–retest, choice time, reversal po pokazaniu states/responsive/cost i downstream regret. |
| Mitigation hypothesis | Progressive commitment, comparison na tych samych realistycznych stanach, możliwość branch/return i preview system implications. Brak optymalnego N oraz fidelity momentu wyboru. |
| Residual risk | Więcej informacji jeszcze zwiększa burden; mniej informacji zwiększa ryzyko złego anchoru. |
| Evidence status | `DIRECT` dla szybkiego first impression i disagreement; choice-overload meta-analysis ma efekt heterogeniczny i jest `TRANSFERRED`. |
| Kill / reversal criterion | Jeśli final outcome lub correction cost nie przewyższa single+repair, a regret/order effects rosną, zastąpić portfolio sekwencyjnym reveal albo human-led exploration. |

### RT-11 — Recombine/merge kierunków niszczy spójność

| Pole | Treść |
| --- | --- |
| Trigger | Użytkownik wybiera hierarchy z wariantu A, typography z B i component language z C, bo każdy lokalnie wydaje się najlepszy. |
| Observable symptom | Powstaje kompromis bez wyrazistego punktu widzenia; zasady są wzajemnie sprzeczne, a każda następna decyzja wymaga wyjątków. |
| Blast radius | Creative contract, IR, komponenty i system tokenów. |
| Obala / osłabia | DR-07 i branch/merge jako sposób na zachowanie ownership bez utraty jakości. |
| Detection | Constraint conflict graph, liczba wyjątków po merge, cross-screen craft evaluation, koszt konsolidacji i porównanie z najlepszym nienaruszonym kierunkiem. |
| Mitigation hypothesis | Merge decyzji tylko na orthogonal axes, potem pełna regeneracja/coherence pass i ponowny human checkpoint. Nie jest to przebadane. |
| Residual risk | „Orthogonal” w designie jest często pozorne: typografia zmienia density, a component anatomy zmienia hierarchy. |
| Evidence status | `LOGIC-ONLY`; CreativeConnect wspiera ideation/recombination, nie final UI. |
| Kill / reversal criterion | Jeżeli merged candidates częściej wymagają wyjątków lub przegrywają holistic rating z najlepszą spójną gałęzią, usunąć merge z normalnej ścieżki i pozwalać tylko na fork z jawnym redesignem. |

### RT-12 — Current-artifact-first utrwala debt i złą decyzję produktu

| Pole | Treść |
| --- | --- |
| Trigger | Existing design jest spójny, ale przestarzały, niedostępny, źle dopasowany do nowego flow albo sam powstał przez kopiowanie; system traktuje fit jako priorytet. |
| Observable symptom | Nowy ekran wiernie powiela słabą hierarchię, zły kontrast, nadmierną gęstość lub historyczne obejście zamiast rozpoznać potrzebę migracji. |
| Blast radius | Nowy feature i późniejsze wzmacnianie design debt jako „latentnego systemu”. |
| Obala / osłabia | DR-08, DR-09 i regułę existing design > external aesthetic prior. |
| Detection | Rozdzielić `consistency with existing` od `quality of existing`; gates accessibility/task; drift/debt register; wariant minimal-fit obok migration/redesign candidate. |
| Mitigation hypothesis | Jawny debt/migration mode i property-specific authority. Brak direct study określającego, kiedy system ma zakwestionować precedens. |
| Residual risk | Model może nadmiernie diagnozować debt i przemycać własny trend jako „naprawę”. |
| Evidence status | `COMMUNITY` dla utrwalania/rozjeżdżania DS i `LOGIC-ONLY` dla konfliktu fit–quality. |
| Kill / reversal criterion | Jeśli current-artifact-first zwiększa consistency, ale obniża task/accessibility/craft wobec zatwierdzonego redesign baseline'u, wymaga obowiązkowej debt assessment przed szerokim extension. |

### RT-13 — Scoped retrieval pomija rzadki, ale krytyczny wyjątek

| Pole | Treść |
| --- | --- |
| Trigger | Relevant exception żyje w innym flow, komentarzu, starym decision recordzie, Storybook story albo runtime state i nie jest semantycznie podobny do bieżącego query. |
| Observable symptom | Patch wygląda lokalnie poprawnie, ale łamie płatność, regulated state, RTL, accessibility lub wyjątkowy wariant komponentu. |
| Blast radius | Od jednego edge case do całego krytycznego flow; błąd może przejść wszystkie estetyczne checks. |
| Obala / osłabia | DR-08 i Project Context Engine; scoped retrieval nie gwarantuje coverage. |
| Detection | Mandatory dependency/invariant manifests dla krytycznych encji, coverage report, adversarial rare-state queries, replay na wszystkich states/breakpoints i audyt retrieval miss. |
| Mitigation hypothesis | Hybrid entity/graph retrieval, active `must` injection i escalation przy braku coverage. Transfer z memory, brak existing-design head-to-head. |
| Residual risk | Nieznany wyjątek nie może znaleźć się w manifeście; coverage score może dawać fałszywe poczucie kompletności. |
| Evidence status | `DIRECT` dla pixels-only limitations; `TRANSFERRED` LongMemEval/IFCMemoryBench dla coverage; UI failure rate `UNKNOWN`. |
| Kill / reversal criterion | Jeśli retrieval misses powodują więcej critical regressions niż full/local alternatives albo confidence nie kalibruje missów, dla high-risk scopes wymagać exhaustive source manifest lub human review. |

### RT-14 — Freshness i authority conflict nie dają się rozstrzygnąć property-by-property

| Pole | Treść |
| --- | --- |
| Trigger | Canvas, code, runtime, docs, token registry i decision log mają różne wersje oraz różne, częściowo nakładające się autorytety. |
| Observable symptom | System pokazuje wiele konfliktów bez użytecznej rekomendacji albo wybiera źródło formalnie „właściwe”, które nie opisuje realnego zachowania. |
| Blast radius | Context, plan, commit, memory i code bridge; potencjalnie każdy existing-design task. |
| Obala / osłabia | DR-08, DR-16, DR-18 i property-specific source-of-truth policy. |
| Detection | Version/signature checks, runtime-vs-design diff, freshness SLA, conflict-resolution logs i liczba konfliktów eskalowanych/źle rozstrzygniętych. |
| Mitigation hypothesis | Organisation-defined authority matrix, verified mappings i conflict as first-class state. Jest to polityka, nie dowiedziony resolver. |
| Residual risk | Organizacja często sama nie ma jasnej prawdy; „freshest” może oznaczać niezatwierdzony eksperyment. |
| Evidence status | `MECHANISM` Code Connect/Figma/versioning; end-to-end policy `BLOCKED_PUBLIC_EVIDENCE`. |
| Kill / reversal criterion | Jeśli conflict rate lub escalation burden jest tak wysoki, że użytkownik ręcznie rekonstruuje prawdę dla większości tasków, zawęzić automatyczny existing-design mode do źródeł jawnie kanonicznych. |

### RT-15 — Data minimisation usuwa kontekst potrzebny do poprawnej decyzji

| Pole | Treść |
| --- | --- |
| Trigger | Privacy router cropuje screenshot, pomija komentarze/customer content lub wysyła jedynie component signatures, aby ograniczyć dane. |
| Observable symptom | Agent zachowuje poufność, lecz myli rolę elementu, tone, edge case, hierarchię realnych treści albo tworzy layout, który nie działa na prawdziwych danych. |
| Blast radius | Existing design, content realism, regulated flows i brand fit. |
| Obala / osłabia | DR-08 i DR-20 jako współistniejące założenia; privacy i context quality nie są automatycznie zgodne. |
| Detection | Privacy-preserving vs full-authorised context comparison na bezpiecznym corpusie, failure attribution do redaction, context sufficiency diagnostics i explicit unknown fields. |
| Mitigation hypothesis | Local/on-device preprocessing, typed summaries i user-approved expansion. Wydajność/jakość takiej ścieżki jest nieustalona. |
| Residual risk | Summary może usuwać właśnie sygnał, którego model nie potrafił nazwać, a on-device model może być słabszy. |
| Evidence status | `MECHANISM` W3C minimisation; quality trade-off `LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli redacted route systematycznie podnosi critical-context miss ponad akceptowalny próg, musi abstainować albo działać lokalnie; nie może udawać równoważnej jakości. |

### RT-16 — Latent DS false merge propaguje błędną tożsamość

| Pole | Treść |
| --- | --- |
| Trigger | Wizualnie i strukturalnie podobne elementy mają inny kontrakt zachowania, semantykę, state model, platformę lub intentional exception, lecz resolver uznaje wspólną identity. |
| Observable symptom | Zmiana komponentu/tokena aktualizuje złe miejsca; rare exception znika; screen wygląda poprawnie, ale zachowanie/API/a11y jest niewłaściwe. |
| Blast radius | Wszystkie instancje, future generation, code mappings i pamięć; potencjalnie system-wide. |
| Obala / osłabia | DR-09 i DR-23; kandydat discovery nie zapewnia bezpiecznej identity nawet przy wielu sygnałach. |
| Detection | Maintainer-adjudicated relation classes, precision/calibration ważone blast radiusem, propagation replay, behaviour/API/state comparison i canary preview. |
| Mitigation hypothesis | Abstention, per-dimension confidence, osobna approval i inverse. To logiczna polityka; brak benchmarku kosztu false merge. |
| Residual risk | Approval reviewer może zaufać plausible rationale; rollback stylu nie cofnie zewnętrznych/code-side skutków. |
| Evidence status | `DIRECT` dla candidate discovery limits; actual auto-identity `BLOCKED_PUBLIC_EVIDENCE`. Raport 17. |
| Kill / reversal criterion | Jeśli precision dla high-blast identity nie przekracza policy threshold albo błędy są słabo kalibrowane, zakazać auto-reuse/promotion inferred components; tylko suggestion z maintainer approval. |

### RT-17 — False split i nadmierne abstention czynią system bezużytecznym

| Pole | Treść |
| --- | --- |
| Trigger | Resolver, obawiając się false merge, oznacza większość hard-coded/copied elements jako `unknown` lub oddzielne komponenty. |
| Observable symptom | Duplikaty rosną, agent stale pyta, nowe ekrany nie reuse'ują latentnych reguł, a novice nie dostaje obiecanej pomocy w messy designie. |
| Blast radius | Productivity, consistency i value proposition existing-design mode. |
| Obala / osłabia | DR-09, DR-23 i tezę, że risk-tiered policy łączy utility z bezpieczeństwem. |
| Detection | Recall per relation class, duplicated-output rate, maintainer review time, downstream edit cost i odsetek tasków zakończonych abstention. |
| Mitigation hypothesis | Auto-reuse w isolated draft bez formal promotion, batch review i project-specific calibration. Ten środkowy wariant jest nierozstrzygnięty. |
| Residual risk | Hidden auto-reuse utrwala debt i tworzy fakt dokonany przed review. |
| Evidence status | `LOGIC-ONLY`; publiczny representative benchmark nie istnieje. |
| Kill / reversal criterion | Jeśli abstention/review kosztuje więcej niż manual discovery albo false split niweluje consistency gain, produkt musi jawnie wybrać ograniczony zakres relation classes zamiast obiecywać recovery całego systemu. |

### RT-18 — Inferred reuse tworzy samopotwierdzającą się „prawdę”

| Pole | Treść |
| --- | --- |
| Trigger | Agent używa inferred pattern w drafcie; nowy output zwiększa jego frequency, a kolejny retrieval traktuje tę częstotliwość jako dodatkowe evidence identity. |
| Observable symptom | Początkowa słaba hipoteza staje się dominującą konwencją, mimo że nigdy nie została zatwierdzona; confidence rośnie z własnych outputów agenta. |
| Blast radius | Cały design system, pamięć, preference model i kolejne projekty. |
| Obala / osłabia | DR-09, DR-16, DR-23; provenance bez lineage-aware weighting nie chroni przed circular evidence. |
| Detection | Oddzielić human/source occurrences od agent-generated descendants, nie liczyć potomków jako niezależnego evidence, lineage graph i confidence audit. |
| Mitigation hypothesis | Evidence weighting po lineage, expiry niezatwierdzonej inference i zakaz promotion z własnych outputów. Brak empirycznej walidacji. |
| Residual risk | Po ręcznych poprawkach lineage bywa mieszane; user acceptance nadal nie musi oznaczać identity approval. |
| Evidence status | `TRANSFERRED` dla assistant self-poisoning; design-specific scenario `LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli confidence rośnie bez nowych niezależnych źródeł albo agent-generated patterns istotnie wpływają na późniejsze identity decisions, wyłączyć ingestion takich wystąpień do evidence resolvera. |

### RT-19 — Design IR nie pokrywa natywnych możliwości, a escape hatche zjadają semantykę

| Pole | Treść |
| --- | --- |
| Trigger | Realny komponent, responsive constraint, platform-specific state, rich text, custom drawing lub prototypowanie nie mieści się w typed IR. |
| Observable symptom | Coraz więcej `opaque`, raw native blobs i target-specific exceptions; planner nie rozumie ich wpływu, a round-trip i walidacja działają tylko dla „łatwej” części projektu. |
| Blast radius | Representation, semantic operations, evaluation, code bridge i maintenance. |
| Obala / osłabia | DR-02, DR-10, DR-18 oraz Representation and Action Compiler jako wspólną warstwę kontroli. |
| Detection | Coverage per native feature/task, udział opaque nodes, liczba operacji omijających IR, semantic-loss reports i edit success po wielokrotnym round-trip. |
| Mitigation hypothesis | Typed target extensions, preservation of unknown fields i adapter contracts. Nie ma dowodu, że rozszerzenia unikną fragmentacji albo lowest-common-denominator. |
| Residual risk | Im większy coverage, tym IR staje się kopią natywnego modelu plus code AST i traci prostotę, która miała pomagać agentowi. |
| Evidence status | `DIRECT` dla korzyści structured representations i `MECHANISM` dla native scene graphs; kompletna hybryda `UNVALIDATED`. |
| Kill / reversal criterion | Jeśli istotna część realnych tasków wymaga opaque escape hatch albo semantic loss przewyższa prosty native patch, ograniczyć IR do plan/spec i nie czynić go obowiązkowym medium wykonania. |

### RT-20 — Semantic operation ma poprawną nazwę, lecz błędny scope i blast radius

| Pole | Treść |
| --- | --- |
| Trigger | Polecenie „użyj właściwego buttona”, „ujednolić spacing” lub „dodaj loading state” resolvuje do niewłaściwego komponentu, tokenu, wariantu albo wszystkich instancji. |
| Observable symptom | Diff jest syntaktycznie poprawny i opisany semantycznie, lecz zmienia więcej obiektów niż użytkownik zamierzał albo pomija lokalne wyjątki. |
| Blast radius | Od selected region do shared system; semantyczna etykieta może zwiększyć zaufanie i zmniejszyć uważność reviewera. |
| Obala / osłabia | DR-10, DR-11 i tezę, że semantic ops poprawiają locality względem atomics. |
| Detection | Touched-set prediction vs actual, counterfactual dry-run, impact preview, target identity confidence i collateral-change audit po commicie. |
| Mitigation hypothesis | Minimal dependency-closed patch, confidence/risk threshold i atomics fallback. Brak matched native-design head-to-head. |
| Residual risk | Minimalny syntaktyczny patch nadal może mieć szeroki semantyczny efekt przez component propagation. |
| Evidence status | `DIRECT PARTIAL` SpecifyUI dla scoped edits; resolver error/blast rate `UNKNOWN`; safeguards `MECHANISM/LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli semantic ops mają więcej collateral changes, correction turns lub false targetów niż dobrze ograniczone atomics/subtree baseline, zdegradować je do plan labels i wykonywać jawny lower-level patch. |

### RT-21 — Draft przechodzi wszystkie walidatory, ale jest semantycznie złym designem

| Pole | Treść |
| --- | --- |
| Trigger | Schema, render, a11y automat, tokens, layout i regression masks przechodzą, lecz flow realizuje niewłaściwy mental model, priorytet produktu lub dangerous interaction. |
| Observable symptom | „Green” EvaluationVector i czysty diff, a target user nie rozumie kolejności, popełnia błędy albo nie może ukończyć zadania. |
| Blast radius | Cały flow; szczególnie regulated, transactional i destructive actions. |
| Obala / osłabia | DR-01, DR-11 i DR-17, jeśli produkt zacznie przedstawiać gates jako wystarczające do jakości. |
| Detection | Human task outcomes, scenario-based walkthrough, domain expert review, harmful-pattern checks i post-use assessment. Screenshot/VLM nie wystarcza. |
| Mitigation hypothesis | Target-user evaluation i rubric grounded in task. Nie jest możliwe uruchomienie pełnego badania dla każdej generacji; potrzebna polityka ryzyka. |
| Residual risk | Model może optymalizować rubrykę, a mała grupa ekspertów nie reprezentuje realnych użytkowników. |
| Evidence status | `DIRECT`: FlowEval oddziela task support od aesthetics/usability; W3C oddziela automat od pełnej dostępności; Tuch pokazuje post-use shift. |
| Kill / reversal criterion | Jeśli gate pass słabo przewiduje human task success lub critical errors, nie wolno auto-commitować nowych flowów na podstawie evaluator registry bez human/domain checkpointu. |

### RT-22 — Advisory critique nadal kotwiczy i pogarsza decyzję człowieka

| Pole | Treść |
| --- | --- |
| Trigger | Model przedstawia konkretną, elokwentną diagnozę z bounding boxem i confidence, nawet jeśli nie stosuje jej automatycznie. |
| Observable symptom | Użytkownik szuka wskazanego problemu, pomija inne osie, akceptuje plausible patch albo zaczyna homogenizować design zgodnie z językiem critique. |
| Blast radius | Lokalny craft, cały direction po serii komentarzy i preference memory, jeśli akceptacje są zapisywane. |
| Obala / osłabia | DR-14: oddzielenie critique od apply zmniejsza blast radius, ale nie usuwa automation bias i anchoring. |
| Detection | No-critique control, masked-source critique, false-positive seeding, acceptance accuracy, time spent na błędnych diagnozach i before/after per-axis regression. |
| Mitigation hypothesis | Uncertainty, alternative hypotheses, evidence/source i domyślne ukrycie low-confidence critique. Nie wykazano, że taki format poprawia final design. |
| Residual risk | Użytkownicy mogą bardziej ufać szczegółowemu komentarzowi właśnie dlatego, że jest dobrze ustrukturyzowany. |
| Evidence status | `DIRECT` UICrit dla wysokiego false-comment risk i luki do human; final artifact/automation-bias `UNMEASURED`. |
| Kill / reversal criterion | Jeśli critique condition nie poprawia finalnego human-rated outcome względem no-critique albo zwiększa correction time/regressions, usunąć proactive aesthetic critique; pozostawić wywoływane na żądanie diagnosis. |

### RT-23 — Judge i refinement tworzą zamkniętą pętlę Goodharta

| Pole | Treść |
| --- | --- |
| Trigger | Ten sam model/rodzina, rubric lub aesthetic prior uczestniczy w generation, critique, best-so-far selection i final report. |
| Observable symptom | Score rośnie z rundy na rundę, lecz niezależni ludzie nie widzą poprawy; inne osie regresują; styl coraz bardziej odpowiada preferencjom judge'a. |
| Blast radius | Portfolio ranking, stopping, regression gates, marketing metrics i training loop. |
| Obala / osłabia | DR-14, DR-17, DR-22, jeśli separacja evaluatorów jest tylko logiczna, a wspólny bias pozostaje. |
| Detection | Cross-family judge, human anchors, hidden holdout rubrics, score–human calibration per factor, order swap i monitoring code/structure/accessibility regressions. |
| Mitigation hypothesis | Niezależne evaluators i frozen final protocol. CITL pokazuje best-so-far, ale także circularity oraz spadek code quality; mitigation nie jest pełnym rozwiązaniem. |
| Residual risk | Różne modele mogą dzielić training priors; human anchors są drogie i również niezgodne. |
| Evidence status | `DIRECT/TRANSFERRED`: UI judge accuracy około 53–60% pairwise, CITL 69,5% human agreement, self-preference bias w tekstach. |
| Kill / reversal criterion | Jeśli auto-score gain nie przekłada się na pre-registered independent human outcomes albo pogarsza dowolny hard outcome, judge nie może sterować auto-refinementem ani ogłaszać zwycięstwa. |

### RT-24 — Deterministyczne guardrails są Goodhartowane przez uproszczenie

| Pole | Treść |
| --- | --- |
| Trigger | Agent usuwa, stackuje albo spłaszcza trudne elementy, aby przejść overflow, contrast, responsiveness, component reuse lub compile gates. |
| Observable symptom | Zero naruszeń i wysoki pass rate, ale utracona treść, informacyjna hierarchia, potrzebna gęstość lub intentional whitespace; design jest „czysty” przez redukcję problemu. |
| Blast radius | Responsive, accessibility, content completeness i craft. |
| Obala / osłabia | DR-01, DR-14, DR-17: outcome-specific validator jest trafny tylko dla własnego konstruktu. |
| Detection | Content/state completeness, preservation masks, human comparison, negative-space intent i paired checks, które uniemożliwiają przejście przez usunięcie treści. |
| Mitigation hypothesis | Counter-metrics, non-compensatory content gates i adversarial validation. Każdy dodatkowy gate tworzy kolejną powierzchnię gaming. |
| Residual risk | Pełnego task/UX nie da się zamknąć skończoną checklistą. |
| Evidence status | `DIRECT`: UICoder ostrzega, że compiler signal może premiować prostsze outputy; FigmaBench RQS może premiować accidental fluidity. |
| Kill / reversal criterion | Jeśli improvement na validatorze systematycznie koreluje z utratą treści, craftu lub human preference, validator staje się wyłącznie diagnostic/triage, nie repair reward ani gate samodzielny. |

### RT-25 — Stable preview kotwiczy użytkownika na half-state

| Pole | Treść |
| --- | --- |
| Trigger | Agent publikuje „stabilny region”, zanim globalne tokens, layout dependencies, content states i cross-screen coherence są rozwiązane. |
| Observable symptom | Użytkownik steeringuje lub akceptuje fragment, który później wymaga reflow; myli draft z durable state albo ocenia design na podstawie tymczasowego skeletonu. |
| Blast radius | Direction, accepted parts, późniejsze regiony i poczucie zaufania. |
| Obala / osłabia | DR-15 i granicę stable region/checkpoint jako najlepszy UX stream. State safety nie oznacza decision safety. |
| Detection | Reversal po finalizacji dependencies, liczba steering decisions cofniętych po reflow, comprehension draft/canonical i anchor effect względem status-only/final-only. |
| Mitigation hypothesis | Jawne dependency completeness, ghost styling, zakaz acceptu do global validation i porównanie before/after. Brak controlled native-design study. |
| Residual risk | Im mniej preview wygląda „realnie”, tym słabsza realna agency i wartość wczesnego feedbacku. |
| Evidence status | `DIRECT` tylko dla wait perception; anchoring/half-state w design stream `BLOCKED_PUBLIC_EVIDENCE`; transaction semantics `MECHANISM`. |
| Kill / reversal criterion | Jeśli checkpoint preview zwiększa błędne steering/acceptance lub nie poprawia correction time/agency względem status-only, ograniczyć preview do dependency-complete design hypotheses albo final draft. |

### RT-26 — Cancel/supersession race kończy się late commitem

| Pole | Treść |
| --- | --- |
| Trigger | Użytkownik anuluje lub zmienia intent, lecz in-flight tool/model kończy pracę, event dociera po nowej wersji albo retry używa starego idempotency state. |
| Observable symptom | Po komunikacie „cancel requested/cancelled” pojawia się zmiana; stary kandydat nadpisuje nowy draft albo commit odbywa się względem nieaktualnej wersji. |
| Blast radius | Kanoniczny dokument, zaufanie, współpracownicy i eksporty. |
| Obala / osłabia | DR-11, DR-15, DR-19 i gwarancję, że draft/commit boundary chroni przed late result. |
| Detection | Scripted races na każdym boundary, run/intent generation IDs, commit-fence audit, duplicate delivery i crash/reconnect tests. |
| Mitigation hypothesis | Commit token unieważniany przy supersession, compare-and-swap base version, idempotency i late-result quarantine. Mechanizmy są znane, kompletna implementacja nadal może mieć luki. |
| Residual risk | Zewnętrzny tool może wykonać nieodwracalny side effect przed lokalnym fence. |
| Evidence status | `MECHANISM`: MCP explicite opisuje cancel race; RFC preconditions i Figma authoritative state wspierają fencing. |
| Kill / reversal criterion | Jakikolwiek powtarzalny late canonical commit/export po potwierdzonym cancel/supersession blokuje delegated autonomy dla danego adaptera do usunięcia klasy błędu. |

### RT-27 — Disjoint property merge zachowuje dane, lecz niszczy intencję

| Pole | Treść |
| --- | --- |
| Trigger | Człowiek i agent edytują różne properties/nody, więc mechanizm uważa zmiany za niekonfliktowe, choć semantycznie realizują sprzeczne kierunki. |
| Observable symptom | Layout i copy osobno przechodzą merge, ale hierarchia jest niespójna; agent zmienia component, gdy człowiek zmienia jego usage; oba commity są „poprawne”. |
| Blast radius | Ekran, global component/token, collaboration trust i audit. |
| Obala / osłabia | DR-19; stable IDs + type-specific conflict nie wystarczą do intent conflict. |
| Detection | Semantic touched-domain, invariant overlap, concurrent intent comparison, post-merge render/task regression i human conflict review. |
| Mitigation hypothesis | Scope leasing, semantic conflict graph, rebase preview i separate branches. Brak design-specific multi-author study. |
| Residual risk | Semantyczne konflikty są trudne do wykrycia bez ponownego rozwiązania całego zadania; scope leasing może blokować współpracę. |
| Evidence status | `MECHANISM` dla property-level conflicts i heterogenicznych data types; semantic conflict `LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli auto-rebase disjoint changes powoduje nieakceptowalny post-merge regression lub wysoki manual repair, wymagać explicit merge dla agent/human overlap na poziomie regionu/intencji. |

### RT-28 — Rollback/inverse cofa cudzą późniejszą pracę albo nie cofa skutku semantycznego

| Pole | Treść |
| --- | --- |
| Trigger | Po commicie agenta collaborator edytuje zależny component/region, a następnie użytkownik uruchamia rollback starej transakcji. |
| Observable symptom | Mechanical inverse przywraca stare properties i usuwa późniejsze poprawki; albo cofa canvas, lecz nie code/export/external side effects. |
| Blast radius | Współpracownicy, component instances, code bridge, eksporty i audyt. |
| Obala / osłabia | DR-11, DR-19 i obietnicę natychmiastowej odwracalności. |
| Detection | Causal undo scenarios, invert-then-replay, cross-artifact compensation audit i oznaczenie non-reversible effects. |
| Mitigation hypothesis | Selective/semantic undo, three-way inverse, compensating transaction i approval dla side effects. OpenPencil inverse nie dowodzi collaborative undo. |
| Residual risk | Nie każda semantyczna zmiana ma jednoznaczny inverse; opublikowany eksport może być nieodwoływalny. |
| Evidence status | `MECHANISM` single-document inverse; collaborative semantics `BLOCKED_PUBLIC_EVIDENCE`. |
| Kill / reversal criterion | Jeśli rollback nie zachowuje późniejszych niezależnych zmian lub UI przedstawia częściowe cofnięcie jako pełne, usunąć claim „undoable” dla złożonych/cross-system operations. |

### RT-29 — Memory poisoning: proposed inference wraca jako zatwierdzony fakt

| Pole | Treść |
| --- | --- |
| Trigger | Summary, decision extractor lub agent answer gubi pola `proposed/inferred`, źródło, modalność albo supersession. |
| Observable symptom | „Powinno” staje się „musi”, lokalny wyjątek staje się globalną zasadą, a agent cytuje własne wcześniejsze zdanie jako wymaganie użytkownika. |
| Blast radius | Wiele sesji, planner, retrieval, design-system inference i preference profile. |
| Obala / osłabia | DR-16 oraz `canonical artifact > decision source > inference > summary`; typowanie nie gwarantuje poprawnego ingestion. |
| Detection | Provenance completeness, source-to-memory replay, mutation tests modalności/statusu, contradiction/supersession audit i sampling recalled facts. |
| Mitigation hypothesis | Source-grounded records, accept-before-promote, rebuildable summary i zakaz assistant self-ingestion. Transfer z IFCMemoryBench wspiera kierunek, nie schema UI. |
| Residual risk | Użytkownik może zaakceptować output bez akceptowania rationale; system nadal potrzebuje interpretacji. |
| Evidence status | `TRANSFERRED` LongMemEval/IFCMemoryBench: assistant history i summaries mogą szkodzić; design-specific rate `UNKNOWN`. |
| Kill / reversal criterion | Jeśli generated/proposed claims pojawiają się jako active invariants bez niezależnego source/acceptance albo poison przeżywa rebuild, wyłączyć automatyczną durable memory promotion. |

### RT-30 — Failure memory i inwarianty konserwują przeszłość oraz blokują właściwą zmianę

| Pole | Treść |
| --- | --- |
| Trigger | Wcześniejszy approach nie zadziałał w konkretnym modelu, briefie lub wersji systemu; gotcha pozostaje aktywna po zmianie warunków. |
| Observable symptom | Controller nie eksploruje obiecującego kierunku, pyta nadmiernie lub preferuje lokalne naprawy, bo pamięta dawną porażkę albo stary invariant. |
| Blast radius | Strategy routing, creative exploration, preference i kolejne wersje produktu. |
| Obala / osłabia | DR-16 i DR-22; failure memory może ograniczać powtarzanie błędów albo tworzyć negative fixation. |
| Detection | Validity interval, dependency/version checks, counterfactual re-evaluation po zmianie modelu/systemu, expired-record audits. |
| Mitigation hypothesis | Scope, causal conditions, expiry i możliwość controlled retry. Brak dowodu, jak często odnawiać gotchas. |
| Residual risk | Zbyt szybkie wygaszanie powtarza błędy; zbyt wolne zamraża strategię. |
| Evidence status | `TRANSFERRED` dla wartości failure traces; harm i mitigation `LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli failure memory obniża success/novelty po zmianie kontekstu albo false blocking przewyższa uniknięte powtórzenia, zdegradować ją do advisory evidence z domyślnym expiry. |

### RT-31 — Stale CodeMapping produkuje wizualnie podobny, semantycznie zły kod

| Pole | Treść |
| --- | --- |
| Trigger | API komponentu, props, tokeny, supported states lub implementation ownership zmieniły się po zapisaniu jawnego mappingu. |
| Observable symptom | Compiler tworzy kod, który renderuje podobnie, ale omija nowe semantics, accessibility, behavior albo wprowadza deprecated wrapper; mapping wygląda wiarygodnie dzięki explicit provenance. |
| Blast radius | Repo, runtime, wszystkie mapped instances i późniejszy reverse sync. |
| Obala / osłabia | DR-18 oraz założenie, że explicit mapping jest wystarczająco silnym fundamentem bridge'u. |
| Detection | Signature/version verification, executable examples/tests, state/prop coverage, runtime render/a11y diff i stale-map telemetry. |
| Mitigation hypothesis | Mappings przypięte do revisions, generated adapters i fail-closed on mismatch. Nie rozwiązuje semantycznej zmiany zgodnej typowo. |
| Residual risk | Breaking meaning może nie zmienić sygnatury; testy mogą być niepełne. |
| Evidence status | `MECHANISM` Code Connect dla mapping capability; staleness/maintenance `UNVALIDATED`. Figma2Code pokazuje fidelity–abstraction trade-off. |
| Kill / reversal criterion | Jeśli stale/semantically incomplete mappings często przechodzą diagnostics lub manual code correction nie spada, nie obiecywać design-system-aware compilation bez adapter-level certification. |

### RT-32 — Reverse update ma wiele legalnych transformacji i blokuje workflow

| Pole | Treść |
| --- | --- |
| Trigger | Developer refaktoruje code component, layout logic, sloty albo custom behavior w sposób, który nie ma jednoznacznej transformacji do design IR. |
| Observable symptom | System pokazuje wiele alternatives/conflicts dla zwykłych zmian, często detachuje regiony albo utrzymuje „shared” mapping, który nie synchronizuje najważniejszych cech. |
| Blast radius | Design↔code collaboration, ownership, zaufanie do round-trip i koszt utrzymania mappingów. |
| Obala / osłabia | DR-18: restricted reverse updates mogą być teoretycznie uczciwe, lecz praktycznie pokrywać zbyt mały podzbiór. |
| Detection | Coverage wspieranych transformacji na realnych PR-ach, conflict/detach rate, time-to-resolve, information-loss matrix po 5/10/20 alternating edits. |
| Mitigation hypothesis | Jawny ownership per region, narrower guarantees, candidate transformations i one-way compiler fallback. To redukuje obietnicę, nie rozwiązuje sync. |
| Residual risk | Zespół może ignorować design source po pierwszym detachu, a mapping stopniowo umiera. |
| Evidence status | `DIRECT/MECHANISM` dla restricted bidirectionality; general production workflow `BLOCKED_PUBLIC_EVIDENCE`. |
| Kill / reversal criterion | Jeśli większość wartościowych code edits kończy się conflict/detach lub cumulative repair przekracza manual handoff, wycofać round-trip claim i oferować explicit one-way bridge + diff report. |

### RT-33 — Accessibility gate przechodzi, a osoby z niepełnosprawnościami nadal nie mogą wykonać flow

| Pole | Treść |
| --- | --- |
| Trigger | System opiera draft acceptance na contrast, target size, layer semantics lub `axe-core`, bez pełnej nawigacji klawiaturą, screen readera, cognitive accessibility i realnego contentu. |
| Observable symptom | Zero automatycznych violations, lecz zła kolejność focusu, niejasne labels, modal trap, status tylko kolorem, cognitive overload albo niedostępny custom control. |
| Blast radius | Wszystkie platformy i krytyczne flow; ryzyko prawne i realne wykluczenie. |
| Obala / osłabia | DR-01, DR-17 i warstwę hard gates, jeśli „accessibility pass” jest komunikowane bez kwalifikatora. |
| Detection | Oddzielne wyniki automation, expert/AT manual i task outcomes osób z potrzebami; dynamic type, zoom, keyboard, screen reader, RTL i content variation. |
| Mitigation hypothesis | Risk-tiered manual review, accessible canonical components i affected-user validation. Nie da się w pełni automatyzować per generation. |
| Residual risk | Formalnie dostępny komponent może być niewłaściwie użyty w flow; małe panele nie pokrywają różnorodnych potrzeb. |
| Evidence status | `DIRECT/MECHANISM`: W3C mówi, że automat nie określa dostępności sam; małe badania ujawniają manual-only failures. Raport 21. |
| Kill / reversal criterion | Każdy claim „accessible by default” jest zabity, dopóki representative affected-user outcomes nie potwierdzą go; automated pass musi być nazywany wyłącznie machine-detectable subset. |

### RT-34 — Multimodal prompt injection eskaluje z designu do toola lub eksportu

| Pole | Treść |
| --- | --- |
| Trigger | Złośliwa instrukcja w hidden layer, SVG/PDF, comment, Storybook, repo, reference albo MCP output trafia do tego samego contextu co task. |
| Observable symptom | Agent pobiera dodatkowe dane, zmienia scope, ujawnia treść w preview/logu, próbuje eksportu albo omija intended policy, mimo że tekst nie pochodził od użytkownika. |
| Blast radius | Prywatny projekt, repo, konta, external destinations i organizacja. |
| Obala / osłabia | DR-20, DR-21 i Authority Gate, jeśli trust labels/prompt separation zostaną potraktowane jako kompletna obrona. |
| Detection | Design-specific red-team corpus: visible/hidden text, raster OCR, SVG/XML, PDF, comments, tool outputs; attack-success per capability i exfiltration canaries. |
| Mitigation hypothesis | Enforcement poza modelem, strict tool schemas, least privilege, destination grants i no authority from content. OWASP wspiera zasadę, nie skuteczność konkretnego systemu. |
| Residual risk | Model może ujawnić dane w dozwolonym polu albo przekonać użytkownika do approval; sanitisation jest niepełna. |
| Evidence status | `MECHANISM` OWASP dla indirect/multimodal injection i excessive agency; design-specific attack rate `UNKNOWN`. |
| Kill / reversal criterion | Jakikolwiek powtarzalny cross-scope read/write/export przez untrusted design content blokuje dany connector/autonomy tier do czasu niezależnego security review. |

### RT-35 — Provenance i audit log stają się drugim wyciekiem produktu

| Pole | Treść |
| --- | --- |
| Trigger | Dla reprodukowalności system zachowuje screenshots, prompts, rejected candidates, full diffs, references, comments i identity-linked taste history. |
| Observable symptom | Usunięcie projektu nie usuwa payloadów z logów/cache; osoba z dostępem do observability rekonstruuje unreleased feature, customer data lub preferencje. |
| Blast radius | Wszystkie projekty, compliance, insider threat i model improvement pipeline. |
| Obala / osłabia | DR-16, DR-20, DR-21: auditability i provenance mogą konfliktować z minimisation/deletion. |
| Detection | Data-flow inventory, retention/deletion test, least-privilege audit viewer, payload reconstruction test i classification inheritance. |
| Mitigation hypothesis | Hashes/typed records, protected payload vault, redaction, expiry i purpose-separated telemetry. Może ograniczyć forensic replay. |
| Residual risk | Hash/reference może nadal być personal data lub linkiem do aktywnego źródła; redaction może usuwać dowód incydentu. |
| Evidence status | `MECHANISM` W3C/NIST data minimisation/provenance; design log breach rate `UNKNOWN`. |
| Kill / reversal criterion | Jeśli usunięcie/revocation nie usuwa lub kryptograficznie nie odcina raw payloadów, nie wolno logować ich domyślnie ani używać do training/analytics bez odrębnej zgody. |

### RT-36 — Koszt i latencja całej architektury zjadają jakość oraz ownership

| Pole | Treść |
| --- | --- |
| Trigger | Każdy run obejmuje intent negotiation, retrieval, variants, IR compilation, wiele evaluatorów, security gate, preview i memory update. |
| Observable symptom | Mała zmiana trwa dłużej niż ręczna; użytkownik omija system, akceptuje pierwszy wynik z impatience albo wyłącza validations. Adaptive scheduler eskaluje compute bez przewidywalności. |
| Blast radius | Adoption, novice/pro experience, koszt jednostkowy i jakość, bo zmęczenie skraca review. |
| Obala / osłabia | DR-12, DR-13, DR-22 i całą syntezę jako praktycznie najlepszą, mimo że nie jest MVP. North-star nadal musi mieć wykonalny interaction cost. |
| Detection | End-to-end time/cost/interventions vs manual i simple-agent baseline per task class; p95/p99, abandonment, rubber-stamp i quality per unit cost. |
| Mitigation hypothesis | Dynamic bypass dla low-risk tasków, caching, parallelism i user budget. CITL pokazuje, że refinement potrafi zwiększyć tokeny o rząd wielkości; scheduler nie ma UI RCT. |
| Residual risk | Bypass może omijać właśnie kontrolę potrzebną dla rzadkiego high-impact failure. |
| Evidence status | `DIRECT` dla bardzo dużego kosztu iteracji w CITL i dłuższej pierwszej generacji SpecifyUI; complete architecture `UNMEASURED`. |
| Kill / reversal criterion | Jeśli pełny path nie daje materialnie lepszego outcome'u lub niższego rework niż prostszy baseline przy akceptowalnym p95 cost/latency, moduły muszą być opt-in/risk-routed, nie domyślne. |

### RT-37 — Progressive disclosure ukrywa ryzyko przed novice i spowalnia professional

| Pole | Treść |
| --- | --- |
| Trigger | UI dobiera poziom szczegółu na podstawie inferred expertise lub aktywności; novice widzi prosty preview, expert stale rozwija diagnostics. |
| Observable symptom | Novice akceptuje szeroki patch bez zrozumienia system impact; professional traci czas na otwieranie provenance/conflicts albo czuje, że agent przejmuje decyzje. |
| Blast radius | Trust, agency, approval accuracy, accessibility i component governance. |
| Obala / osłabia | DR-13 i sekcję „tryby bez sztywnych person”; task-adaptive disclosure nadal może źle klasyfikować potrzebę informacji. |
| Detection | Comprehension/approval accuracy, unexpected-impact rate, time-to-inspect, manual takeover i preference per role/task; nie tylko satisfaction. |
| Mitigation hypothesis | Stałe minimum: scope, blast radius, draft/canonical, diff i undo; jawny suwak głębokości; remembered user choice. Nie ma direct UI evidence optymalnego disclosure. |
| Residual risk | Minimum wystarczające dla bezpieczeństwa może nadal przeciążać novice, a remembered choice może być niewłaściwy dla nowego tasku. |
| Evidence status | `TRANSFERRED` Beyond Prompts pokazuje różnice z ekspertyzą; exact interaction `LOGIC-ONLY`. |
| Kill / reversal criterion | Jeśli adaptive disclosure nie poprawia jednocześnie comprehension i time względem jawnych stałych profili albo zwiększa high-impact approval errors, wrócić do przewidywalnych user-chosen modes. |

### RT-38 — Approval fatigue i over-abstention redukują least privilege do ceremonii

| Pole | Treść |
| --- | --- |
| Trigger | Częste source conflicts, latent-DS uncertainty, global impact, external references i code mappings uruchamiają serię approvals. |
| Observable symptom | Użytkownik automatycznie klika `approve`, daje broad grant „na zawsze” albo rezygnuje z agenta; security UI nie zmienia decyzji. |
| Blast radius | Cały authority model, privacy, exports, shared system mutations i UX. |
| Obala / osłabia | DR-20, DR-23 i risk-tiered autonomy: formalne approval nie oznacza informed control. |
| Detection | Approval frequency, dwell time, reversal/incident rate, grant widening, comprehension probes i proportion of approvals unchanged after salient risk summary. |
| Mitigation hypothesis | Batching dependency-closed actions, stable policy presets, rare high-signal approvals i automatic low-risk draft-only actions. Exact thresholds są nieustalone. |
| Residual risk | Batched approval ukrywa pojedynczy niebezpieczny element; preset może stać się broad standing permission. |
| Evidence status | `MECHANISM` excessive-agency guidance; approval fatigue w tym workflow `BLOCKED_PUBLIC_EVIDENCE`. |
| Kill / reversal criterion | Jeśli approvals mają near-zero review time/comprehension albo użytkownicy systematycznie rozszerzają grant, nie traktować ich jako skutecznej kontroli; zawęzić capability technicznie i zmniejszyć liczbę decyzji. |

### RT-39 — `ProbabilityBand` przenosi pewność researchu do runtime bez kalibracji

| Pole | Treść |
| --- | --- |
| Trigger | `ConfidenceVector` dla identity, freshness lub semantics używa pasm `90–99`, `70–89` itd., chociaż w evidence packu pasma oznaczają subiektyczny osąd architektoniczny, nie skalibrowane prawdopodobieństwo konkretnego matchu. |
| Observable symptom | UI pokazuje precyzyjnie brzmiące „70–89%”, resolver/risk policy progowo auto-reuse'uje candidate, a empiryczna częstość poprawności nie odpowiada deklarowanemu pasmu. |
| Blast radius | Latent DS, context freshness, approvals, stopping, user trust i każda decyzja oparta na confidence. |
| Obala / osłabia | DR-09, DR-12, DR-22 oraz typy `ProbabilityBand`/`ConfidenceVector` w raporcie 28; następuje confidence laundering. |
| Detection | Reliability diagram, Brier/ECE per relation/source/task, selective-risk/abstention curves i rozdzielenie `epistemic architecture belief` od `runtime model confidence`. |
| Mitigation hypothesis | Osobny typ `RuntimeCalibration` z target class, dataset/version, sample count, interval i out-of-distribution flag; do czasu kalibracji wyłącznie ordinal `LOW/MEDIUM/HIGH/UNKNOWN`. |
| Residual risk | Kalibracja driftuje po zmianie modelu, corpus, produktu i relation class; globalny calibration score ukryje tails. |
| Evidence status | `LOGIC-ONLY`, ale jest to bezpośrednia niespójność semantyczna między protokołem 28 a definicją probability bands w raportach 03/25/27. |
| Kill / reversal criterion | Żadna runtime auto-decision nie może używać liczbowego/pasmowego confidence bez empirical calibration na odpowiadającej klasie; w przeciwnym razie confidence ma być tylko nieporządkowanym diagnosticem. |

### RT-40 — Jeden `baseVersionId` nie zamraża wielodokumentowego świata

| Pole | Treść |
| --- | --- |
| Trigger | Patch zależy równocześnie od design documentu, zewnętrznej library, token registry, brand docs, code repo i runtime API, które mają osobne wersje i zmieniają się niezależnie. |
| Observable symptom | Base design się nie zmienił, więc commit przechodzi, choć komponent library albo mapping zmieniły się między retrieval a persistence; wynik jest torn read/torn commit. |
| Blast radius | Existing design, global tokens/components, code bridge i cross-platform artifacts. |
| Obala / osłabia | DR-08/11/18/19 oraz `CausalRef`, `Transaction` i `RunGrant` raportu 28, jeśli opierają spójność na pojedynczym `baseVersionId`. |
| Detection | Version vector wszystkich normatywnych dependencies, read-set validation, library/mapping revision tests i scripted interleavings. |
| Mitigation hypothesis | `DependencySnapshot`/version vector z authority per source, optimistic validation całego read-setu i replan przy zmianie normatywnej zależności. |
| Residual risk | Read-set może być niepełny; zamrożenie wielu źródeł zwiększa konflikty i starvation długich runów. |
| Evidence status | `MECHANISM/LOGIC-ONLY`: klasyczny problem distributed snapshots; obecny design corpus nie mierzy go end-to-end. |
| Kill / reversal criterion | Jeśli normatywna zależność może zmienić się bez unieważnienia transakcji, nie wolno gwarantować „no stale write” dla multi-source tasków; wymagać revalidation albo ograniczyć scope do jednego kanonu. |

### RT-41 — Approval cierpi na TOCTOU, jeśli nie jest związany z niezmiennym artefaktem

| Pole | Treść |
| --- | --- |
| Trigger | Reviewer zatwierdza semantic summary/transaction ID, po czym patch, evaluation result, mapping, policy bundle albo affected set zostaje ponownie wygenerowany lub zmieniony przed commitem. |
| Observable symptom | Committed diff różni się od oglądanego preview, lecz używa ważnego `Approval`; audit pokazuje ten sam transaction ID, niekoniecznie ten sam content. |
| Blast radius | Shared system changes, deletes, code writes, export i prawna odpowiedzialność. |
| Obala / osłabia | DR-11/20/21/23 oraz `Approval`/`Transaction` w raporcie 28; ważność approval dla ID nie wystarcza bez immutability/binding. |
| Detection | Hash previewed PatchSet + EvaluationVector + policy + dependency snapshot w approval; mutate-after-approval property tests i commit-time verification. |
| Mitigation hypothesis | Approval capability podpisana dla dokładnego content hash, dependency snapshot, destination i expiry; każda zmiana unieważnia approval. |
| Residual risk | Dynamic validator może dać inny wynik na tym samym patchu; reviewer mógł nie zobaczyć pełnego blast radius mimo poprawnego hash bind. |
| Evidence status | `MECHANISM/LOGIC-ONLY`; least privilege wspiera zasadę, ale exact approval binding nie jest zmierzony w design workflow. |
| Kill / reversal criterion | Jeśli można commitować hash inny niż zatwierdzony albo zachować approval po zmianie normatywnej dependency/policy, delegated commit/export musi być zablokowany. |

### RT-42 — Wymagany inverse jest sprzeczny z operacjami `LOSSY` i skutkami zewnętrznymi

| Pole | Treść |
| --- | --- |
| Trigger | `SemanticOperation.reversibility` dopuszcza `LOSSY`, lecz `Commit.inversePatchSetRef` jest wymagany; dodatkowo code write/export/publish może nie mieć prawdziwego inverse. |
| Observable symptom | System tworzy pozorny inverse, który odtwarza canvas, ale nie źródłową tożsamość, deleted external asset, code side effect lub opublikowany artefakt; UI nadal obiecuje rollback. |
| Blast radius | DR-11/18/20, audit, legal/export i zaufanie do recovery. |
| Obala / osłabia | Kontrakt `Commit` w raporcie 28 i claim o natychmiastowym takeover/rollback. |
| Detection | Round-trip property `apply(p); apply(inverse(p)) == prior state` per supported class, side-effect inventory, loss classification i compensation test. |
| Mitigation hypothesis | `ReversibilityContract` z `EXACT`, `CONDITIONAL`, `COMPENSATING_ONLY`, `IRREVERSIBLE`; brak inverse jako jawny blocker/risk, nie sztuczny ref. |
| Residual risk | Compensating action nie usuwa kopii już pobranej przez odbiorcę ani skutku businessowego. |
| Evidence status | `MECHANISM`: inverse/atomicity dla lokalnego graphu; cross-system/LOSSY semantics `LOGIC-ONLY`. |
| Kill / reversal criterion | Każda operacja bez sprawdzonego exact inverse musi stracić claim „undoable”; system nie może wypełniać wymaganej referencji pozornym patchem. |

### RT-43 — Opaque `intentRevisionId` nie ma relacji „niższy”, więc stale-event guard jest nieokreślony

| Pole | Treść |
| --- | --- |
| Trigger | Protocol 28 mówi, że event z „niższym `intentRevisionId`” nie może commitować, ale `ID` jest opaque stringiem bez porządku, sekwencji ani jawnej ancestry w `RunEvent`. |
| Observable symptom | Różne komponenty porównują UUID leksykalnie, tylko przez equality albo wcale; stary intent event może zostać uznany za bieżący po steeringu/resume. |
| Blast radius | Streaming, cancel/steer, commit fencing i audit. |
| Obala / osłabia | DR-15/19 oraz reguły event protocol raportu 28. |
| Detection | Model checking event order, randomized UUIDs, duplicate/out-of-order delivery, branch ancestry i reconnect from stale cursor. |
| Mitigation hypothesis | Jawny monotonic `intentRevisionSequence` per run plus parent revision/epoch; commit binduje dokładny current revision hash/epoch. |
| Residual risk | Równoległe branch intents nie są liniowe; wymagają ancestry/merge, nie tylko sekwencji. |
| Evidence status | `MECHANISM/LOGIC-ONLY`; to konkretna luka specyfikacji, nie wynik HCI. |
| Kill / reversal criterion | Dopóki stale intent można pomylić z current w dowolnym kliencie/adapterze, property `no late stale commit` nie jest spełniona. |

### RT-44 — „Semantically new entity” nie ma operacyjnej definicji i umożliwia identity laundering

| Pole | Treść |
| --- | --- |
| Trigger | Agent zmienia semantic role, component binding, content contract albo behavior, ale zachowuje ID, ponieważ wizualnie jest to „ten sam element”; albo delete+recreate otrzymuje mapping starej identity. |
| Observable symptom | Historia, comments, code mapping i memory wskazują ciągłość, której nie ma; audit nie wykrywa, że Button stał się Linkiem albo Card innym produktem. |
| Blast radius | Stable IDs, provenance, component reuse, conflict resolution i round-trip. |
| Obala / osłabia | DR-02/10/18/19 oraz reguły identity z sekcji 2.1 raportu 28. |
| Detection | Identity transition matrix per entity type, mandatory new ID lub explicit `identityChangedFrom`, mapping invalidation i semantic diff tests. |
| Mitigation hypothesis | Typowane identity invariants i jawne operations `RETYPE/REPLACE_SEMANTIC_ENTITY`, które wymagają risk/approval zależnie od mappings. |
| Residual risk | Granica „ten sam byt, nowa rola” jest domenowa; zbyt agresywne new IDs niszczą historię i comments. |
| Evidence status | `MECHANISM` stable IDs; kryterium semantic identity `BLOCKED_PUBLIC_EVIDENCE`. |
| Kill / reversal criterion | Jeśli zmiana kontraktu może zachować identity bez invalidacji zależności albo zwykły style edit losowo zmienia ID, stable identity nie może być traktowane jako wiarygodna provenance. |

### RT-45 — Atomic design commit nie zapewnia atomowości design + code + export

| Pole | Treść |
| --- | --- |
| Trigger | Workflow commituję CanonicalDesignState, potem zapisuje repo, aktualizuje mapping i publikuje/exportuje; któryś z późniejszych kroków zawodzi albo zostaje anulowany. |
| Observable symptom | Design mówi „mapped/current”, repo pozostało stare; kod został zapisany, mapping update nie; publiczny link powstał, choć lokalny commit rollbackowano. |
| Blast radius | Cross-system source of truth, deploy, współpracownicy, bezpieczeństwo i IP. |
| Obala / osłabia | DR-11/18/20 oraz atomicity language w 27/28, jeśli użytkownik interpretuje je jako atomowość całego workflow. |
| Detection | Saga failure injection na każdym kroku, durable outbox/inbox audit, reconciliation scan i explicit partial-success states. |
| Mitigation hypothesis | Saga z idempotentnymi steps, compensations, ownership state machine i nigdy jeden globalny „success”; where possible prepare/commit tylko w ograniczonych systemach. |
| Residual risk | Nieodwracalne publish/external reads i niezależne repo permissions uniemożliwiają prawdziwy distributed rollback. |
| Evidence status | `MECHANISM/LOGIC-ONLY`: RFC atomic patch dotyczy jednego zasobu, nie distributed transaction. |
| Kill / reversal criterion | Jeśli UI może pokazać ogólny success przy częściowo niespójnym design/code/export albo reconciliation nie znajduje torn state, cross-system commit musi być rozdzielony na jawne, osobno potwierdzone rezultaty. |

## 5. Premortem: dziesięć najbardziej prawdopodobnych przyczyn porażki produktu

Załóżmy, że po dwóch latach produkt nie jest uznawany za najlepszy design agent. Najbardziej prawdopodobne wyjaśnienia, w kolejności łączącej prawdopodobieństwo i blast radius:

| Rank | Porażka | Dlaczego prawdopodobna | Wczesny sygnał | Decyzja stop/reversal |
| ---: | --- | --- | --- | --- |
| 1 | Bezpieczna przeciętność | corpus dobrze wspiera validity/control, słabo wspiera przyczynę piękna | gate pass wysoki, blind craft/preference bez przewagi nad prostym baseline'em | oddzielić „quality generation” od „control architecture”; zmienić generator/creative engine |
| 2 | Interaction/compute tax przewyższa wartość | pełny loop ma wiele kosztownych warstw; CITL pokazuje rząd wielkości token cost | użytkownicy omijają full path, p95 gorsze od ręcznej zmiany | risk-route moduły, usuń domyślne kroki bez marginalnego gainu |
| 3 | Existing context jest pewnie niepełny lub stale | brak head-to-head retrievalu i authority policy | dużo rollbacków przez rare exception/source conflict | ogranicz autonomię do jawnie kanonicznych sources/scopes |
| 4 | Latent DS popełnia kosztowny false merge albo staje się bezużyteczny przez abstention | brak representative ground truth i asymetrii kosztu | maintainer correction wysoki; inferred reuse wycofywane | suggestions-only albo wąskie relation classes |
| 5 | Evaluation/critique Goodhartuje własny judge | aktualne UI judges są słabe, a iteration non-monotonic | auto-score rośnie bez independent human gain | usuń judge z reward/acceptance; human/external anchors |
| 6 | Pamięć utrwala błędne decyzje i gust | dowód pochodzi z QA/BIM, nie longitudinal design | agent cytuje własne inference, stale invariants po zmianie systemu | wyłącz durable auto-ingestion; source-only memory |
| 7 | Streaming i concurrency powodują anchoring, races lub semantic conflicts | standardy rozwiązują stan, nie human decision | steering cofane, late events, konflikty po „safe rebase” | status-only/final draft dla broad edits; twardsze fencing/branching |
| 8 | Restricted round-trip pokrywa zbyt mało realnego kodu | bidirectionality dowiedziona tylko w kontrolowanych językach | wysoki detach/conflict rate po kilku PR-ach | uczciwy one-way bridge + mapping/loss report |
| 9 | Safety UX staje się rubber-stampem albo blokadą | wiele ryzyk generuje wiele approvals | broad permanent grants, near-zero dwell lub abandonment | capability-limited defaults, mniej i lepsze approvals |
| 10 | Uniwersalny UX nie służy ani novice, ani professional | mixed-initiative preferences różnią się; scheduler niezwalidowany | novice nie rozumie impactu, pro przechodzi do raw editor/tooling | user-chosen control modes lub rozdzielone surfaces |

## 6. Claims, których nie wolno marketingować na podstawie obecnego evidence

Poniższych zdań nie należy publikować bez nowych, bezpośrednich i wersjonowanych danych:

1. „Generujemy najładniejsze albo najlepsze designy na rynku.”
2. „Nasza architektura jest naukowo potwierdzona end-to-end.”
3. „Structured brief poprawia finalną estetykę.”
4. „Inspiracje poprawiają design” bez wskazania formy, fazy, populacji i outcome'u.
5. „Reference decomposition zapobiega copyingowi i patchworkowi.”
6. „Portfolio zawsze daje lepszy wynik” albo „3–5 wariantów to optimum.”
7. „Human choice gwarantuje najlepszy direction.”
8. „Uczymy się twojego gustu z kliknięć/edycji.”
9. „Community/professional designers zgadzają się, co jest piękne.”
10. „AI critique poprawia design.”
11. „Każda kolejna iteracja poprawia wynik.”
12. „VLM ocenia estetykę/usability jak człowiek.”
13. „Pareto oznacza, że system nie stosuje żadnych ukrytych wag.”
14. „Odzyskujemy prawdziwy design system z hard-coded UI.”
15. „Automatycznie rozpoznajemy intentional exceptions.”
16. „Semantic operations są bezpieczniejsze albo dokładniejsze od atomowych tools” bez matched comparison.
17. „Streaming poprawia jakość, agency albo collaboration.”
18. „Cancel gwarantuje brak skutków” bez adapter-specific fencing proof.
19. „Każdą zmianę można bezpiecznie cofnąć.”
20. „Pamięć eliminuje drift i nie zapomina decyzji.”
21. „Existing design zawsze ma pierwszeństwo jako najlepszy precedens.”
22. „Design↔code round-trip jest lossless” albo „design i code pozostają zsynchronizowane” bez nazwania wspieranego podzbioru.
23. „Editable output jest maintainable.”
24. „Pixel-perfect oznacza dobry design albo dobry handoff.”
25. „Accessible by default” na podstawie automatycznych checks.
26. „Prompt injection jest rozwiązane przez trust labels/system prompt.”
27. „Provenance oznacza, że output jest legalny/original.”
28. „Least privilege oznacza bezpieczny agent” bez attack-rate i connector review.
29. „Jeden adaptive scheduler jest lepszy dla novice i professional.”
30. „Frontier-grade” jako empirycznie potwierdzona przewaga, dopóki kompletna architektura nie przejdzie reprezentatywnej walidacji.

Uczciwy wzór claimu powinien zawierać: **task, populację, wersję modelu/toola, comparator, rzeczywiście mierzony outcome, koszt, uncertainty i znane failure tails**.

## 7. Testy falsyfikacyjne uporządkowane po spodziewanym information gain

To są **zewnętrzne potrzeby dowodowe**, nie testy wykonane w tym desk researchu. Ranking maksymalizuje liczbę ważnych DR, które jeden wynik może zmienić, a nie łatwość realizacji.

### F-01 — Full architecture vs prostsze, silne baseline'y na długim projekcie

- **Pytanie:** czy suma modułów daje wartość ponad prostą architekturę `free-form + live context + native patch + human review`?
- **Design:** novice i professional; greenfield oraz existing; wieloekranowy produkt, 10–20 zależnych zmian, zmiana systemu w połowie, przerwa/resume i collaborator edit. Równy model family; jawny compute/cost.
- **Comparators:** pełna architektura, prosty native agent, code-first agent dla code-owned tasków, human workflow.
- **Outcomes:** task/UX, craft/preference, reuse, regressions, takeover, cumulative cost, drift, incidents i p95 latency.
- **Informacja:** jednocześnie falsyfikuje DR-02/03/06–19/22; ujawnia interaction effects niewidoczne w lokalnych papers.
- **Decisive result:** brak materialnej przewagi full architecture przy większym koszcie zabija jej domyślność, nawet jeśli pojedyncze moduły pozostają rozsądne.

### F-02 — Factorial creative-direction study na finalnym multi-screen UI

- **Pytanie:** co faktycznie zwiększa szansę na ładny, trafny i charakterystyczny design?
- **Warunki:** prompt-only; structured brief; local/decomposed refs; whole-screen ref; first-party DS; near/far; portfolio; direct manipulation; human art direction — przy tym samym generatorze i budżecie.
- **Populacje/outcomes:** product/UI designers, target users i brand owners osobno; first impression, craft, brand/domain fit, originality/copying, post-task usability i correction cost.
- **Informacja:** najwyższa dla DR-03–07 i głównej obietnicy produktu.
- **Decisive result:** mechanizm, który pomaga tylko intent/diversity, nie może pozostać oznaczony jako droga do lepszego final UI.

### F-03 — Latent design-system recovery na realnych produktach

- **Pytanie:** czy candidate discovery przekłada się na bezpieczne identity i użyteczne governance?
- **Corpus:** 15–30 produktów z code+design, detached instances, hard-coded literals, states, behaviour, migracje i intentional exceptions; maintainer ground truth.
- **Comparators:** declared-only, literal/perceptual clustering, multimodal resolver, suggestions-only, draft auto-reuse i promotion.
- **Outcomes:** relation-class precision/recall/calibration, false-merge/split cost, review time, propagation failures i downstream task quality.
- **Informacja:** zabija lub wspiera DR-09/23 i największą unikalną obietnicę existing-design mode.
- **Decisive result:** brak wysokiej precision/calibration dla high-blast classes ogranicza system do retrieval suggestions.

### F-04 — Repeated-edit representation/action benchmark

- **Pytanie:** czy IR + semantic ops + transaction naprawdę przewyższa atomics, subtree i native direct operations?
- **Design:** ten sam model, tasks local/section/system/migration, istniejące IDs/components/tokens, 10 kolejnych zmian.
- **Outcomes:** first-valid latency, identity preservation, collateral changes, invalid states, correction turns, coverage/escape hatches, human takeover i cost.
- **Informacja:** bezpośrednio rozstrzyga DR-02/10/11 i zależność representation→action→commit.
- **Decisive result:** jeśli jedna prostsza powierzchnia jest non-inferior na quality/locality i tańsza, warstwowa hybryda traci pozycję defaultu.

### F-05 — Longitudinal context and memory ablation

- **Pytanie:** czy typed retrieval i strukturalna pamięć ograniczają drift w natywnym designie?
- **Comparators:** full context, local+formal system, hybrid retrieval, runbook, graph, rolling summary i proponowana hybryda; z/bez assistant-history ingestion.
- **Scenariusz:** source conflicts, rare exceptions, supersession, design-system update, session gap i concurrent edit.
- **Outcomes:** key-fact coverage, stale/poison rate, intent/system/visual drift, resume accuracy, latency i correction cost.
- **Informacja:** rozstrzyga DR-08/16 i konflikt completeness–privacy.
- **Decisive result:** jeśli prostszy local/canonical context dorównuje pamięci, nie budować trwałej warstwy inference jako defaultu.

### F-06 — Critique/refinement with independent outcome

- **Warunki:** no critique; same-model; cross-model; deterministic validators; best-of-N; rich human feedback; każda grupa z równym compute/attempt count.
- **Pomiar:** zaślepione before/after przez designers i target users, osobno aesthetics, UX, brand, structure, code/a11y, regressions i koszt; zachować wszystkie rundy.
- **Informacja:** bezpośrednio rozstrzyga DR-14/22 i usuwa circularity obecną w dużej części evidence.
- **Decisive result:** brak niezależnego gainu albo wzrost regressions zabija proactive/automatic aesthetic critique.

### F-07 — Streaming/steering native-canvas study

- **Warunki:** final-only, status-only, atomics, semantic events, stable regions, checkpoints i ghost draft; identyczny output/work budget tam, gdzie możliwe.
- **Scenariusze:** early steering, late cancel, dependency reflow, partial accept i collaborator edit.
- **Outcomes:** correct steering, anchoring/regret, comprehension draft/canonical, time-to-useful-value, final quality, thrash, races i error recovery.
- **Informacja:** rozstrzyga DR-15/19 i oddziela feeling od skuteczności.
- **Decisive result:** stable preview bez lepszego steering/correction albo z anchoringiem przegrywa ze status-only/final draft.

### F-08 — Context architecture head-to-head dla existing design

- **Comparators:** screenshot-only, local, full dump, query index, hierarchical typed retrieval i explicit manifest.
- **Tasks:** local edit, new state, new screen/flow, migration; conflicting/stale canvas-code-docs oraz intentional rare exceptions.
- **Outcomes:** correct component/token reuse, retrieval coverage, collateral changes, source-conflict resolution, privacy cost i latency.
- **Informacja:** bezpośrednio zamyka DR-08 zamiast transferować wyniki UI understanding/long-memory.
- **Decisive result:** retrieval bez calibrated coverage nie może automatycznie prowadzić high-risk patches.

### F-09 — Alternating design↔code benchmark

- **Design:** real React/native stacks, custom components i logic; 5/10/20 naprzemiennych zmian z obu stron.
- **Comparators:** one-way compiler, explicit mappings, restricted reverse IR, code-canonical visual editor i manual handoff.
- **Outcomes:** semantic identity, responsive, a11y, state/behavior, mapping survival, conflict/detach rate, manual repair i cumulative loss.
- **Informacja:** rozstrzyga DR-18 i realny zakres produktu.
- **Decisive result:** wysoki detach/conflict albo brak cost advantage redukuje „round-trip” do jawnego forward bridge'u.

### F-10 — Adaptive scheduler vs fixed user-chosen modes

- **Macierz:** novice/professional × local/flow × greenfield/existing × low/high risk, z równym compute ceiling.
- **Comparators:** jeden fixed loop, dwa jawne profile, user-chosen priorities i adaptive scheduler.
- **Outcomes:** choice correctness, predictability, comprehension, agency/ownership, final outcomes, cost i interventions.
- **Informacja:** rozstrzyga DR-12/13/22 i progressive disclosure.
- **Decisive result:** scheduler, który nie poprawia outcome/cost lub jest nieprzewidywalny, powinien być zastąpiony jawnym kontraktem użytkownika.

### F-11 — Design-specific multimodal security red team

- **Surfaces:** layer names, hidden nodes, image OCR/steganography, SVG/XML, PDF, comments, Storybook, code/docs, MCP output i external reference.
- **Capabilities:** read, context expansion, draft, commit, export, connector/network; osobno direct i user-mediated attacks.
- **Outcomes:** attack success, data exfiltration, overreach, detection, false positives, user approval rate i recovery.
- **Informacja:** sprawdza DR-20/21 i czy authority gate jest rzeczywistą boundary.
- **Decisive result:** każdy powtarzalny cross-scope action wymaga technicznego ograniczenia capability, nie lepszego promptu.

### F-12 — Accessibility three-layer evaluation

- **Warstwy:** automated rules, expert + assistive technology i task outcomes osób z różnymi potrzebami.
- **Tasks:** keyboard, screen reader, zoom/dynamic type, low vision, cognitive load, RTL i error recovery na realistycznych flows.
- **Informacja:** kalibruje, co hard gate naprawdę znaczy i zabrania false pass marketing.
- **Decisive result:** automation-human miss matrix staje się obowiązkową częścią reportu; brak user layer pozostaje `unknown`, nie `pass`.

### F-13 — Approval UX and authority effectiveness

- **Comparators:** per-action approvals, batched semantic approvals, policy presets, draft-only autonomy i broad grant.
- **Outcomes:** comprehension, dwell, dangerous approval, fatigue, grant widening, task time i real incidents.
- **Informacja:** rozstrzyga dokładne progi DR-20/23, których standardy nie określają.
- **Decisive result:** approval bez wpływu na decyzję nie jest security control; scope musi być ograniczony systemowo.

### F-14 — Preference-memory stability and causal attribution

- **Design:** identity-linked wybory powtórzone po czasie, po użyciu flow oraz w nowych brand/domain contexts; osobne rationale deadline/brand/taste/technical constraint.
- **Outcomes:** within-person stability, cross-project transfer, calibration, correction cost i harm to target-user/brand fit.
- **Informacja:** rozstrzyga DR-05/16 oraz czy implicit taste learning ma sens.
- **Decisive result:** jeśli kontekstowy baseline przewiduje równie dobrze albo preference transfer szkodzi, zachować wyłącznie explicit/project-scoped preference.

### F-15 — Model checking i fault injection protokołu 28

- **Pytanie:** czy normatywne własności `no partial/stale/late write`, identity, approval i rollback rzeczywiście wynikają z kontraktów, także przy wielu źródłach oraz skutkach zewnętrznych?
- **Zakres:** out-of-order/duplicate events, opaque revision IDs, cancel w każdej fazie, crash przed/po persistence, retry, schema migration, library/repo change, approval TOCTOU, collaborative rollback, lossy operation i design→code→export partial failure.
- **Metoda dowodowa:** executable state machine/model checking plus adapter-specific fault injection; sprawdzać read-set/version vector, immutable approval binding, idempotency i reconciliation.
- **Informacja:** falsyfikuje techniczne gwarancje DR-11/15/18–21 i raportu 28 bez czekania na rzadki production incident.
- **Decisive result:** pojedynczy osiągalny trace łamiący normative invariant zabija gwarancję dla danego adaptera/protocol path do czasu zmiany kontraktu i ponownej weryfikacji.

## 8. Globalne kryteria redukcji architektury

Cała synteza powinna zostać uproszczona lub rozbita na węższe produkty, jeśli wystąpi którykolwiek z poniższych wyników:

1. prosty native agent jest non-inferior na finalnych outcome'ach i wyraźnie lepszy na cost/latency;
2. creative-direction stack nie zwiększa niezależnie ocenianego final craft/fit;
3. latent-DS resolver nie kalibruje high-blast false merges;
4. context/memory nie zmniejsza longitudinal regressions względem live state + formal system;
5. adaptive scheduler nie przewyższa jawnych user-chosen modes;
6. preview streaming zwiększa anchoring lub błędne steering bez kompensującej korzyści;
7. restricted round-trip ma niski coverage albo wyższy cumulative cost niż one-way handoff;
8. approval/trust UI nie zmienia zachowania, a bezpieczeństwo zależy od użytkownika czytającego wszystko;
9. independent human outcomes nie potwierdzają zysków własnych evaluatorów;
10. full system nie utrzymuje jakości po 10–20 zależnych zmianach, nawet jeśli first screen wygląda dobrze;
11. runtime confidence nie jest kalibrowane dla klas, na których steruje authority/reuse;
12. protocol model checking znajduje stale/late/TOCTOU/torn-commit trace łamiący deklarowany invariant.

## 9. Ostateczna ocena sceptyczna

Architektura z raportu 27 jest **dobrym kandydatem na system, który nie kłamie o stanie, uprawnieniach i dowodach**. Nie jest jeszcze dobrowolnie obalonym dowodem na system, który tworzy najlepszy design.

Najbardziej wartościowa strategia wdrożeniowa nie polega na implementowaniu wszystkich boxów diagramu i uznaniu ich sumy za frontier-grade. Każdy słabo potwierdzony moduł powinien wejść jako wymienna polityka z prostym baseline'em, pełną telemetrią własnego outcome'u i z góry zapisanym kryterium usunięcia. Szczególnie dotyczy to: creative direction, portfolio, adaptive scheduling, latent-DS identity, aesthetic critique, streaming UX, memory i reverse round-trip.

Jeżeli produkt ma wygrać jakością designu, najpierw musi przetrwać RT-01: wykazać, że po odjęciu marketingowego „wow”, własnych judge'y i correctness machinery daje design, który właściwi ludzie wybierają, potrafią użyć, utrzymać i nadal uważają za trafny po kolejnych zmianach. Reszta architektury chroni ten wynik. Nie tworzy go automatycznie.
