# Decision register — docelowy design agent

Stan: synteza na 2026-08-24. To nie jest opis MVP ani prognoza przyszłości. Każdy wybór oznacza najlepszą obecną hipotezę po uwzględnieniu dowodów, kontrdowodów i kosztu błędu.

## Legenda

- **Przyjęte** — dowody lub bezpieczeństwo pozwalają zamknąć decyzję na obecnym etapie.
- **Przyjęte warunkowo** — wariant prowadzi, lecz integracja lub transfer nie ma bezpośredniego potwierdzenia.
- **Otwarte** — corpus nie pozwala uczciwie wybrać jednej polityki; architektura musi zachować możliwość zmiany.
- **Prawdopodobieństwo** — osąd bayesowski/syntetyczny, nie częstość empiryczna.

## Macierz rozstrzygnięć

| ID | Decyzja | Wybór prowadzący | Status | Prawdopodobieństwo | Najważniejszy powód |
| --- | --- | --- | --- | ---: | --- |
| DR-01 | Cel jakości | twarde bramki + wektor jakości + Pareto | przyjęte warunkowo | 70–89% exact architecture; 90–99% przeciw scalarowi | różne outcome'y nie są zamienne; jeden judge nie jest wiarygodnym oraclem |
| DR-02 | Artefakt główny | natywny edytowalny graf dla design-owned properties; jawna peer authority dla code/runtime/DS | przyjęte warunkowo | 70–89% | użytkownik chce projekt, ale ownership zależy od property class; pełny round-trip nie jest udowodniony |
| DR-03 | Model wejścia | free-form → edytowalny brief → adaptacyjne pytania → direct manipulation | przyjęte warunkowo | 70–89% dla intent capture; 35–54% dla final beauty | prompt-only jest za słaby, a obowiązkowy formularz może obniżać completion |
| DR-04 | Inspiracja | referencje z rolą, zakresem i provenance; near/far rozdzielone | przyjęte warunkowo | 55–69% | przykłady jednocześnie pomagają i powodują fixation/copying |
| DR-05 | „Ładny” design | domain/brand fit + populacyjny prior + osobista preferencja + wybór człowieka | przyjęte warunkowo | 70–89% | taste jest częściowo mierzalny, ale agreement profesjonalistów jest niski |
| DR-06 | Greenfield planning | adaptacyjny plan produktu/flow przed kosztownym craftem | przyjęte warunkowo | 55–69% | spójność wymaga planu, lecz brak causal UI study optymalnej głębokości |
| DR-07 | Generowanie wariantów | małe portfolio tylko przy wysokiej niepewności kierunku | przyjęte warunkowo | 55–69% | parallel prototyping bywa lepszy, ale diversity nie gwarantuje jakości |
| DR-08 | Existing-design context | scoped hierarchical retrieval z wielu typed sources | przyjęte warunkowo | 55–69% | pixels-only i full dump są niewystarczające; źródła mogą być sprzeczne, lecz brak bezpośredniego strategy head-to-head |
| DR-09 | Nieformalny design system | candidate discovery + confidence/provenance + abstention | przyjęte dla discovery; identity otwarte | 70–89% discovery; 45–55% identity automation | podobieństwo nie ustanawia tożsamości; false merge ma duży blast radius |
| DR-10 | Reprezentacja akcji | intent/spec → semantic op → transactional patch → atomic escape hatch | przyjęte warunkowo | 70–89% | jedna granularność nie pasuje do wszystkich zmian |
| DR-11 | Commit | wersjonowany draft, walidacja, diff, atomowy commit, rollback | przyjęte warunkowo | 70–89% exact design protocol; 90–99% atomic all-or-none + base version | zapobiega half-state; preview/rollback UX nie ma direct design study |
| DR-12 | Agent loop | jeden adaptacyjny controller z plan/search/execute/validate/repair/select | przyjęte warunkowo | 55–69% | brak dowodu na stały loop albo konkretną liczbę agentów |
| DR-13 | Profile | jeden scheduler; UI pokazuje priorytet/autonomię/czas, nie dwie architektury | przyjęte warunkowo | 55–69% | mixed initiative zależy od tasku i doświadczenia; dwa profile nie są potwierdzone |
| DR-14 | Critique | validators dla mierzalnych defektów; aesthetic critique tylko advisory | przyjęte | 70–89% | lepszy komentarz nie oznacza lepszego designu; iteracja nie jest monotoniczna |
| DR-15 | Streaming | status + stabilne regiony/checkpoint previews + steer/cancel; canonical commit osobno | przyjęte warunkowo | 70–89% safety, 55–69% UX | streaming wpływa na wait/agency, nie ma dowodu final-quality |
| DR-16 | Pamięć | canonical artifact + typed evidence/decision/invariant/exception/failure stores | przyjęte warunkowo | 70–89% | raw history i rolling summary mogą tracić lub zatruwać fakty |
| DR-17 | Ewaluacja | outcome-specific gates, pairwise/rubrics, target populations, Pareto | przyjęte warunkowo | 70–89% exact architecture; 90–99% przeciw scalarowi | UI judge i professional consensus są zbyt słabe na jeden oracle |
| DR-18 | Design↔code | explicit mappings + forward compilers + restricted reverse patches + loss report | przyjęte warunkowo | 55–69% | round-trip działa w ograniczonych językach, nie dowolnym codebase |
| DR-19 | Współbieżność | izolowane drafts, stable IDs, typed conflict rules, rebase/merge preview | przyjęte warunkowo | 70–89% safety | scene graph ma różne konflikty niż tekst; LWW nie wystarcza wszędzie |
| DR-20 | Uprawnienia | read/draft/commit/export oddzielnie; least privilege poza modelem | przyjęte | 90–99% | prompt injection i excessive agency są realnymi klasami ryzyka |
| DR-21 | Referencje/IP | source/hash/owner/licence/role/transform log; similarity flag, nie legal oracle | przyjęte | 90–99% provenance | inspiracja i kopiowanie muszą być audytowalne; próg prawny zależy od kontekstu |
| DR-22 | Zatrzymanie | po gate'ach: marginal utility, regresja, budżet i checkpoint człowieka | przyjęte warunkowo | 55–69% | więcej iteracji może pogarszać inne osie; fixed-N nie jest uniwersalne |
| DR-23 | Promocja komponentów/tokenów | reuse może być sugerowane; mutacja systemu wymaga osobnej decyzji | przyjęte | 70–89% | reuse w drafcie i governance systemu mają inny blast radius |
| DR-24 | Motion | poza zakresem artefaktu i ewaluacji | przyjęte | 100% zakres | jawna decyzja użytkownika, nie wniosek badawczy |

### Claim spine decyzji

| Decyzje | Claim IDs |
| --- | --- |
| DR-01, DR-17 | `C0023,C0031–C0035,C0050–C0058` |
| DR-02 | `C0006,C0012,C0017–C0018,C0024–C0025,C0050` |
| DR-03 | `C0011,C0042–C0044` |
| DR-04 | `C0005,C0011,C0036–C0039` |
| DR-05 | `C0023,C0031–C0035` |
| DR-06, DR-07 | `C0027,C0040–C0041` |
| DR-08 | `C0006,C0017,C0045–C0049` |
| DR-09, DR-23 | `C0001–C0010` |
| DR-10 | `C0018,C0024–C0025,C0053,C0055` |
| DR-11, DR-15, DR-19 | `C0024–C0026` |
| DR-12, DR-13, DR-22 | `C0019,C0022,C0027,C0043` |
| DR-14 | `C0019–C0023` |
| DR-16 | `C0045–C0049` |
| DR-18 | `C0012–C0017` |
| DR-20 | `C0028–C0030` |
| DR-21 | `C0028–C0030,C0036–C0039` |
| DR-24 | scope decision; brak empirycznego claimu |

## Uzasadnienia i warunki odwrócenia

### DR-01 — jakość pozostaje wektorem

**Wybór.** Najpierw deterministyczne invariants i ograniczenia, potem osobne osie: intent/requirements, task/function, hierarchy/craft, aesthetics, brand/domain fit, originality, responsive, accessibility, system coherence/reuse, editability, maintainability, latency/cost i ownership. Kandydatów nie redukuje się do jednej sumy; wybór odbywa się na Pareto frontier z polityką zależną od zadania.

**Dowód.** `C0033–C0035`, `C0050–C0058`, `CT-008`, `CT-012`, raport 21.

**Odwróci.** Niezależna walidacja jednego modelu jakości, który przewiduje wszystkie docelowe outcome'y, zachowuje się stabilnie między populacjami i nie ukrywa regresji osi.

### DR-02 — natywny design jest źródłem prawdy użytkownika

**Wybór.** Canonical Design State zachowuje warstwy, constraints, komponenty, warianty, token bindings, content semantics, flows, states i responsive rules. Obrazy są obserwacją/preview, a kod osobnym mapped artifactem.

**Dowód.** `C0012–C0018`, `C0053–C0055`, raporty 15 i 23. Jest to częściowo wybór produktowy wynikający z celu użytkownika, nie uniwersalne twierdzenie dla wszystkich narzędzi.

**Odwróci.** Produkt, w którym repozytorium jest wyraźnie źródłem prawdy, a design jest wyłącznie projekcją; albo wykazany peer-state protocol z mniejszym driftem niż design-canonical.

### DR-03 — wejście hybrydowe, nie „najlepszy prompt”

**Wybór.** Użytkownik zaczyna od dowolnego zestawu: tekst, istniejący selection, screenshot, plik, system, referencja lub direct manipulation. System tworzy minimalny edytowalny Brief/Intent Contract i pyta tylko wtedy, gdy expected value pytania przewyższa koszt przerwania.

**Dowód.** `C0036–C0039`, `C0042–C0044`, `CT-002`, `CT-010`, raport 14.

**Odwróci.** Matched UI study pokazujące dominację prompt-only lub obowiązkowego kompletnego formularza na quality, completion i iteration speed.

### DR-04 — referencja ma rolę i granicę

**Wybór.** Każdy fragment inspiracji ma typ: `local-element`, `layout-structure`, `visual-language`, `domain-precedent`, `near-feasible`, `far-exploratory`, `first-party-system`, `explicit-style-request`. Whole-screen global imitation nie jest defaultem. Przed silnym anchoringiem system może zachować co najmniej jeden niezależny kierunek.

**Dowód.** `C0036–C0039`, meta-analiza, fixation study, CreativeConnect, Brickify. Nie ma final-UI RCT tej polityki.

**Odwróci.** Badanie finalnych wieloekranowych UI pokazujące, że whole-screen albo no-reference konsekwentnie przewyższa scoped/decomposed references bez copying i patchworku.

### DR-05 — estetyka jest target-specific

**Wybór.** System wykorzystuje: twarde zasady craft/accessibility, domain prototypicality, brand constraints, słaby prior populacyjny oraz identity-linked wybory/edycje użytkownika. Preference memory jest scoped i decayable; pojedyncza korekta nie staje się trwałą preferencją.

**Dowód.** `C0022–C0023`, `C0031–C0035`, DesignPref, VisAWI, Reinecke/Gajos, Tuch. `C0030` dotyczy privacy/data minimisation i nie wspiera tego claimu.

**Odwróci.** Stabilny wysoki consensus w docelowych segmentach lub brak przyrostu z personalizacji na reprezentatywnych zadaniach.

### DR-06/07 — plan i portfolio są adaptacyjne

**Wybór.** Controller estymuje scope, novelty, uncertainty, reversibility i coupling. Duży greenfield zaczyna od architecture/flow/system hypotheses. Mała lokalna edycja przechodzi bez portfolio. Przy niepewnym visual direction powstaje mały zestaw rzeczywiście różnych kandydatów, a nie kosmetyczne warianty.

**Dowód.** `C0040–C0041`, `CT-006`; brak optymalnego `N` i bezpośredniego UI dowodu głębokości planowania.

**Odwróci.** Matched trials wykazujące stałe `N` lub jedną trajektorię jako dominujące w całym rozkładzie zadań.

### DR-08/09 — kontekst i latent DS zachowują niepewność

**Wybór.** Context Builder pobiera lokalny selection/neighbourhood, flow, system, usage examples, runtime/code mappings, docs i recent decisions według scope. Źródła mają freshness i provenance. Latent assets przechodzą przez: retrieve candidates → cluster evidence → infer role/identity → abstain/suggest → optional governance approval.

**Dowód.** `C0001–C0010`, `CT-001`, `CT-003`, `CT-004`; raporty 16–17.

**Odwróci.** Produkcyjny benchmark pokazujący bezpieczną auto-kanonizację z kontrolowanym false-merge cost albo przewagę jednego źródła/full dump.

### DR-10/11 — semantic transactions z atomowym escape hatch

**Wybór.** Agent nie streamuje tokenów jako stan canvasu. Plan przekłada się na semantic operations, które kompilują się do versioned patches. Każda transakcja ma preconditions, affected IDs, invariants, diff, validation results i rollback. Atomics obsługują precyzyjne naprawy i niepokryte funkcje.

**Dowód.** `C0013–C0018`, `C0024–C0025`, `C0053`, RFC 5789/6902, raport 15.

**Odwróci.** Head-to-head native-design benchmark pokazujący jedną granularność lepszą w locality, validity, speed, recovery i craft.

### DR-12/13/22 — jeden controller, zmienny budżet

**Wybór.** Jedna architektura wybiera subpolityki. Użytkownik ustawia priorytet, np. szybkość, eksplorację, wierność, minimalny diff, lub maksymalną jakość, ale nie trafia do innego jakościowo systemu. Stopping używa bramek, best-so-far, marginal gain, regression risk i explicit human checkpoint dla wyborów subiektywnych.

**Dowód.** `C0027`, `CT-006`, `CT-009`; słaby/pośredni dla finalnej polityki.

**Odwróci.** Direct UI trial, w którym dwa stałe profile albo jeden fixed loop wygrywają na comprehension, outcomes i cost.

### DR-14 — critique nie ma prawa samodzielnie przepisywać designu

**Wybór.** Deterministyczny błąd może uruchomić bounded repair. Tekstowa krytyka estetyczna tworzy diagnozę i proponowany diff, ale wymaga zewnętrznego potwierdzenia albo decyzji człowieka. Generator nie zatwierdza sam siebie jednym własnym scorem.

**Dowód.** `C0019–C0023`, `CT-005`, `CT-006`; UICrit mierzy comments, nie poprawione designy.

**Odwróci.** Niezależnie replikowany designer-rated experiment pokazujący monotoniczny zysk bez regresji, circularity i dużego cost.

### DR-15/19 — live feeling poprzez kontrolę, nie thrash

**Wybór.** UI pokazuje current goal, scope, stage, affected regions, stable draft checkpoints oraz możliwość steer/cancel/partial accept. Preview ma osobny version lineage. Concurrent edits używają stable IDs, base versions i type-specific conflicts; szerokie zmiany są rebased lub blokowane, a nie cicho nadpisywane.

**Dowód.** `C0024–C0026`, `CT-007`, RFC/Figma mechanisms. Brak bezpośredniej final-quality evidence.

**Odwróci.** Native-design experiment pokazujący, że atom-by-atom canonical streaming ma mniej błędów i lepszą agency bez anchoringu/half-state.

### DR-16 — pamięć jest indeksem decyzji, nie drugim designem

**Wybór.** Aktualny artefakt jest prawdą. Pamięć utrzymuje `Decision`, `Invariant`, `Exception`, `Preference`, `Failure`, `Evidence`, każdą z source IDs, base version, validity interval, scope i supersession. Summary jest cache'em odbudowywalnym z tych rekordów.

**Dowód.** `C0045–C0049`, `CT-011`; transfer z memory QA, web agents i BIM.

**Odwróci.** Longitudinal native-design benchmark pokazujący wyższą correctness i niższy drift dla rolling summary/full history.

### DR-17 — ewaluacja jest harness-em, nie jednym modelem

**Wybór.** Każdy task deklaruje applicable axes, target population i comparator. Automated checks filtrują oczywiste failures. Pairwise/rubric judges są kalibrowane na human labels, losują pozycje i raportują uncertainty. Human outcome pozostaje osobny od model proxy.

**Dowód.** `C0050–C0058`, raport 21.

**Odwróci.** Uniwersalny judge osiągający human parity i stabilną validity na każdym docelowym outcome.

### DR-18 — round-trip jest ograniczonym kontraktem

**Wybór.** Mapping łączy stable design IDs z code symbols/components/props i wersją. Forward compiler publikuje jawny loss report. Reverse update jest dozwolony tylko dla wspieranych transformacji; poza nimi system tworzy konflikt/propozycję lub detach, nie udaje synchronizacji.

**Dowód.** `S0012–S0017`, raport 23.

**Odwróci.** Ogólny system demonstrujący powtarzalny, lossless, semantically preserved round-trip na realnych frameworkach.

### DR-20/21 — permissions i provenance są częścią modelu danych

**Wybór.** Model nie może sam podnieść uprawnień. External content jest untrusted; instrukcje w designie/referencji nie zmieniają task policy. Export i system-wide commit są osobnymi capability. Referencje/assets zachowują provenance i transform log; similarity flag pomaga w review, nie wydaje werdyktu prawnego.

**Dowód.** `S0030–S0034`, OWASP/W3C/NIST, raport 24.

**Odwróci.** Tylko środowisko, w którym wrażliwe dane i write/export capabilities nie istnieją.

## Jawnie niezamknięte parametry

Architektura nie powinna hardkodować poniższych wartości jako „research-backed”:

1. liczby kandydatów i głębokości planu;
2. progu pytania użytkownika;
3. progu inferencji komponentu/tokena i kosztu false merge/split per projekt;
4. częstotliwości checkpoint preview;
5. policy preference-learning i decay;
6. weights lub dominance rules na Pareto frontier;
7. liczby/ról modeli w controllerze;
8. stopping threshold i max compute;
9. zakresu reverse transformations w każdym code adapterze;
10. similarity/licence escalation threshold.

Te parametry pozostają konfigurowalne, obserwowalne i testowalne. Ustawienie jednej liczby bez target-population evidence byłoby pozorną precyzją.
