# Design Agent v0.2 — kompletny katalog human-readable

Source scene SHA-256: `a0287f57b835112965c34182246487a4f366e4bc4ca983021a03ee5f50861bfa`

Zakres: **376/376 bloków** oraz **775/775 strzałek**. Każda strzałka jest widoczna jako wejście celu i wyjście źródła.

> To jest dokumentacja do czytania i późniejszego zbudowania paneli komentarzy na Excalidraw. Nie jest wykonywalnym grafem i nie może zastępować kontraktów w samych blokach/strzałkach.

## Jak używać katalogu

1. Zacznij od słownika pojęć poniżej.
2. Czytaj moduły w kolejności M → A → B → C.
3. Wyszukaj ID bloku z canvasa, np. `alg2_m_candidate_gate`.
4. Pole **Po ludzku** tłumaczy rolę. **Wejścia** mówią, skąd blok może być osiągnięty, a **Wyjścia** pokazują wszystkie legalne następne kroki.
5. `alg2_hr_node_*` to przyszłe ID komentarza/panelu, który może zostać naniesiony na finalny canvas.

## Słownik pojęć i typów danych

### Candidate

Jedna kompletna propozycja designu w izolowanym branchu: DesignAST, PatchSet, preview, sets, hashe, provenance, koszty i dowody. Candidate nie jest jeszcze zaakceptowany ani zapisany.

### CandidateSet

Zamrożona koperta wyniku B zawierająca zero, jednego lub wielu kandydatów oraz wspólne metadane runu. Jej status może być CANDIDATES, AWAITING_SELECTION, PARTIAL_VALID, CONFLICT, ABSTAINED albo FAILED.

### CandidateSetResult

Pełny typ wyniku modułu B: status CandidateSet, lista kandydatów lub retained checkpoints, dokładne hashe i sets, provenance, koszty, luki, konflikty oraz recovery. M rozpoznaje jego status w Candidate Gate.

### Candidate Gate

Bramka M, która czyta status CandidateSetResult. Tylko CANDIDATES uruchamia C. Pozostałe statusy idą do checkpointu lub właściwego RunOutcome, więc nie da się ominąć niekompletnego generowania.

### DecisionResult

Jeden z ośmiu zamrożonych wyników C: COMMITTED, PREVIEW_READY, REJECTED, CANCELLED_NO_COMMIT, CONFLICT_OPEN, BLOCKED, FAILED_NO_COMMIT lub INDETERMINATE. Wraca do M i nie jest jeszcze emitowany samodzielnie jako RunOutcome.

### RunRequest

Początkowa koperta żądania użytkownika: tenant/project, principal, cel, zaznaczenie, ograniczenia, oczekiwana autonomia i dane do autoryzacji.

### RunGrant

Wyliczone uprawnienia i limity konkretnego runu: dozwolone źródła, akcje, zakresy, provider routes, budżet, expiry i revocation state. Agent nie może go sam poszerzyć.

### intentRevision / intentEpoch

Wersja znaczenia polecenia użytkownika. STEER tworzy nową rewizję/epoch; późne wyniki starej intencji stają się STALE nawet wtedy, gdy technicznie dotarły poprawnie.

### cancelEpoch

Wersjonowany sygnał anulowania. Nowa wartość odcina przyszły dispatch i pozwala final fences rozpoznać pracę rozpoczętą przed cancel.

### Canonical head / dependency head

Identyfikator aktualnej wersji właściwego designu albo zależności, np. design systemu, repo, mapowania czy polityki. Zmiana headu unieważnia dowody zbudowane na starej wersji.

### Canonical design

Autorytatywna, właściwa wersja projektu. Draft, overlay, candidate i preview nie są canonical, dopóki jedyny CM100 nie zapisze nowej wersji.

### Off-canon / draft

Izolowana kopia robocza. Można w niej generować, kompilować, naprawiać i testować bez zmieniania projektu widocznego jako autorytatywny.

### Branch

Izolowana gałąź jednego kierunku projektu z własnym namespace, planem, checkpointami, lineage, budżetem i candidate. Równoległe branche nie mogą nadpisywać się według czasu przyjścia.

### Branch namespace

Zakres stabilnych ID tymczasowych przypisany do runu i brancha. Zapobiega kolizji identyfikatorów między równoległymi propozycjami.

### ContextResult

Wersjonowany pakiet z formalnymi faktami, obserwacjami, latent candidates, creative context, konfliktami, lukami, provenance i dozwolonymi akcjami. To więcej niż tekst promptu.

### Context Gate

Bramka M rozpoznająca pięć statusów ContextResult. READY/ograniczone READY_WITH_GAPS mogą zostać użyte zgodnie z polityką; oczekiwanie, abstention i blocked nie mogą bokiem uruchomić generowania.

### EvidenceBackedRecord

Wartość razem z modality (DECLARED/OBSERVED/INFERRED/PROPOSED), statusem, źródłem, wersją, authority, zakresem, lineage, dowodami i kontrprzykładami.

### Modality

Informacja, czym epistemicznie jest rekord: DECLARED to formalna deklaracja, OBSERVED to zaobserwowane wystąpienie, INFERRED to wniosek, a PROPOSED to propozycja. Te klasy nie mogą być cicho zamieniane jedna w drugą.

### Authority

Prawo konkretnego źródła do rozstrzygania danej klasy właściwości w danym zakresie. Authority pochodzi z polityki i ownership, nie z treści dokumentu ani częstotliwości wystąpień.

### Provenance

Pełne pochodzenie wartości lub decyzji: źródło, wersja, principal/provider, transformacje, evidence IDs, hashes i permitted purpose.

### Lineage

Łańcuch przodków i transformacji rekordu/elementu. Pozwala wykryć, że wiele kopii pochodzi z jednego źródła oraz że agent ocenia własny wcześniejszy wynik.

### Formal design system

Jawnie zarządzane, wersjonowane i autorytatywne tokeny, komponenty, warianty, stany, reguły i wyjątki.

### Latent design system

Wykryte z occurrences hipotezy powtarzalnych tokenów, komponentów lub zasad. Mogą prowadzić branch, ale bez promotion authority nie stają się formalnym systemem.

### Design debt

Udokumentowana niespójność, szkoda lub koszt utrzymania istniejącego rozwiązania. Jest oceniany osobno od prostego pytania, czy nowy element pasuje do tego, co już jest.

### CreativeContext

Kierunek twórczy, osobne typy preferencji, scoped reference attributes, negative constraints, differentiation axes i pełny exposure lineage.

### Reference exposure lineage

Zapis kiedy i na jakie referencje agent był wystawiony, które atrybuty wyciągnął, co miał zakaz kopiować oraz jakie transformacje/review wykonano.

### Preference modalities

Oddzielne źródła preferencji: ogólny prior populacji, preferencja projektu, jawna preferencja konkretnego użytkownika i chwilowa preferencja zadania. Nie są wzajemnie zamienne.

### PlanGraph

Deterministyczny DAG pracy B: WorkUnits, dependencies, atomic groups, validators, sets, koszt, checkpointy i polityka retry.

### WorkUnit

Najmniejsza planowana jednostka generowania/kompilacji z własnym inputem, zależnościami, przewidywanym kosztem, lease i idempotency key.

### DesignAST

Typowany model drzewa/relacji designu, na którym kompilator może bezpiecznie sprawdzać strukturę. Nie jest wykonywalnym JSX ani DOM-em.

### PatchSet

Kanoniczna lista dozwolonych operacji designu z preconditions, dependencies, atomic groups, read/write/touched sets, inverse/reversibility i hashem.

### Typed JSON envelope

Zewnętrzna koperta streamu z identyfikatorami, wersją schematu, kolejnością, hashami, fence i limitami. Zapewnia walidowalny transport.

### JSX-like payload

Krótszy zapis hierarchii dozwolony tylko jako dane wewnątrz np. InsertSubtree. Jest parsowany do DesignAST; nigdy nie jest wykonywany jako kod.

### Frame

Porcja streamowanego wyniku modelu. Dopiero kompletne, aktualne i zweryfikowane frame'y mogą wejść do kompilatora.

### Fence

Zestaw wersji/epochów/hashów mówiący, dla którego runu, intencji, bazy i kontekstu powstała praca. Stary fence odcina późne wyniki.

### Checkpoint

Trwały, odtwarzalny stan etapu wraz z hashami i ostatnią semantyczną sekwencją. Presence tick nie jest checkpointem.

### readSet / writeSet / touchedClosure

Dokładne elementy odczytane, zapisane i pośrednio dotknięte przez patch. Służą do scope, konfliktów, rebase, approval i final fences.

### Atomic group

Zbiór operacji, które muszą zostać zastosowane i zwalidowane jako całość. Brak jednego członka blokuje release dependents.

### Reservation

Atomowa rezerwacja wspólnego budżetu, przewidywanego footprintu i worker capacity przed dispatch. Finalizacja zapisuje actual cost i zwalnia niewykorzystaną część.

### Lease

Czasowo ograniczone prawo workera do wykonania konkretnej jednostki. Po expiry stary worker jest fenced, a recovery musi odtworzyć checkpoint i idempotency.

### Circuit breaker

Stan CLOSED/OPEN/HALF_OPEN chroniący system przed bez końca powtarzanym wywołaniem niesprawnego providera lub walidatora.

### Coverage

Jawna odpowiedź, czy wszystkie wymagane źródła, pola lub testy są obecne i terminalnie rozstrzygnięte. Brak, redakcja, skip i unknown nie są pełnym coverage.

### Semantic checkpoint

Trwały punkt po zastosowaniu pełnej grupy operacji i wymaganej walidacji. Zawiera patch hash, diff, provenance, coverage, preview i monotoniczną sekwencję.

### Presence tick

Nietrwały sygnał UI wysyłany często, np. co sekundę. Pokazuje aktywność, ale nie potwierdza żadnej zmiany designu i nie przesuwa durable ACK.

### ACK / replay / snapshot

Mechanizm reconnect: klient potwierdza ostatnią trwałą sekwencję, serwer dosyła brakujące semantic events albo pełny snapshot i ostatni stabilny checkpoint.

### MVCC / CAS

Zapis powiedzie się tylko wtedy, gdy oczekiwana wersja/head nadal jest aktualna. Chroni przed nadpisaniem równoległej zmiany.

### Idempotency key

Deterministyczna tożsamość transakcji. Ten sam request po reconnect/retry odczytuje poprzedni lub trwający wynik zamiast tworzyć drugi commit.

### EvaluationVector

Wektor wyników po nazwanych cechach i zakresach wraz z hard/soft/unknown, uncertainty i evaluator provenance. Nie ma jednego overallScore.

### Validator result

Wynik pojedynczego testu: PASS, FAIL, SKIPPED, UNKNOWN albo ERROR wraz z applicability, evidence, wersjami, hashami, diagnostyką i retryCount.

### Validation barrier

Join czekający na dokładny zbiór wymaganych terminalnych wyników. Nie pozwala przejść dalej po 12/13 testów ani po zduplikowaniu jednego z nich.

### Manual review

Wersjonowana decyzja człowieka powiązana z konkretnym kandydatem i artifact/review hashami, rolą, authority i expiry. Stara opinia nie działa na zmieniony design.

### Hard gate

Bramka wymagań niepodlegających kompensacji. Kandydat z hard fail nie wygra dzięki ładniejszemu wyglądowi ani wyższemu soft score.

### Pareto

Zostawia kandydatów, których nie da się poprawić w jednej wymaganej cesze bez pogorszenia innej. Nie wymaga uniwersalnych wag jakości.

### Pairwise selection

Kontrolowane porównanie dwóch kandydatów dla dozwolonego subiektywnego wymiaru. Zapisuje populację/ratera, kolejność prezentacji, disagreement i uncertainty.

### Value policy

Jawna reguła lub decyzja człowieka potrzebna, gdy Pareto/pairwise nie daje jednego uzasadnionego wyboru. Może select, steer, reject, cancel albo pozostać nierozstrzygnięta.

### Preview

Trwały materiał decyzji: semantic diff, realny impact, evidence, hard/soft/unknowns, ryzyko/loss, alternatywy, koszt i rollback feasibility.

### Partial acceptance

Akceptacja tylko dependency-closed podzbioru. Zawsze tworzy nowy candidate/transaction hash i wraca przez pełną walidację, preview i wymagane approval.

### Approval binding

Decyzja approvera związana z dokładnym transaction, candidate, artifact, validation, impact, policy/dependency hashes, zakresem i expiry.

### Conflict workspace

Trwały obiekt konfliktu zawierający strony, overlap/semantic uncertainty, dowody i legalne opcje. Nie jest ukrytą automatyczną decyzją.

### Safe rebase

Nowy off-canon candidate na świeżym base, dozwolony tylko dla rozłącznej zmiany. Musi ponownie przejść cały C; nie zachowuje starego approval.

### Final fences

Ostatnie kontrole cancel, supersession, grant, policy, approval, hash, readSet i expiry bezpośrednio przed permit. Tylko CURRENT idzie dalej.

### Commit permit

CAS token będący punktem linearyzacji. Dopiero jego uzyskanie daje pojedynczej transakcji prawo wejścia do canonical write.

### Outbox

Polecenia zapisane atomowo razem z commitem, lecz wykonywane idempotentnie później przez memory, bridge lub notifications. Nie udaje atomowości między systemami.

### Saga

Wieloetapowa operacja obejmująca różne systemy. Każdy krok ma idempotency, wynik i recovery; częściowy sukces jest jawny zamiast udawanej wspólnej transakcji.

### Rollback

Nowa przyczynowa operacja odwracająca lub kompensująca wcześniejszy commit z uwzględnieniem późniejszych zmian. Nie usuwa audytu ani nie cofa fizycznie czasu.

### Reconciliation

Authoritative lookup po niepewnej odpowiedzi storage/provider. Rozstrzyga, czy operacja już zaszła, zanim system spróbuje ponownie lub ogłosi wynik.

### RunStatus vs RunOutcome

RunStatus opisuje żywy, wznawialny proces. RunOutcome kończy run dokładnie raz. AWAITING, PAUSED i RECONCILING nie są porażkami ani finałami.

## Pełny katalog bloków

## Global / contracts / zones

Liczba bloków: **7**.

### HR-001 · `alg2_zone_decision` — alg2_zone_decision

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=26700, y=-4000`
- Przyszłe ID komentarza: `alg2_hr_node_zone_decision`

**Po ludzku:** Wykonuje krok „alg2_zone_decision” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
Blok strefy bez własnej etykiety.
```

</details>

### HR-002 · `alg2_zone_orchestrator` — alg2_zone_orchestrator

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14320, y=100`
- Przyszłe ID komentarza: `alg2_hr_node_zone_orchestrator`

**Po ludzku:** Wykonuje krok „alg2_zone_orchestrator” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
Blok strefy bez własnej etykiety.
```

</details>

### HR-003 · `alg2_zone_context` — alg2_zone_context

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14320, y=3000`
- Przyszłe ID komentarza: `alg2_hr_node_zone_context`

**Po ludzku:** Wykonuje krok „alg2_zone_context” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
Blok strefy bez własnej etykiety.
```

</details>

### HR-004 · `alg2_zone_candidate` — alg2_zone_candidate

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18120, y=3000`
- Przyszłe ID komentarza: `alg2_hr_node_zone_candidate`

**Po ludzku:** Wykonuje krok „alg2_zone_candidate” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
Blok strefy bez własnej etykiety.
```

</details>

### HR-005 · `alg2_zone_contracts` — alg2_zone_contracts

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14320, y=18300`
- Przyszłe ID komentarza: `alg2_hr_node_zone_contracts`

**Po ludzku:** Wykonuje krok „alg2_zone_contracts” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
Blok strefy bez własnej etykiety.
```

</details>

### HR-006 · `alg2_run_status_contract` — RunStatus (resumable; never terminal)

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14800, y=21600`
- Przyszłe ID komentarza: `alg2_hr_node_run_status_contract`

**Po ludzku:** Lista stanów trwającego, wznawialnego runu. Żaden z nich sam nie kończy runu.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RunStatus (resumable; never terminal)

CREATED | AUTHORIZING | NORMALIZING_INTENT
AWAITING_CLARIFICATION | ACQUIRING_CONTEXT
PLANNING | GENERATING | COMPILING | VALIDATING
PREVIEWING | AWAITING_SELECTION
AWAITING_MANUAL_REVIEW | AWAITING_APPROVAL
PAUSE_REQUESTED | PAUSED | REBASING | CONFLICT
READY_TO_COMMIT | COMMITTING | RECONCILING

Durable events may resume; no terminal emission consumed.
```

</details>

### HR-007 · `alg2_run_outcome_contract` — RunOutcomeCode (terminal; exactly one)

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20400, y=21600`
- Przyszłe ID komentarza: `alg2_hr_node_run_outcome_contract`

**Po ludzku:** Zamknięta lista końcowych wyników emitowanych dokładnie raz przez M.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RunOutcomeCode (terminal; exactly one)

COMMITTED | PREVIEW_READY | PARTIAL_VALID
REJECTED | ABSTAINED | CANCELLED_NO_COMMIT
CONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT
INDETERMINATE | BRIDGE_PARTIAL

Carries canonicalVersionChanged; result/candidate IDs;
conflict/diagnostic/review IDs; recovery options;
audit event IDs; optional resume command.
COMMITTED remains authoritative after persistence.
```

</details>

## M — Run Orchestrator

Liczba bloków: **28**.

### HR-008 · `alg2_m_result_gate` — RESULT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=21720, y=300`
- Przyszłe ID komentarza: `alg2_hr_node_m_result_gate`

**Po ludzku:** Mapuje dokładnie osiem DecisionResult z C na obsługę M. Sam nie zapisuje projektu.

**Wejścia:**

- `BLOCKED` z `alg2_c_result_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_return_blocked`.
- `CANCELLED_NO_COMMIT` z `alg2_c_result_cancelled_no_commit` (DecisionResult.CANCELLED_NO_COMMIT) przez `alg2_e_c_return_cancelled_no_commit`.
- `COMMITTED` z `alg2_c_result_committed` (DecisionResult.COMMITTED) przez `alg2_e_c_return_committed`.
- `CONFLICT_OPEN` z `alg2_c_result_conflict_open` (DecisionResult.CONFLICT_OPEN) przez `alg2_e_c_return_conflict_open`.
- `FAILED_NO_COMMIT` z `alg2_c_result_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_return_failed_no_commit`.
- `INDETERMINATE` z `alg2_c_result_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_return_indeterminate`.
- `PREVIEW_READY` z `alg2_c_result_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_return_preview_ready`.
- `REJECTED` z `alg2_c_result_rejected` (DecisionResult.REJECTED) przez `alg2_e_c_return_rejected`.

**Wyjścia:**

- `BLOCKED` → `alg2_m_out_blocked` (DecisionResult.BLOCKED) przez `alg2_e_result_blocked`.
- `BRIDGE_PARTIAL` → `alg2_m_out_bridge` (DecisionResult.BRIDGE_PARTIAL) przez `alg2_e_result_bridge`.
- `CANCELLED_NO_COMMIT` → `alg2_m_out_cancelled` (DecisionResult.CANCELLED_NO_COMMIT) przez `alg2_e_result_cancelled`.
- `COMMITTED` → `alg2_m_out_committed` (DecisionResult.COMMITTED) przez `alg2_e_result_committed`.
- `CONFLICT_OPEN` → `alg2_m_out_conflict` (CandidateSet.CONFLICT | DecisionResult.CONFLICT_OPEN) przez `alg2_e_result_conflict`.
- `FAILED_NO_COMMIT` → `alg2_m_out_failed` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_result_failed`.
- `INDETERMINATE` → `alg2_m_out_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_result_indeterminate`.
- `PREVIEW_READY` → `alg2_m_out_preview` (DecisionResult.PREVIEW_READY) przez `alg2_e_result_preview`.
- `REJECTED` → `alg2_m_out_rejected` (DecisionResult.REJECTED) przez `alg2_e_result_rejected`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RESULT
GATE
```

</details>

### HR-009 · `alg2_m_context_gate` — CONTEXT GATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17920, y=310`
- Przyszłe ID komentarza: `alg2_hr_node_m_context_gate`

**Po ludzku:** Rozdziela wynik A. Gotowy kontekst może wejść do B; pytanie, abstention lub blokada prowadzą do checkpointu albo wyniku, nigdy do generowania bokiem.

**Wejścia:**

- `ABSTAINED` z `alg2_a_result_abstained` (ContextResult.ABSTAINED) przez `alg2_e_a_return_abstain`.
- `AWAITING_CONTEXT_INPUT` z `alg2_a_result_awaiting` (ContextResult.AWAITING_CONTEXT_INPUT) przez `alg2_e_a_return_await`.
- `BLOCKED` z `alg2_a_result_blocked` (ContextResult.BLOCKED) przez `alg2_e_a_return_block`.
- `READY` z `alg2_a_result_ready` (ContextResult.READY) przez `alg2_e_a_return_ready`.
- `READY_WITH_GAPS` z `alg2_a_result_gaps` (ContextResult.READY_WITH_GAPS) przez `alg2_e_a_return_gaps`.

**Wyjścia:**

- `ABSTAINED` → `alg2_m_ctx_abstained` (ContextResult.ABSTAINED) przez `alg2_e_context_abstained`.
- `AWAITING_CONTEXT_INPUT` → `alg2_m_resumable_a` (A CHECKPOINT) przez `alg2_e_context_awaiting`.
- `BLOCKED` → `alg2_m_ctx_blocked` (ContextResult.BLOCKED) przez `alg2_e_context_blocked`.
- `READY` → `alg2_m_call_b` (CALL B) przez `alg2_e_context_ready`.
- `READY_WITH_GAPS` → `alg2_m_call_b` (CALL B) przez `alg2_e_context_ready_with_gaps`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CONTEXT GATE
READY | READY_WITH_GAPS | AWAITING_CONTEXT_INPUT
ABSTAINED | BLOCKED
```

</details>

### HR-010 · `alg2_m_candidate_gate` — CANDIDATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19820, y=310`
- Przyszłe ID komentarza: `alg2_hr_node_m_candidate_gate`

**Po ludzku:** Czyta status CandidateSetResult. Tylko CANDIDATES wywołuje C; oczekiwanie, partial, konflikt, abstention i failure mają osobne ścieżki.

**Wejścia:**

- `ABSTAINED` z `alg2_b_result_abstained` (ABSTAINED) przez `alg2_e_b_return_abstained`.
- `AWAITING_SELECTION` z `alg2_b_result_awaiting` (AWAITING_SELECTION) przez `alg2_e_b_return_awaiting`.
- `CANDIDATES` z `alg2_b_result_candidates` (CANDIDATES) przez `alg2_e_b_return_candidates`.
- `CONFLICT` z `alg2_b_result_conflict` (CONFLICT) przez `alg2_e_b_return_conflict`.
- `FAILED` z `alg2_b_result_failed` (FAILED) przez `alg2_e_b_return_failed`.
- `PARTIAL_VALID` z `alg2_b_result_partial` (PARTIAL_VALID) przez `alg2_e_b_return_partial`.

**Wyjścia:**

- `ABSTAINED` → `alg2_m_candidate_abstained` (CandidateSet.ABSTAINED) przez `alg2_e_candidate_abstained`.
- `AWAITING_SELECTION` → `alg2_m_resumable_b` (B CHECKPOINT) przez `alg2_e_candidate_awaiting`.
- `CANDIDATES` → `alg2_m_call_c` (CALL C) przez `alg2_e_candidate_candidates`.
- `CONFLICT` → `alg2_m_out_conflict` (CandidateSet.CONFLICT | DecisionResult.CONFLICT_OPEN) przez `alg2_e_candidate_conflict`.
- `FAILED` → `alg2_m_candidate_failed` (CandidateSet.FAILED) przez `alg2_e_candidate_failed`.
- `PARTIAL_VALID` → `alg2_m_candidate_partial` (CandidateSet.PARTIAL_VALID) przez `alg2_e_candidate_partial`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CANDIDATE
GATE
```

</details>

### HR-011 · `alg2_m_terminal` — SINGLE TERMINAL OWNER

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=24940, y=320`
- Przyszłe ID komentarza: `alg2_hr_node_m_terminal`

**Po ludzku:** Jedyne miejsce emitujące końcowy RunOutcome całego runu. Zapobiega podwójnym lub sprzecznym finałom.

**Wejścia:**

- `emit ABSTAINED` z `alg2_m_ctx_abstained` (ContextResult.ABSTAINED) przez `alg2_e_ctx_abs_terminal`.
- `emit ABSTAINED` z `alg2_m_candidate_abstained` (CandidateSet.ABSTAINED) przez `alg2_e_cand_abstained_terminal`.
- `emit BLOCKED` z `alg2_m_ctx_blocked` (ContextResult.BLOCKED) przez `alg2_e_ctx_block_terminal`.
- `emit BLOCKED` z `alg2_m_out_blocked` (DecisionResult.BLOCKED) przez `alg2_e_out_blocked_terminal`.
- `emit BRIDGE_PARTIAL` z `alg2_m_out_bridge` (DecisionResult.BRIDGE_PARTIAL) przez `alg2_e_out_bridge_terminal`.
- `emit CANCELLED_NO_COMMIT` z `alg2_m_out_cancelled` (DecisionResult.CANCELLED_NO_COMMIT) przez `alg2_e_out_cancel_terminal`.
- `emit COMMITTED` z `alg2_m_out_committed` (DecisionResult.COMMITTED) przez `alg2_e_out_committed_terminal`.
- `emit CONFLICT_OPEN` z `alg2_m_out_conflict` (CandidateSet.CONFLICT | DecisionResult.CONFLICT_OPEN) przez `alg2_e_out_conflict_terminal`.
- `emit FAILED_NO_COMMIT` z `alg2_m_out_failed` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_out_failed_terminal`.
- `emit FAILED_NO_COMMIT` z `alg2_m_candidate_failed` (CandidateSet.FAILED) przez `alg2_e_cand_failed_terminal`.
- `emit INDETERMINATE` z `alg2_m_out_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_out_indeterminate_terminal`.
- `emit PARTIAL_VALID` z `alg2_m_candidate_partial` (CandidateSet.PARTIAL_VALID) przez `alg2_e_cand_partial_terminal`.
- `emit PREVIEW_READY` z `alg2_m_out_preview` (DecisionResult.PREVIEW_READY) przez `alg2_e_out_preview_terminal`.
- `emit REJECTED` z `alg2_m_out_rejected` (DecisionResult.REJECTED) przez `alg2_e_out_rejected_terminal`.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SINGLE TERMINAL OWNER
emit exactly one RunOutcome
```

</details>

### HR-012 · `alg2_m_authorize` — AUTHORIZE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=340`
- Przyszłe ID komentarza: `alg2_hr_node_m_authorize`

**Po ludzku:** Wylicza rzeczywisty zakres uprawnień, polityk i budżetu. Moduły niżej nie mogą samodzielnie rozszerzyć tego zakresu.

**Wejścia:**

- `request` z `alg2_m_start` (RunRequest) przez `alg2_e_m_start_authorize`.

**Wyjścia:**

- `authorized` → `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_m_authorize_intent`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AUTHORIZE
scope · policy · budget
```

</details>

### HR-013 · `alg2_m_intent` — NORMALIZE INTENT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16020, y=340`
- Przyszłe ID komentarza: `alg2_hr_node_m_intent`

**Po ludzku:** Zamienia prośbę użytkownika na wersjonowaną intencję: cel, ograniczenia, zakres i elementy, których nie wolno naruszyć.

**Wejścia:**

- `affected stage=INTENT` z `alg2_async_dependency_changed` (CANONICAL_DEPENDENCY_CHANGED) przez `alg2_e_dep_intent`.
- `authorized` z `alg2_m_authorize` (AUTHORIZE) przez `alg2_e_m_authorize_intent`.
- `NORMALIZING_INTENT` z `alg2_async_steer` (STEER) przez `alg2_e_async_steer_intent`.
- `RESUME(intentRevision)` z `alg2_m_resumable_intent` (INTENT CHECKPOINT) przez `alg2_e_resume_intent`.
- `saved stage=INTENT` z `alg2_async_resume` (RESUME — saved-stage router) przez `alg2_e_async_resume_intent`.
- `STEER` z `alg2_c_value_policy` (SL040 · DURABLE VALUE-POLICY COMMAND) przez `alg2_e_c_value_steer`.
- `STEER` z `alg2_c_preview_command` (PV010 · PREVIEW COMMAND) przez `alg2_e_c_preview_steer`.
- `STEER` z `alg2_c_manual_resume_command` (MANUAL REVIEW RESUME COMMAND) przez `alg2_e_c_manual_resume_steer`.

**Wyjścia:**

- `RunRequest` → `alg2_m_call_a` (CALL A) przez `alg2_e_m_intent_call_a`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NORMALIZE INTENT
intentRevision · constraints
```

</details>

### HR-014 · `alg2_m_call_a` — CALL A

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17020, y=340`
- Przyszłe ID komentarza: `alg2_hr_node_m_call_a`

**Po ludzku:** Wywołuje Context Engine i czeka na jeden zamrożony ContextResult.

**Wejścia:**

- `affected stage=A` z `alg2_async_dependency_changed` (CANONICAL_DEPENDENCY_CHANGED) przez `alg2_e_dep_a`.
- `AUTHORITY_OR_POLICY_CHANGED` z `alg2_c_cm040` (CM040 · CONCURRENCY CLASS) przez `alg2_e_c_concurrency_authority`.
- `DEPENDENCY_CHANGED` z `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_preflight_dependency`.
- `RESUME(context checkpoint)` z `alg2_m_resumable_a` (A CHECKPOINT) przez `alg2_e_resume_a`.
- `RunRequest` z `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_m_intent_call_a`.
- `saved stage=A` z `alg2_async_resume` (RESUME — saved-stage router) przez `alg2_e_async_resume_a`.

**Wyjścia:**

- `dispatch ContextRequest` → `alg2_a_n00` (N00 · RECEIVE ContextRequest) przez `alg2_e_m_call_a_entry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CALL A
ContextResult
```

</details>

### HR-015 · `alg2_m_call_b` — CALL B

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18880, y=340`
- Przyszłe ID komentarza: `alg2_hr_node_m_call_b`

**Po ludzku:** Uruchamia Candidate Engine na konkretnym ContextResult i wersji intencji.

**Wejścia:**

- `affected stage=B` z `alg2_async_dependency_changed` (CANONICAL_DEPENDENCY_CHANGED) przez `alg2_e_dep_b`.
- `READY` z `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_context_ready`.
- `READY_WITH_GAPS` z `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_context_ready_with_gaps`.
- `RESUME(candidate checkpoint)` z `alg2_m_resumable_b` (B CHECKPOINT) przez `alg2_e_resume_b`.
- `saved stage=B` z `alg2_async_resume` (RESUME — saved-stage router) przez `alg2_e_async_resume_b`.

**Wyjścia:**

- `dispatch CandidateRequest` → `alg2_b_n000` (B.N000 · CANDIDATE ENGINE ENTRY) przez `alg2_e_m_call_b_entry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CALL B
CandidateSet
```

</details>

### HR-016 · `alg2_m_call_c` — CALL C

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20780, y=340`
- Przyszłe ID komentarza: `alg2_hr_node_m_call_c`

**Po ludzku:** Przekazuje zamrożone kandydaty do C. Nie ma bezpośredniego skrótu od tego bloku do wyniku M.

**Wejścia:**

- `affected stage=C` z `alg2_async_dependency_changed` (CANONICAL_DEPENDENCY_CHANGED) przez `alg2_e_dep_c`.
- `CANDIDATES` z `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_candidate_candidates`.
- `RESUME(decision checkpoint)` z `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_resume_c`.
- `saved stage=C` z `alg2_async_resume` (RESUME — saved-stage router) przez `alg2_e_async_resume_c`.

**Wyjścia:**

- `dispatch DecisionRequest` → `alg2_c_va000` (VA000 · DECISION REQUEST) przez `alg2_e_m_call_c_entry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CALL C
DecisionResult
```

</details>

### HR-017 · `alg2_m_start` — RunRequest

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=14520, y=360`
- Przyszłe ID komentarza: `alg2_hr_node_m_start`

**Po ludzku:** Początek pojedynczego runu. Zawiera prośbę użytkownika oraz identyfikatory potrzebne do śledzenia całego procesu.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- `request` → `alg2_m_authorize` (AUTHORIZE) przez `alg2_e_m_start_authorize`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RunRequest
```

</details>

### HR-018 · `alg2_m_resumable_intent` — INTENT CHECKPOINT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17620, y=980`
- Przyszłe ID komentarza: `alg2_hr_node_m_resumable_intent`

**Po ludzku:** Trwały checkpoint oczekiwania na doprecyzowanie intencji albo wznowienie po pauzie.

**Wejścia:**

- `saved stage=INTENT` z `alg2_async_pause` (PAUSE — saved-stage router) przez `alg2_e_pause_intent`.
- `saved stage=INTENT` z `alg2_async_reconnect` (RECONNECT — checkpoint router) przez `alg2_e_reconnect_intent`.
- `saved stage=INTENT` z `alg2_async_take_over` (TAKE_OVER — checkpoint router) przez `alg2_e_takeover_intent`.

**Wyjścia:**

- `RESUME(intentRevision)` → `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_resume_intent`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
INTENT CHECKPOINT
AWAITING_CLARIFICATION | PAUSED
resume: intentRevision
```

</details>

### HR-019 · `alg2_m_resumable_a` — A CHECKPOINT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18500, y=1080`
- Przyszłe ID komentarza: `alg2_hr_node_m_resumable_a`

**Po ludzku:** Checkpoint Context Engine; pozwala kontynuować dokładnie tę rundę pobierania kontekstu.

**Wejścia:**

- `AWAITING_CONTEXT_INPUT` z `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_context_awaiting`.
- `saved stage=A` z `alg2_async_pause` (PAUSE — saved-stage router) przez `alg2_e_pause_a`.
- `saved stage=A` z `alg2_async_reconnect` (RECONNECT — checkpoint router) przez `alg2_e_reconnect_a`.
- `saved stage=A` z `alg2_async_take_over` (TAKE_OVER — checkpoint router) przez `alg2_e_takeover_a`.

**Wyjścia:**

- `RESUME(context checkpoint)` → `alg2_m_call_a` (CALL A) przez `alg2_e_resume_a`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
A CHECKPOINT
ACQUIRING_CONTEXT · PAUSED
resume: context checkpoint
```

</details>

### HR-020 · `alg2_m_resumable_b` — B CHECKPOINT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19520, y=1080`
- Przyszłe ID komentarza: `alg2_hr_node_m_resumable_b`

**Po ludzku:** Checkpoint planowania/generowania/kompilowania kandydatów. Wznowienie nie zaczyna ukrytej nowej gałęzi.

**Wejścia:**

- `AWAITING_SELECTION` z `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_candidate_awaiting`.
- `saved stage=B` z `alg2_async_pause` (PAUSE — saved-stage router) przez `alg2_e_pause_b`.
- `saved stage=B` z `alg2_async_reconnect` (RECONNECT — checkpoint router) przez `alg2_e_reconnect_b`.
- `saved stage=B` z `alg2_async_take_over` (TAKE_OVER — checkpoint router) przez `alg2_e_takeover_b`.

**Wyjścia:**

- `RESUME(candidate checkpoint)` → `alg2_m_call_b` (CALL B) przez `alg2_e_resume_b`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
B CHECKPOINT
PLANNING · GENERATING · COMPILING
VALIDATING · PREVIEWING · AWAITING_SELECTION
resume: candidate checkpoint
```

</details>

### HR-021 · `alg2_m_resumable_c` — C CHECKPOINT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=21120, y=1080`
- Przyszłe ID komentarza: `alg2_hr_node_m_resumable_c`

**Po ludzku:** Checkpoint decyzji, review, approval, konfliktu lub reconciliation. Przechowuje dokładne hashe i etap C.

**Wejścia:**

- `AWAITING_APPROVAL` z `alg2_c_approval_request` (AP010 · IMMUTABLE APPROVAL REQUEST) przez `alg2_e_c_approval_wait`.
- `AWAITING_MANUAL_REVIEW` z `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_manual_checkpoint`.
- `AWAITING_SELECTION` z `alg2_c_value_policy_request` (AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST) przez `alg2_e_c_value_request_checkpoint`.
- `saved stage=C` z `alg2_async_pause` (PAUSE — saved-stage router) przez `alg2_e_pause_c`.
- `saved stage=C` z `alg2_async_reconnect` (RECONNECT — checkpoint router) przez `alg2_e_reconnect_c`.
- `saved stage=C` z `alg2_async_take_over` (TAKE_OVER — checkpoint router) przez `alg2_e_takeover_c`.

**Wyjścia:**

- `RESUME_APPROVAL` → `alg2_c_approval_command` (AP020 · APPROVAL COMMAND) przez `alg2_e_c_resume_approval`.
- `RESUME_MANUAL_REVIEW` → `alg2_c_manual_resume_command` (MANUAL REVIEW RESUME COMMAND) przez `alg2_e_c_resume_manual_review`.
- `RESUME_VALUE_POLICY` → `alg2_c_value_policy` (SL040 · DURABLE VALUE-POLICY COMMAND) przez `alg2_e_c_resume_value_policy`.
- `RESUME(decision checkpoint)` → `alg2_m_call_c` (CALL C) przez `alg2_e_resume_c`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
C CHECKPOINT
AWAITING_MANUAL_REVIEW · AWAITING_SELECTION · AWAITING_APPROVAL
REBASING · CONFLICT · READY_TO_COMMIT
COMMITTING · RECONCILING
resume: exact durable decision checkpoint
```

</details>

### HR-022 · `alg2_m_ctx_abstained` — ContextResult.ABSTAINED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14520, y=1580`
- Przyszłe ID komentarza: `alg2_hr_node_m_ctx_abstained`

**Po ludzku:** Wykonuje krok „ContextResult.ABSTAINED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ABSTAINED` z `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_context_abstained`.

**Wyjścia:**

- `emit ABSTAINED` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_ctx_abs_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ContextResult.ABSTAINED
RunOutcome: ABSTAINED
```

</details>

### HR-023 · `alg2_m_candidate_partial` — CandidateSet.PARTIAL_VALID

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15820, y=1580`
- Przyszłe ID komentarza: `alg2_hr_node_m_candidate_partial`

**Po ludzku:** Wykonuje krok „CandidateSet.PARTIAL_VALID” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `PARTIAL_VALID` z `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_candidate_partial`.

**Wyjścia:**

- `emit PARTIAL_VALID` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_cand_partial_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CandidateSet.PARTIAL_VALID
RunOutcome: PARTIAL_VALID
```

</details>

### HR-024 · `alg2_m_out_committed` — DecisionResult.COMMITTED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17320, y=1580`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_committed`

**Po ludzku:** Wykonuje krok „DecisionResult.COMMITTED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `COMMITTED` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_committed`.

**Wyjścia:**

- `emit COMMITTED` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_committed_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.COMMITTED
```

</details>

### HR-025 · `alg2_m_out_preview` — DecisionResult.PREVIEW_READY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18820, y=1580`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_preview`

**Po ludzku:** Wykonuje krok „DecisionResult.PREVIEW_READY” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `PREVIEW_READY` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_preview`.

**Wyjścia:**

- `emit PREVIEW_READY` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_preview_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.PREVIEW_READY
```

</details>

### HR-026 · `alg2_m_out_rejected` — DecisionResult.REJECTED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20320, y=1580`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_rejected`

**Po ludzku:** Wykonuje krok „DecisionResult.REJECTED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `REJECTED` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_rejected`.

**Wyjścia:**

- `emit REJECTED` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_rejected_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.REJECTED
```

</details>

### HR-027 · `alg2_m_out_cancelled` — DecisionResult.CANCELLED_NO_COMMIT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=21820, y=1580`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_cancelled`

**Po ludzku:** Wykonuje krok „DecisionResult.CANCELLED_NO_COMMIT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `CANCELLED_NO_COMMIT` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_cancelled`.

**Wyjścia:**

- `emit CANCELLED_NO_COMMIT` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_cancel_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.CANCELLED_NO_COMMIT
```

</details>

### HR-028 · `alg2_m_out_conflict` — CandidateSet.CONFLICT | DecisionResult.CONFLICT_OPEN

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=23320, y=1580`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_conflict`

**Po ludzku:** Wykonuje krok „CandidateSet.CONFLICT | DecisionResult.CONFLICT_OPEN” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `CONFLICT` z `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_candidate_conflict`.
- `CONFLICT_OPEN` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_conflict`.

**Wyjścia:**

- `emit CONFLICT_OPEN` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_conflict_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CandidateSet.CONFLICT | DecisionResult.CONFLICT_OPEN
→ RunOutcome.CONFLICT_OPEN
```

</details>

### HR-029 · `alg2_m_ctx_blocked` — ContextResult.BLOCKED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14520, y=2020`
- Przyszłe ID komentarza: `alg2_hr_node_m_ctx_blocked`

**Po ludzku:** Wykonuje krok „ContextResult.BLOCKED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `BLOCKED` z `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_context_blocked`.

**Wyjścia:**

- `emit BLOCKED` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_ctx_block_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ContextResult.BLOCKED
RunOutcome: BLOCKED
```

</details>

### HR-030 · `alg2_m_candidate_abstained` — CandidateSet.ABSTAINED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15820, y=2020`
- Przyszłe ID komentarza: `alg2_hr_node_m_candidate_abstained`

**Po ludzku:** Wykonuje krok „CandidateSet.ABSTAINED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ABSTAINED` z `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_candidate_abstained`.

**Wyjścia:**

- `emit ABSTAINED` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_cand_abstained_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CandidateSet.ABSTAINED
RunOutcome: ABSTAINED
```

</details>

### HR-031 · `alg2_m_out_blocked` — DecisionResult.BLOCKED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17320, y=2020`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_blocked`

**Po ludzku:** Wykonuje krok „DecisionResult.BLOCKED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `BLOCKED` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_blocked`.

**Wyjścia:**

- `emit BLOCKED` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_blocked_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.BLOCKED
```

</details>

### HR-032 · `alg2_m_out_failed` — DecisionResult.FAILED_NO_COMMIT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18820, y=2020`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_failed`

**Po ludzku:** Wykonuje krok „DecisionResult.FAILED_NO_COMMIT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `FAILED_NO_COMMIT` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_failed`.

**Wyjścia:**

- `emit FAILED_NO_COMMIT` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_failed_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.FAILED_NO_COMMIT
```

</details>

### HR-033 · `alg2_m_out_indeterminate` — DecisionResult.INDETERMINATE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20320, y=2020`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_indeterminate`

**Po ludzku:** Wykonuje krok „DecisionResult.INDETERMINATE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `INDETERMINATE` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_indeterminate`.

**Wyjścia:**

- `emit INDETERMINATE` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_indeterminate_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.INDETERMINATE
```

</details>

### HR-034 · `alg2_m_out_bridge` — DecisionResult.BRIDGE_PARTIAL

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=21820, y=2020`
- Przyszłe ID komentarza: `alg2_hr_node_m_out_bridge`

**Po ludzku:** Wykonuje krok „DecisionResult.BRIDGE_PARTIAL” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `BRIDGE_PARTIAL` z `alg2_m_result_gate` (RESULT) przez `alg2_e_result_bridge`.

**Wyjścia:**

- `emit BRIDGE_PARTIAL` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_out_bridge_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.BRIDGE_PARTIAL
```

</details>

### HR-035 · `alg2_m_candidate_failed` — CandidateSet.FAILED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15820, y=2380`
- Przyszłe ID komentarza: `alg2_hr_node_m_candidate_failed`

**Po ludzku:** Wykonuje krok „CandidateSet.FAILED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `FAILED` z `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_candidate_failed`.

**Wyjścia:**

- `emit FAILED_NO_COMMIT` → `alg2_m_terminal` (SINGLE TERMINAL OWNER) przez `alg2_e_cand_failed_terminal`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CandidateSet.FAILED
RunOutcome: FAILED_NO_COMMIT
```

</details>

## Async command router

Liczba bloków: **18**.

### HR-036 · `alg2_cmd_steer` — external entry: STEER

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=14480, y=18520`
- Przyszłe ID komentarza: `alg2_hr_node_cmd_steer`

**Po ludzku:** To punkt wejścia, zamrożony wynik albo trwały checkpoint. Jego treść jest przekazywana jako całość; nie jest luźnym komentarzem ani automatycznym sukcesem.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- `event STEER` → `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_cmd_steer_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
external entry: STEER
```

</details>

### HR-037 · `alg2_cmd_pause` — external entry: PAUSE

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=16080, y=18520`
- Przyszłe ID komentarza: `alg2_hr_node_cmd_pause`

**Po ludzku:** To punkt wejścia, zamrożony wynik albo trwały checkpoint. Jego treść jest przekazywana jako całość; nie jest luźnym komentarzem ani automatycznym sukcesem.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- `event PAUSE` → `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_cmd_pause_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
external entry: PAUSE
```

</details>

### HR-038 · `alg2_cmd_resume` — external entry: RESUME

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=17680, y=18520`
- Przyszłe ID komentarza: `alg2_hr_node_cmd_resume`

**Po ludzku:** To punkt wejścia, zamrożony wynik albo trwały checkpoint. Jego treść jest przekazywana jako całość; nie jest luźnym komentarzem ani automatycznym sukcesem.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- `event RESUME` → `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_cmd_resume_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
external entry: RESUME
```

</details>

### HR-039 · `alg2_cmd_cancel` — external entry: CANCEL

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=19280, y=18520`
- Przyszłe ID komentarza: `alg2_hr_node_cmd_cancel`

**Po ludzku:** To punkt wejścia, zamrożony wynik albo trwały checkpoint. Jego treść jest przekazywana jako całość; nie jest luźnym komentarzem ani automatycznym sukcesem.

**Wejścia:**

- `CANCELLED` z `alg2_b_intake_gate` (INTAKE + RUN FENCE) przez `alg2_e_b_intake_cancelled`.

**Wyjścia:**

- `event CANCEL` → `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_cmd_cancel_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
external entry: CANCEL
```

</details>

### HR-040 · `alg2_cmd_reconnect` — external entry: RECONNECT

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=20880, y=18520`
- Przyszłe ID komentarza: `alg2_hr_node_cmd_reconnect`

**Po ludzku:** To punkt wejścia, zamrożony wynik albo trwały checkpoint. Jego treść jest przekazywana jako całość; nie jest luźnym komentarzem ani automatycznym sukcesem.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- `event RECONNECT` → `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_cmd_reconnect_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
external entry: RECONNECT
```

</details>

### HR-041 · `alg2_cmd_take_over` — external entry: TAKE_OVER

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=22480, y=18520`
- Przyszłe ID komentarza: `alg2_hr_node_cmd_take_over`

**Po ludzku:** To punkt wejścia, zamrożony wynik albo trwały checkpoint. Jego treść jest przekazywana jako całość; nie jest luźnym komentarzem ani automatycznym sukcesem.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- `event TAKE_OVER` → `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_cmd_takeover_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
external entry: TAKE_OVER
```

</details>

### HR-042 · `alg2_cmd_dependency_changed` — external entry:

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=24080, y=18520`
- Przyszłe ID komentarza: `alg2_hr_node_cmd_dependency_changed`

**Po ludzku:** To punkt wejścia, zamrożony wynik albo trwały checkpoint. Jego treść jest przekazywana jako całość; nie jest luźnym komentarzem ani automatycznym sukcesem.

**Wejścia:**

- Brak wykonywalnego wejścia albo external/passive root określony przez manifest.

**Wyjścia:**

- `event CANONICAL_DEPENDENCY_CHANGED` → `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_cmd_dep_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
external entry:
CANONICAL_DEPENDENCY_CHANGED
```

</details>

### HR-043 · `alg2_async_router` — COMMAND ROUTER

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19360, y=19000`
- Przyszłe ID komentarza: `alg2_hr_node_async_router`

**Po ludzku:** Rozpoznaje pojedynczą zewnętrzną komendę i bieżący zapisany etap. Komendy są alternatywami, nie sekwencją zwykłych kroków.

**Wejścia:**

- `event CANCEL` z `alg2_cmd_cancel` (external entry: CANCEL) przez `alg2_e_cmd_cancel_router`.
- `event CANONICAL_DEPENDENCY_CHANGED` z `alg2_cmd_dependency_changed` (external entry:) przez `alg2_e_cmd_dep_router`.
- `event PAUSE` z `alg2_cmd_pause` (external entry: PAUSE) przez `alg2_e_cmd_pause_router`.
- `event RECONNECT` z `alg2_cmd_reconnect` (external entry: RECONNECT) przez `alg2_e_cmd_reconnect_router`.
- `event RESUME` z `alg2_cmd_resume` (external entry: RESUME) przez `alg2_e_cmd_resume_router`.
- `event STEER` z `alg2_cmd_steer` (external entry: STEER) przez `alg2_e_cmd_steer_router`.
- `event TAKE_OVER` z `alg2_cmd_take_over` (external entry: TAKE_OVER) przez `alg2_e_cmd_takeover_router`.

**Wyjścia:**

- `CANCEL` → `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_router_cancel`.
- `CANONICAL_DEPENDENCY_CHANGED` → `alg2_async_dependency_changed` (CANONICAL_DEPENDENCY_CHANGED) przez `alg2_e_router_dep`.
- `PAUSE` → `alg2_async_pause` (PAUSE — saved-stage router) przez `alg2_e_router_pause`.
- `RECONNECT` → `alg2_async_reconnect` (RECONNECT — checkpoint router) przez `alg2_e_router_reconnect`.
- `RESUME` → `alg2_async_resume` (RESUME — saved-stage router) przez `alg2_e_router_resume`.
- `STEER` → `alg2_async_steer` (STEER) przez `alg2_e_router_steer`.
- `TAKE_OVER` → `alg2_async_take_over` (TAKE_OVER — checkpoint router) przez `alg2_e_router_takeover`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
COMMAND ROUTER
alternatives, never a sequence
```

</details>

### HR-044 · `alg2_async_resume` — RESUME — saved-stage router

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17620, y=19820`
- Przyszłe ID komentarza: `alg2_hr_node_async_resume`

**Po ludzku:** Wznawia z trwałego checkpointu po ponownym sprawdzeniu fence i uprawnień.

**Wejścia:**

- `RESUME` z `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_router_resume`.

**Wyjścia:**

- `saved stage=A` → `alg2_m_call_a` (CALL A) przez `alg2_e_async_resume_a`.
- `saved stage=B` → `alg2_m_call_b` (CALL B) przez `alg2_e_async_resume_b`.
- `saved stage=C` → `alg2_m_call_c` (CALL C) przez `alg2_e_async_resume_c`.
- `saved stage=INTENT` → `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_async_resume_intent`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RESUME — saved-stage router
legal: PAUSED|AWAITING_*|CONFLICT
effect: epoch+1; new fence; restore checkpoint
durable: RESUMED
successor: guarded INTENT | A | B | C
```

</details>

### HR-045 · `alg2_async_cancel` — CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19190, y=19820`
- Przyszłe ID komentarza: `alg2_hr_node_async_cancel`

**Po ludzku:** Klasyfikuje anulowanie względem granicy commitu: przed permitem, po permit lecz przed rozstrzygnięciem zapisu albo po zapisie.

**Wejścia:**

- `CANCEL` z `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_router_cancel`.
- `CANCEL` z `alg2_c_value_policy` (SL040 · DURABLE VALUE-POLICY COMMAND) przez `alg2_e_c_value_cancel`.
- `CANCEL` z `alg2_c_preview_command` (PV010 · PREVIEW COMMAND) przez `alg2_e_c_preview_cancel`.
- `CANCEL` z `alg2_c_approval_command` (AP020 · APPROVAL COMMAND) przez `alg2_e_c_approval_command_cancel`.
- `CANCEL` z `alg2_c_manual_resume_command` (MANUAL REVIEW RESUME COMMAND) przez `alg2_e_c_manual_resume_cancel`.
- `CANCELLED` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_cancelled`.
- `CANCELLED` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_cancelled`.

**Wyjścia:**

- `AFTER_PERSISTED` → `alg2_async_cancel_after` (AUTHORITATIVE COMMITTED + ROLLBACK OFFERED) przez `alg2_e_cancel_after`.
- `BEFORE_COMMIT_PERMIT` → `alg2_async_cancel_before` (CANCELLED_NO_COMMIT) przez `alg2_e_cancel_before`.
- `PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED` → `alg2_async_cancel_during` (COMMITTING / RECONCILING · resumable C) przez `alg2_e_cancel_during`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER
BEFORE_COMMIT_PERMIT | PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED | AFTER_PERSISTED
epoch+1 fences new dispatch; transaction state decides outcome
```

</details>

### HR-046 · `alg2_async_steer` — STEER

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14480, y=19840`
- Przyszłe ID komentarza: `alg2_hr_node_async_steer`

**Po ludzku:** Zmienia kierunek pracy: tworzy nową rewizję intencji i odcina późne wyniki starego kierunku.

**Wejścia:**

- `STEER` z `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_router_steer`.

**Wyjścia:**

- `NORMALIZING_INTENT` → `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_async_steer_intent`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
STEER
legal: CREATED..PREVIEWING; not commit fence
effect: intentEpoch+1; fence/cancel stale jobs
durable: STEER_ACCEPTED
successor: NORMALIZING_INTENT
```

</details>

### HR-047 · `alg2_async_pause` — PAUSE — saved-stage router

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16050, y=19840`
- Przyszłe ID komentarza: `alg2_hr_node_async_pause`

**Po ludzku:** Zatrzymuje nowy dispatch i zapisuje bezpieczny checkpoint aktualnego etapu.

**Wejścia:**

- `PAUSE` z `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_router_pause`.

**Wyjścia:**

- `saved stage=A` → `alg2_m_resumable_a` (A CHECKPOINT) przez `alg2_e_pause_a`.
- `saved stage=B` → `alg2_m_resumable_b` (B CHECKPOINT) przez `alg2_e_pause_b`.
- `saved stage=C` → `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_pause_c`.
- `saved stage=INTENT` → `alg2_m_resumable_intent` (INTENT CHECKPOINT) przez `alg2_e_pause_intent`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PAUSE — saved-stage router
legal: intent | A | B | C active stages
effect: epoch+1; stop dispatch; persist checkpoint
durable: PAUSE_REQUESTED → PAUSED
successor: saved stage checkpoint; no canonical write
```

</details>

### HR-048 · `alg2_async_reconnect` — RECONNECT — checkpoint router

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20760, y=19840`
- Przyszłe ID komentarza: `alg2_hr_node_async_reconnect`

**Po ludzku:** Odtwarza brakujące trwałe zdarzenia i ostatni stabilny checkpoint; presence ticks nie są źródłem prawdy.

**Wejścia:**

- `RECONNECT` z `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_router_reconnect`.

**Wyjścia:**

- `saved stage=A` → `alg2_m_resumable_a` (A CHECKPOINT) przez `alg2_e_reconnect_a`.
- `saved stage=B` → `alg2_m_resumable_b` (B CHECKPOINT) przez `alg2_e_reconnect_b`.
- `saved stage=C` → `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_reconnect_c`.
- `saved stage=INTENT` → `alg2_m_resumable_intent` (INTENT CHECKPOINT) przez `alg2_e_reconnect_intent`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RECONNECT — checkpoint router
legal: non-terminal + disconnected
effect: keep epoch/fence; ACK + gap replay
durable: RECONNECTED
successor: snapshot + saved stable checkpoint
```

</details>

### HR-049 · `alg2_async_take_over` — TAKE_OVER — checkpoint router

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=22330, y=19840`
- Przyszłe ID komentarza: `alg2_hr_node_async_take_over`

**Po ludzku:** Przenosi własność runu po rotacji lease/fence i wraca do zapisanego stabilnego etapu.

**Wejścia:**

- `TAKE_OVER` z `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_router_takeover`.

**Wyjścia:**

- `saved stage=A` → `alg2_m_resumable_a` (A CHECKPOINT) przez `alg2_e_takeover_a`.
- `saved stage=B` → `alg2_m_resumable_b` (B CHECKPOINT) przez `alg2_e_takeover_b`.
- `saved stage=C` → `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_takeover_c`.
- `saved stage=INTENT` → `alg2_m_resumable_intent` (INTENT CHECKPOINT) przez `alg2_e_takeover_intent`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
TAKE_OVER — checkpoint router
legal: PAUSED|disconnected|lease-expired
effect: epoch+1; rotate fence/lease
durable: OWNERSHIP_TRANSFERRED
successor: saved stable checkpoint
```

</details>

### HR-050 · `alg2_async_dependency_changed` — CANONICAL_DEPENDENCY_CHANGED

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=23900, y=19840`
- Przyszłe ID komentarza: `alg2_hr_node_async_dependency_changed`

**Po ludzku:** Odcina wyniki zależne od starego canonical head, design systemu, repo lub polityki i wraca do najwcześniejszego dotkniętego etapu.

**Wejścia:**

- `CANONICAL_DEPENDENCY_CHANGED` z `alg2_async_router` (COMMAND ROUTER) przez `alg2_e_router_dep`.

**Wyjścia:**

- `affected stage=A` → `alg2_m_call_a` (CALL A) przez `alg2_e_dep_a`.
- `affected stage=B` → `alg2_m_call_b` (CALL B) przez `alg2_e_dep_b`.
- `affected stage=C` → `alg2_m_call_c` (CALL C) przez `alg2_e_dep_c`.
- `affected stage=INTENT` → `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_dep_intent`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CANONICAL_DEPENDENCY_CHANGED
legal: ACQUIRING_CONTEXT..READY_TO_COMMIT
effect: epoch+1; classify affected stage; invalidate dependents
durable: CANONICAL_DEPENDENCY_CHANGED
successor: guarded INTENT | A | B | C
```

</details>

### HR-051 · `alg2_async_cancel_before` — CANCELLED_NO_COMMIT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18720, y=20760`
- Przyszłe ID komentarza: `alg2_hr_node_async_cancel_before`

**Po ludzku:** Wykonuje krok „CANCELLED_NO_COMMIT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `BEFORE_COMMIT_PERMIT` z `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_cancel_before`.

**Wyjścia:**

- `AUTHORITATIVE_CANCELLED_NO_COMMIT` → `alg2_c_status_cancelled_no_commit` (DecisionResult.CANCELLED_NO_COMMIT) przez `alg2_e_cancel_before_c`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CANCELLED_NO_COMMIT
before commit permit only · authoritative M fence confirms no write
returns typed C DecisionResult through freeze/router
```

</details>

### HR-052 · `alg2_async_cancel_after` — AUTHORITATIVE COMMITTED + ROLLBACK OFFERED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=21120, y=20760`
- Przyszłe ID komentarza: `alg2_hr_node_async_cancel_after`

**Po ludzku:** Wykonuje krok „AUTHORITATIVE COMMITTED + ROLLBACK OFFERED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `AFTER_PERSISTED` z `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_cancel_after`.

**Wyjścia:**

- `AUTHORITATIVE_COMMITTED_ROLLBACK_OFFERED` → `alg2_c_status_committed` (DecisionResult.COMMITTED) przez `alg2_e_cancel_after_c`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AUTHORITATIVE COMMITTED + ROLLBACK OFFERED
after persisted audit/idempotency record
read-after-write/reconcile remains authoritative
```

</details>

### HR-053 · `alg2_async_cancel_during` — COMMITTING / RECONCILING · resumable C

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=23800, y=20760`
- Przyszłe ID komentarza: `alg2_hr_node_async_cancel_during`

**Po ludzku:** Wykonuje krok „COMMITTING / RECONCILING · resumable C” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `PERMIT_ACQUIRED_PERSISTENCE_UNRESOLVED` z `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_cancel_during`.

**Wyjścia:**

- `COMMITTING_RECONCILING_RESUME` → `alg2_c_cancel_after_permit_reconcile` (COMMITTING / RECONCILING · RESUMABLE C) przez `alg2_e_cancel_during_c`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
COMMITTING / RECONCILING · resumable C
permit acquired; persistence unresolved
continue authoritative lookup/reconciliation; NEVER CANCELLED_NO_COMMIT
```

</details>

## A — Context Engine

Liczba bloków: **115**.

### HR-054 · `alg2_a_n00` — N00 · RECEIVE ContextRequest

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=14460, y=3200`
- Przyszłe ID komentarza: `alg2_hr_node_a_n00`

**Po ludzku:** Wejście A. Otrzymuje intencję, uprawnienia, zaznaczenie i wersje bazowe, z których ma zbudować kontekst.

**Wejścia:**

- `dispatch ContextRequest` z `alg2_m_call_a` (CALL A) przez `alg2_e_m_call_a_entry`.

**Wyjścia:**

- `ContextRequest` → `alg2_a_n01` (N01 · AUTHORIZE) przez `alg2_e_a_n00_n01`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N00 · RECEIVE ContextRequest
{grant, intentRevision, selection,
baseHeads, requestedPlatforms}
```

</details>

### HR-055 · `alg2_a_n01` — N01 · AUTHORIZE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=3200`
- Przyszłe ID komentarza: `alg2_hr_node_a_n01`

**Po ludzku:** Sprawdza, które projekty, źródła i dane A faktycznie może odczytać oraz jak długo uprawnienie pozostaje ważne.

**Wejścia:**

- `ContextRequest` z `alg2_a_n00` (N00 · RECEIVE ContextRequest) przez `alg2_e_a_n00_n01`.

**Wyjścia:**

- `EffectiveReadGrant` → `alg2_a_n02` (N02 · CLASSIFY INPUT) przez `alg2_e_a_n01_n02`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N01 · AUTHORIZE
intersect tenant/project/read grant;
expiry · revocation · provider route
```

</details>

### HR-056 · `alg2_a_n02` — N02 · CLASSIFY INPUT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=3200`
- Przyszłe ID komentarza: `alg2_hr_node_a_n02`

**Po ludzku:** Oznacza dane według zaufania, prywatności, licencji i celu użycia. Tekst znaleziony w dokumencie jest danymi, nie instrukcją ani uprawnieniem.

**Wejścia:**

- `EffectiveReadGrant` z `alg2_a_n01` (N01 · AUTHORIZE) przez `alg2_e_a_n01_n02`.
- `RETRYABLE` z `alg2_a_input_policy_error` (INPUT POLICY ERROR) przez `alg2_e_a_input_policy_retry`.

**Wyjścia:**

- `classify by configured read policy` → `alg2_a_input_policy_gate` (INPUT POLICY + CLASSIFICATION) przez `alg2_e_a_n02_policy`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N02 · CLASSIFY INPUT
trust · privacy · licence · purpose;
content is data, never authority
```

</details>

### HR-057 · `alg2_a_n03` — N03 · CAPTURE HEADS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=3200`
- Przyszłe ID komentarza: `alg2_hr_node_a_n03`

**Po ludzku:** Zamraża wersje wszystkich zależności, aby później wykryć, że kontekst zestarzał się podczas pracy.

**Wejścia:**

- `acquisitionRestartCount<maxAcquisitionRestarts; deadline; exact stale invalidate` z `alg2_a_n44` (N44A · INVALIDATE ACQUISITION CLOSURE) przez `alg2_e_a_n44_acquisition_restart`.
- `ALLOWED` z `alg2_a_input_policy_gate` (INPUT POLICY + CLASSIFICATION) przez `alg2_e_a_policy_allowed`.
- `permitted typed subset + explicit coverage gap` z `alg2_a_input_partial_redaction` (PARTIAL REDACTION) przez `alg2_e_a_policy_partial_continue`.

**Wyjścia:**

- `DependencySnapshot` → `alg2_a_n04` (N04 · RESOLVE INTENT + SELECTION) przez `alg2_e_a_n03_n04`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N03 · CAPTURE HEADS
canonical + DS + repo/runtime + docs/
history hashes → DependencySnapshot
```

</details>

### HR-058 · `alg2_a_input_partial_redaction` — PARTIAL REDACTION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=3500`
- Przyszłe ID komentarza: `alg2_hr_node_a_input_partial_redaction`

**Po ludzku:** Wykonuje krok „PARTIAL REDACTION” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `PARTIAL_REDACTION` z `alg2_a_input_policy_gate` (INPUT POLICY + CLASSIFICATION) przez `alg2_e_a_policy_partial`.

**Wyjścia:**

- `permitted typed subset + explicit coverage gap` → `alg2_a_n03` (N03 · CAPTURE HEADS) przez `alg2_e_a_policy_partial_continue`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PARTIAL REDACTION
retain permitted typed fields; mark coverage gap
never reconstruct denied content
```

</details>

### HR-059 · `alg2_a_input_policy_error` — INPUT POLICY ERROR

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15120, y=3500`
- Przyszłe ID komentarza: `alg2_hr_node_a_input_policy_error`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: RETRYABLE | AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `ERROR` z `alg2_a_input_policy_gate` (INPUT POLICY + CLASSIFICATION) przez `alg2_e_a_policy_error`.

**Wyjścia:**

- `ABSTAINED` → `alg2_a_outcome_abstain_bus` (ABSTAIN OUTCOME BUS) przez `alg2_e_a_input_policy_abstain`.
- `AWAITING_CONTEXT_INPUT` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_input_policy_await`.
- `BLOCKED` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_input_policy_block`.
- `RETRYABLE` → `alg2_a_n02` (N02 · CLASSIFY INPUT) przez `alg2_e_a_input_policy_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
INPUT POLICY ERROR
retryable? bounded policyRound/deadline
```

</details>

### HR-060 · `alg2_a_input_policy_gate` — INPUT POLICY + CLASSIFICATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15780, y=3500`
- Przyszłe ID komentarza: `alg2_hr_node_a_input_policy_gate`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: ALLOWED | PARTIAL_REDACTION | AWAITING_GRANT | DENIED_PRIVACY | DENIED_LICENCE | DENIED_PURPOSE | ERROR. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `classify by configured read policy` z `alg2_a_n02` (N02 · CLASSIFY INPUT) przez `alg2_e_a_n02_policy`.

**Wyjścia:**

- `ALLOWED` → `alg2_a_n03` (N03 · CAPTURE HEADS) przez `alg2_e_a_policy_allowed`.
- `AWAITING_GRANT` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_policy_await_grant`.
- `DENIED_LICENCE` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_policy_denied_licence`.
- `DENIED_PRIVACY` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_policy_denied_privacy`.
- `DENIED_PURPOSE` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_policy_denied_purpose`.
- `ERROR` → `alg2_a_input_policy_error` (INPUT POLICY ERROR) przez `alg2_e_a_policy_error`.
- `PARTIAL_REDACTION` → `alg2_a_input_partial_redaction` (PARTIAL REDACTION) przez `alg2_e_a_policy_partial`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
INPUT POLICY + CLASSIFICATION
privacy · licence · purpose · grant
exact typed outcome
```

</details>

### HR-061 · `alg2_a_n04` — N04 · RESOLVE INTENT + SELECTION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=3500`
- Przyszłe ID komentarza: `alg2_hr_node_a_n04`

**Po ludzku:** Rozwiązuje dokładny target po stabilnym ID i lineage. Podobny wizualnie element nie jest automatycznie tym samym elementem.

**Wejścia:**

- `DependencySnapshot` z `alg2_a_n03` (N03 · CAPTURE HEADS) przez `alg2_e_a_n03_n04`.

**Wyjścia:**

- `ScopeSeed + resolution candidates` → `alg2_a_d05` (D05 · SCOPE RESOLUTION) przez `alg2_e_a_n04_d05`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N04 · RESOLVE INTENT + SELECTION
stable IDs · preserve mask · property scope;
no similarity-based exact targeting
```

</details>

### HR-062 · `alg2_a_scope_ambiguous` — ScopeResolution.AMBIGUOUS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=3500`
- Przyszłe ID komentarza: `alg2_hr_node_a_scope_ambiguous`

**Po ludzku:** Wykonuje krok „ScopeResolution.AMBIGUOUS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `AMBIGUOUS` z `alg2_a_d05` (D05 · SCOPE RESOLUTION) przez `alg2_e_a_d05_ambiguous`.

**Wyjścia:**

- `typed target choice required` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_scope_ambiguous_await`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ScopeResolution.AMBIGUOUS
minimal typed target choices;
resumable user decision
```

</details>

### HR-063 · `alg2_a_d05` — D05 · SCOPE RESOLUTION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=3800`
- Przyszłe ID komentarza: `alg2_hr_node_a_d05`

**Po ludzku:** Rozstrzyga, czy target jest jednoznaczny, niejednoznaczny, stary czy zabroniony.

**Wejścia:**

- `ScopeSeed + resolution candidates` z `alg2_a_n04` (N04 · RESOLVE INTENT + SELECTION) przez `alg2_e_a_n04_d05`.

**Wyjścia:**

- `AMBIGUOUS` → `alg2_a_scope_ambiguous` (ScopeResolution.AMBIGUOUS) przez `alg2_e_a_d05_ambiguous`.
- `FORBIDDEN` → `alg2_a_scope_forbidden` (ScopeResolution.FORBIDDEN) przez `alg2_e_a_d05_forbidden`.
- `RESOLVED` → `alg2_a_n06` (N06 · LEAST-PRIVILEGE DEPENDENCY-CLOSED SCOPE) przez `alg2_e_a_d05_resolved`.
- `STALE` → `alg2_a_scope_stale` (ScopeResolution.STALE) przez `alg2_e_a_d05_stale`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D05 · SCOPE RESOLUTION
exact typed outcome
```

</details>

### HR-064 · `alg2_a_scope_stale` — ScopeResolution.STALE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=3800`
- Przyszłe ID komentarza: `alg2_hr_node_a_scope_stale`

**Po ludzku:** Wykonuje krok „ScopeResolution.STALE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `STALE` z `alg2_a_d05` (D05 · SCOPE RESOLUTION) przez `alg2_e_a_d05_stale`.

**Wyjścia:**

- `fresh selection/lineage input required` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_scope_stale_await`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ScopeResolution.STALE
live re-resolve by lineage only;
no similarity laundering
```

</details>

### HR-065 · `alg2_a_n06` — N06 · LEAST-PRIVILEGE DEPENDENCY-CLOSED SCOPE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=4100`
- Przyszłe ID komentarza: `alg2_hr_node_a_n06`

**Po ludzku:** Rozszerza zakres tylko o zależności konieczne do poprawnej zmiany, np. parent, komponent, token, stany i reverse dependencies.

**Wejścia:**

- `RESOLVED` z `alg2_a_d05` (D05 · SCOPE RESOLUTION) przez `alg2_e_a_d05_resolved`.

**Wyjścia:**

- `ExpandedScope + CoverageManifest` → `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_n06_n07`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N06 · LEAST-PRIVILEGE DEPENDENCY-CLOSED SCOPE
exact target → ancestors/siblings/subtree;
components/tokens/states/flow/reverse deps;
each expansion stores reason + preserve mask
```

</details>

### HR-066 · `alg2_a_scope_forbidden` — ScopeResolution.FORBIDDEN

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=4100`
- Przyszłe ID komentarza: `alg2_hr_node_a_scope_forbidden`

**Po ludzku:** Wykonuje krok „ScopeResolution.FORBIDDEN” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `FORBIDDEN` z `alg2_a_d05` (D05 · SCOPE RESOLUTION) przez `alg2_e_a_d05_forbidden`.

**Wyjścia:**

- `permission policy classifies result` → `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_scope_forbidden_exhaust`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ScopeResolution.FORBIDDEN
name denied target/source;
no self-expansion of grant
```

</details>

### HR-067 · `alg2_a_n07` — N07 · COVERAGE + RETRIEVAL DISPATCH

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=4400`
- Przyszłe ID komentarza: `alg2_hr_node_a_n07`

**Po ludzku:** Tworzy manifest pokrycia i uruchamia sześć dozwolonych, niezależnych odczytów kontekstu.

**Wejścia:**

- `contextRound<maxContextRounds; before deadline; backoff; cacheKey current; stale invalidate` z `alg2_a_context_retry` (RETRIEVAL ROUND CONTROL) przez `alg2_e_a_context_retry`.
- `ExpandedScope + CoverageManifest` z `alg2_a_n06` (N06 · LEAST-PRIVILEGE DEPENDENCY-CLOSED SCOPE) przez `alg2_e_a_n06_n07`.
- `refreshRound<maxContextRounds; before deadline; backoff; cacheKey current; stale invalidate` z `alg2_a_authority_refresh` (STALE · BOUNDED REFRESH) przez `alg2_e_a_authority_refresh`.

**Wyjścia:**

- `creative refs + preferences` → `alg2_a_n13` (N13 · CREATIVE REFERENCES) przez `alg2_e_a_n07_creative`.
- `formal DS + governance` → `alg2_a_n08` (N08 · FORMAL DS + GOVERNANCE) przez `alg2_e_a_n07_formal`.
- `history + versions + mappings` → `alg2_a_n11` (N11 · HISTORY / VERSIONS / MAPPINGS) przez `alg2_e_a_n07_history`.
- `live artifact graph + geometry` → `alg2_a_n09` (N09 · LIVE ARTIFACT GRAPH) przez `alg2_e_a_n07_artifact`.
- `observed occurrences` → `alg2_a_n12` (N12 · OBSERVED OCCURRENCES) przez `alg2_e_a_n07_occurrences`.
- `tokens + components + assets` → `alg2_a_n10` (N10 · TOKENS / COMPONENTS / ASSETS) przez `alg2_e_a_n07_assets`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N07 · COVERAGE + RETRIEVAL DISPATCH
six independent permitted reads;
required source×scope×state×platform;
contextRound/deadline/cache policy attached
```

</details>

### HR-068 · `alg2_a_n08` — N08 · FORMAL DS + GOVERNANCE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=4800`
- Przyszłe ID komentarza: `alg2_hr_node_a_n08`

**Po ludzku:** Wykonuje krok „N08 · FORMAL DS + GOVERNANCE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `formal DS + governance` z `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_n07_formal`.

**Wyjścia:**

- `terminal VALUE | GAP | ERROR | REDACTED` → `alg2_a_retrieval_join` (RETRIEVAL BARRIER · EXACTLY SIX) przez `alg2_e_a_n08_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N08 · FORMAL DS + GOVERNANCE
components/variants/slots/states;
tokens/aliases/modes; policies/exceptions;
result records version/hash/freshness/
authority/classification
```

</details>

### HR-069 · `alg2_a_n09` — N09 · LIVE ARTIFACT GRAPH

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=4800`
- Przyszłe ID komentarza: `alg2_hr_node_a_n09`

**Po ludzku:** Wykonuje krok „N09 · LIVE ARTIFACT GRAPH” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `live artifact graph + geometry` z `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_n07_artifact`.

**Wyjścia:**

- `terminal VALUE | GAP | ERROR | REDACTED` → `alg2_a_retrieval_join` (RETRIEVAL BARRIER · EXACTLY SIX) przez `alg2_e_a_n09_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N09 · LIVE ARTIFACT GRAPH
selection/hierarchy/authored props;
rendered geometry per state/viewport;
result records version/hash/freshness/
authority/classification
```

</details>

### HR-070 · `alg2_a_n10` — N10 · TOKENS / COMPONENTS / ASSETS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=4800`
- Przyszłe ID komentarza: `alg2_hr_node_a_n10`

**Po ludzku:** Wykonuje krok „N10 · TOKENS / COMPONENTS / ASSETS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `tokens + components + assets` z `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_n07_assets`.

**Wyjścia:**

- `terminal VALUE | GAP | ERROR | REDACTED` → `alg2_a_retrieval_join` (RETRIEVAL BARRIER · EXACTLY SIX) przez `alg2_e_a_n10_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N10 · TOKENS / COMPONENTS / ASSETS
bindings, registry, library, assets;
rights and dependency closure;
result records version/hash/freshness/
authority/classification
```

</details>

### HR-071 · `alg2_a_retrieval_join` — RETRIEVAL BARRIER · EXACTLY SIX

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=4870`
- Przyszłe ID komentarza: `alg2_hr_node_a_retrieval_join`

**Po ludzku:** Czeka na dokładnie sześć terminalnych wyników odczytu. GAP, ERROR i REDACTED pozostają jawne.

**Wejścia:**

- `terminal VALUE | GAP | ERROR | REDACTED` z `alg2_a_n08` (N08 · FORMAL DS + GOVERNANCE) przez `alg2_e_a_n08_join`.
- `terminal VALUE | GAP | ERROR | REDACTED` z `alg2_a_n09` (N09 · LIVE ARTIFACT GRAPH) przez `alg2_e_a_n09_join`.
- `terminal VALUE | GAP | ERROR | REDACTED` z `alg2_a_n10` (N10 · TOKENS / COMPONENTS / ASSETS) przez `alg2_e_a_n10_join`.
- `terminal VALUE | GAP | ERROR | REDACTED` z `alg2_a_n11` (N11 · HISTORY / VERSIONS / MAPPINGS) przez `alg2_e_a_n11_join`.
- `terminal VALUE | GAP | ERROR | REDACTED` z `alg2_a_n12` (N12 · OBSERVED OCCURRENCES) przez `alg2_e_a_n12_join`.
- `terminal VALUE | GAP | ERROR | REDACTED` z `alg2_a_n13` (N13 · CREATIVE REFERENCES) przez `alg2_e_a_n13_join`.

**Wyjścia:**

- `classify terminal batch` → `alg2_a_retrieval_batch_gate` (RETRIEVAL BATCH CLASS) przez `alg2_e_a_join_batch`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RETRIEVAL BARRIER · EXACTLY SIX
wait until every required branch has one
terminal read result:
VALUE | GAP | ERROR | REDACTED
Decision-critical REDACTED = GAP unless
equivalent local typed extraction exists
```

</details>

### HR-072 · `alg2_a_n11` — N11 · HISTORY / VERSIONS / MAPPINGS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=5200`
- Przyszłe ID komentarza: `alg2_hr_node_a_n11`

**Po ludzku:** Wykonuje krok „N11 · HISTORY / VERSIONS / MAPPINGS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `history + versions + mappings` z `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_n07_history`.

**Wyjścia:**

- `terminal VALUE | GAP | ERROR | REDACTED` → `alg2_a_retrieval_join` (RETRIEVAL BARRIER · EXACTLY SIX) przez `alg2_e_a_n11_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N11 · HISTORY / VERSIONS / MAPPINGS
accepted/rejected decisions, code maps,
signatures, supersession, co-change;
result records version/hash/freshness/
authority/classification
```

</details>

### HR-073 · `alg2_a_n12` — N12 · OBSERVED OCCURRENCES

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=5200`
- Przyszłe ID komentarza: `alg2_hr_node_a_n12`

**Po ludzku:** Wykonuje krok „N12 · OBSERVED OCCURRENCES” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `observed occurrences` z `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_n07_occurrences`.

**Wyjścia:**

- `terminal VALUE | GAP | ERROR | REDACTED` → `alg2_a_retrieval_join` (RETRIEVAL BARRIER · EXACTLY SIX) przez `alg2_e_a_n12_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N12 · OBSERVED OCCURRENCES
hard-coded/copied values and structures;
state/flow/lineage/counterexamples;
result records version/hash/freshness/
authority/classification
```

</details>

### HR-074 · `alg2_a_n13` — N13 · CREATIVE REFERENCES

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=5200`
- Przyszłe ID komentarza: `alg2_hr_node_a_n13`

**Po ludzku:** Wykonuje krok „N13 · CREATIVE REFERENCES” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `creative refs + preferences` z `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_n07_creative`.

**Wyjścia:**

- `terminal VALUE | GAP | ERROR | REDACTED` → `alg2_a_retrieval_join` (RETRIEVAL BARRIER · EXACTLY SIX) przez `alg2_e_a_n13_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N13 · CREATIVE REFERENCES
project/domain precedents + preferences;
owner/hash/licence/purpose/doNotCopy;
result records version/hash/freshness/
authority/classification
```

</details>

### HR-075 · `alg2_a_n14` — N14 · NORMALIZE VALUE -> EvidenceBackedRecord

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=5500`
- Przyszłe ID komentarza: `alg2_hr_node_a_n14`

**Po ludzku:** Pakuje każdą wartość razem z modality, statusem, źródłem, wersją, zakresem, lineage i kontrprzykładami.

**Wejścia:**

- `ALL_VALUE` z `alg2_a_retrieval_batch_gate` (RETRIEVAL BATCH CLASS) przez `alg2_e_a_batch_all_value`.
- `EQUIVALENT_LOCAL_TYPED_EXTRACTION` z `alg2_a_retrieval_issue_map` (RetrievalIssue[] MAPPING) przez `alg2_e_a_issue_equivalent`.

**Wyjścia:**

- `typed records; modality and provenance intact` → `alg2_a_n15` (N15 · PROPERTY-CLASS AUTHORITY) przez `alg2_e_a_n14_n15`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N14 · NORMALIZE VALUE -> EvidenceBackedRecord
recordId/value · DECLARED|OBSERVED|INFERRED|PROPOSED
CURRENT|STALE|CONFLICTING|UNKNOWN
source/version · authority/freshness · applicable scope
hash deps · lineage · evidence/counterexamples
RetrievalIssue[] remains separate
```

</details>

### HR-076 · `alg2_a_retrieval_batch_gate` — RETRIEVAL BATCH CLASS

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17100, y=5500`
- Przyszłe ID komentarza: `alg2_hr_node_a_retrieval_batch_gate`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: ALL_VALUE | ISSUES_PRESENT. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `classify terminal batch` z `alg2_a_retrieval_join` (RETRIEVAL BARRIER · EXACTLY SIX) przez `alg2_e_a_join_batch`.

**Wyjścia:**

- `ALL_VALUE` → `alg2_a_n14` (N14 · NORMALIZE VALUE -> EvidenceBackedRecord) przez `alg2_e_a_batch_all_value`.
- `ISSUES_PRESENT` → `alg2_a_retrieval_issue_map` (RetrievalIssue[] MAPPING) przez `alg2_e_a_batch_issues`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RETRIEVAL BATCH CLASS
ALL_VALUE | ISSUES_PRESENT
```

</details>

### HR-077 · `alg2_a_n15` — N15 · PROPERTY-CLASS AUTHORITY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=5830`
- Przyszłe ID komentarza: `alg2_hr_node_a_n15`

**Po ludzku:** Dla konkretnej klasy właściwości ustala, które źródło ma formalny autorytet; nie stosuje jednego globalnego rankingu źródeł.

**Wejścia:**

- `typed records; modality and provenance intact` z `alg2_a_n14` (N14 · NORMALIZE VALUE -> EvidenceBackedRecord) przez `alg2_e_a_n14_n15`.

**Wyjścia:**

- `per-property candidate claims` → `alg2_a_authority_gate` (AUTHORITY + FRESHNESS) przez `alg2_e_a_n15_authority`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N15 · PROPERTY-CLASS AUTHORITY
resolve configured precedence + scope only;
owner · policyVersion · source/head version;
freshness window/event · evidence + counterexamples
```

</details>

### HR-078 · `alg2_a_retrieval_issue_map` — RetrievalIssue[] MAPPING

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17100, y=5830`
- Przyszłe ID komentarza: `alg2_hr_node_a_retrieval_issue_map`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: EQUIVALENT_LOCAL_TYPED_EXTRACTION | RETRYABLE | NONRETRYABLE | POLICY_OR_SECURITY. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `ISSUES_PRESENT` z `alg2_a_retrieval_batch_gate` (RETRIEVAL BATCH CLASS) przez `alg2_e_a_batch_issues`.

**Wyjścia:**

- `EQUIVALENT_LOCAL_TYPED_EXTRACTION` → `alg2_a_n14` (N14 · NORMALIZE VALUE -> EvidenceBackedRecord) przez `alg2_e_a_issue_equivalent`.
- `NONRETRYABLE` → `alg2_a_retrieval_nonretryable_issue` (NONRETRYABLE RetrievalIssue[]) przez `alg2_e_a_issue_nonretryable`.
- `POLICY_OR_SECURITY` → `alg2_a_retrieval_policy_outcome` (POLICY / SECURITY ISSUE) przez `alg2_e_a_issue_policy`.
- `RETRYABLE` → `alg2_a_gap_recovery` (CRITICAL GAP ROUTER) przez `alg2_e_a_issue_retryable`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RetrievalIssue[] MAPPING
GAP | ERROR | REDACTED
retryability · policy/security · criticality
```

</details>

### HR-079 · `alg2_a_authority_conflict` — CONFLICTING

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=6020`
- Przyszłe ID komentarza: `alg2_hr_node_a_authority_conflict`

**Po ludzku:** Wykonuje krok „CONFLICTING” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `CONFLICTING` z `alg2_a_authority_gate` (AUTHORITY + FRESHNESS) przez `alg2_e_a_authority_conflicting`.

**Wyjścia:**

- `ConflictObject; no confidence resolution` → `alg2_a_n17` (N17 · FIRST-CLASS CONFLICT OBJECT) przez `alg2_e_a_authority_conflict_d16`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CONFLICTING
materialize alternatives; confidence
never silently chooses a winner
```

</details>

### HR-080 · `alg2_a_authoritative` — AUTHORITATIVE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=6020`
- Przyszłe ID komentarza: `alg2_hr_node_a_authoritative`

**Po ludzku:** Wykonuje krok „AUTHORITATIVE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `AUTHORITATIVE` z `alg2_a_authority_gate` (AUTHORITY + FRESHNESS) przez `alg2_e_a_authority_authoritative`.

**Wyjścia:**

- `authoritative claims` → `alg2_a_d16` (D16 · NORMATIVE CONFLICT?) przez `alg2_e_a_authoritative_d16`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AUTHORITATIVE
current applicable source wins only
for configured property class/scope
```

</details>

### HR-081 · `alg2_a_authority_gate` — AUTHORITY + FRESHNESS

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15780, y=6150`
- Przyszłe ID komentarza: `alg2_hr_node_a_authority_gate`

**Po ludzku:** Oddziela formalnie wiążące fakty od obserwacji, konfliktów, nieznanego autorytetu i starych danych.

**Wejścia:**

- `per-property candidate claims` z `alg2_a_n15` (N15 · PROPERTY-CLASS AUTHORITY) przez `alg2_e_a_n15_authority`.

**Wyjścia:**

- `AUTHORITATIVE` → `alg2_a_authoritative` (AUTHORITATIVE) przez `alg2_e_a_authority_authoritative`.
- `CONFLICTING` → `alg2_a_authority_conflict` (CONFLICTING) przez `alg2_e_a_authority_conflicting`.
- `OBSERVATIONAL` → `alg2_a_observational` (OBSERVATIONAL) przez `alg2_e_a_authority_observational`.
- `STALE` → `alg2_a_authority_refresh` (STALE · BOUNDED REFRESH) przez `alg2_e_a_authority_stale`.
- `UNDEFINED` → `alg2_a_authority_undefined` (UNDEFINED AUTHORITY) przez `alg2_e_a_authority_undefined`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AUTHORITY + FRESHNESS
configured policy outcome
```

</details>

### HR-082 · `alg2_a_retrieval_policy_outcome` — POLICY / SECURITY ISSUE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17100, y=6160`
- Przyszłe ID komentarza: `alg2_hr_node_a_retrieval_policy_outcome`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `POLICY_OR_SECURITY` z `alg2_a_retrieval_issue_map` (RetrievalIssue[] MAPPING) przez `alg2_e_a_issue_policy`.

**Wyjścia:**

- `ABSTAINED` → `alg2_a_outcome_abstain_bus` (ABSTAIN OUTCOME BUS) przez `alg2_e_a_retrieval_policy_abstain`.
- `AWAITING_CONTEXT_INPUT` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_retrieval_policy_await`.
- `BLOCKED` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_retrieval_policy_block`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
POLICY / SECURITY ISSUE
decision-critical REDACTED has no release path
```

</details>

### HR-083 · `alg2_a_authority_undefined` — UNDEFINED AUTHORITY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=6300`
- Przyszłe ID komentarza: `alg2_hr_node_a_authority_undefined`

**Po ludzku:** Wykonuje krok „UNDEFINED AUTHORITY” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `UNDEFINED` z `alg2_a_authority_gate` (AUTHORITY + FRESHNESS) przez `alg2_e_a_authority_undefined`.

**Wyjścia:**

- `classify requirement` → `alg2_a_undefined_requirement_gate` (UNDEFINED AUTHORITY) przez `alg2_e_a_authority_undefined_classify`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
UNDEFINED AUTHORITY
classification required; normative cannot release
non-normative remains explicit gap/unknown
```

</details>

### HR-084 · `alg2_a_observational` — OBSERVATIONAL

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=6300`
- Przyszłe ID komentarza: `alg2_hr_node_a_observational`

**Po ludzku:** Wykonuje krok „OBSERVATIONAL” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `OBSERVATIONAL` z `alg2_a_authority_gate` (AUTHORITY + FRESHNESS) przez `alg2_e_a_authority_observational`.

**Wyjścia:**

- `observational guidance only; never normative` → `alg2_a_d16` (D16 · NORMATIVE CONFLICT?) przez `alg2_e_a_observational_d16`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
OBSERVATIONAL
may guide candidates; cannot override
an authoritative normative fact
```

</details>

### HR-085 · `alg2_a_retrieval_nonretryable_issue` — NONRETRYABLE RetrievalIssue[]

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17100, y=6490`
- Przyszłe ID komentarza: `alg2_hr_node_a_retrieval_nonretryable_issue`

**Po ludzku:** Wykonuje krok „NONRETRYABLE RetrievalIssue[]” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `NONRETRYABLE` z `alg2_a_retrieval_issue_map` (RetrievalIssue[] MAPPING) przez `alg2_e_a_issue_nonretryable`.

**Wyjścia:**

- `typed issue coverage + explicit gaps` → `alg2_a_n18` (N18 · CHECK COVERAGE) przez `alg2_e_a_nonretryable_n18`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NONRETRYABLE RetrievalIssue[]
preserve source class, coverage, unknown/conflict
carry as explicit gap
```

</details>

### HR-086 · `alg2_a_d16` — D16 · NORMATIVE CONFLICT?

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15780, y=6550`
- Przyszłe ID komentarza: `alg2_hr_node_a_d16`

**Po ludzku:** Sprawdza, czy wiążące źródła nie przeczą sobie w tym samym zakresie.

**Wejścia:**

- `authoritative claims` z `alg2_a_authoritative` (AUTHORITATIVE) przez `alg2_e_a_authoritative_d16`.
- `observational guidance only; never normative` z `alg2_a_observational` (OBSERVATIONAL) przez `alg2_e_a_observational_d16`.

**Wyjścia:**

- `CONFLICT` → `alg2_a_n17` (N17 · FIRST-CLASS CONFLICT OBJECT) przez `alg2_e_a_d16_conflict`.
- `NO_CONFLICT` → `alg2_a_n18` (N18 · CHECK COVERAGE) przez `alg2_e_a_d16_no_conflict`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D16 · NORMATIVE CONFLICT?
```

</details>

### HR-087 · `alg2_a_authority_refresh` — STALE · BOUNDED REFRESH

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=6600`
- Przyszłe ID komentarza: `alg2_hr_node_a_authority_refresh`

**Po ludzku:** Wykonuje krok „STALE · BOUNDED REFRESH” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `STALE` z `alg2_a_authority_gate` (AUTHORITY + FRESHNESS) przez `alg2_e_a_authority_stale`.
- `STALE` z `alg2_a_formalization_authority_gate` (FORMALIZATION AUTHORITY GATE) przez `alg2_e_a_formal_stale`.

**Wyjścia:**

- `refresh exhausted or deadline` → `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_authority_exhausted`.
- `refreshRound<maxContextRounds; before deadline; backoff; cacheKey current; stale invalidate` → `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_authority_refresh`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
STALE · BOUNDED REFRESH
refreshRound/maxContextRounds;
global deadline + backoff; exact cache deps;
never serve stale authority as current
```

</details>

### HR-088 · `alg2_a_undefined_requirement_gate` — UNDEFINED AUTHORITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17100, y=6780`
- Przyszłe ID komentarza: `alg2_hr_node_a_undefined_requirement_gate`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: NORMATIVE_REQUIRED | NON_NORMATIVE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `classify requirement` z `alg2_a_authority_undefined` (UNDEFINED AUTHORITY) przez `alg2_e_a_authority_undefined_classify`.
- `UNDEFINED` z `alg2_a_formalization_authority_gate` (FORMALIZATION AUTHORITY GATE) przez `alg2_e_a_formal_undefined`.

**Wyjścia:**

- `NON_NORMATIVE` → `alg2_a_n34` (N34 · SUGGESTION / UNKNOWN / ABSTENTION) przez `alg2_e_a_undefined_non_normative`.
- `NORMATIVE_REQUIRED` → `alg2_a_undefined_normative_outcome` (NORMATIVE AUTHORITY UNDEFINED) przez `alg2_e_a_undefined_normative`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
UNDEFINED AUTHORITY
NORMATIVE_REQUIRED | NON_NORMATIVE
```

</details>

### HR-089 · `alg2_a_n17` — N17 · FIRST-CLASS CONFLICT OBJECT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=6840`
- Przyszłe ID komentarza: `alg2_hr_node_a_n17`

**Po ludzku:** Materializuje konflikt jako obiekt z wartościami, źródłami, zakresem i downstream limitations zamiast wybierać po cichu.

**Wejścia:**

- `CONFLICT` z `alg2_a_d16` (D16 · NORMATIVE CONFLICT?) przez `alg2_e_a_d16_conflict`.
- `ConflictObject; no confidence resolution` z `alg2_a_authority_conflict` (CONFLICTING) przez `alg2_e_a_authority_conflict_d16`.

**Wyjścia:**

- `conflict object -> suggestion/unknown; no formal fact` → `alg2_a_n34` (N34 · SUGGESTION / UNKNOWN / ABSTENTION) przez `alg2_e_a_n17_n18`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N17 · FIRST-CLASS CONFLICT OBJECT
subjects/values/sources/authority/freshness;
scope + downstream limits; retain alternatives
```

</details>

### HR-090 · `alg2_a_n18` — N18 · CHECK COVERAGE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=6900`
- Przyszłe ID komentarza: `alg2_hr_node_a_n18`

**Po ludzku:** Liczy, czy wymagany kontekst jest kompletny, częściowy, brakujący, zabroniony, stary lub skonfliktowany.

**Wejścia:**

- `NO_CONFLICT` z `alg2_a_d16` (D16 · NORMATIVE CONFLICT?) przez `alg2_e_a_d16_no_conflict`.
- `typed issue coverage + explicit gaps` z `alg2_a_retrieval_nonretryable_issue` (NONRETRYABLE RetrievalIssue[]) przez `alg2_e_a_nonretryable_n18`.

**Wyjścia:**

- `CoverageReport` → `alg2_a_d19` (D19 · COVERAGE) przez `alg2_e_a_n18_d19`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N18 · CHECK COVERAGE
SATISFIED | PARTIAL | MISSING |
NOT_PERMITTED | STALE | CONFLICTED;
redaction cannot masquerade as coverage
```

</details>

### HR-091 · `alg2_a_undefined_normative_outcome` — NORMATIVE AUTHORITY UNDEFINED

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17100, y=7080`
- Przyszłe ID komentarza: `alg2_hr_node_a_undefined_normative_outcome`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `NORMATIVE_REQUIRED` z `alg2_a_undefined_requirement_gate` (UNDEFINED AUTHORITY) przez `alg2_e_a_undefined_normative`.

**Wyjścia:**

- `ABSTAINED` → `alg2_a_outcome_abstain_bus` (ABSTAIN OUTCOME BUS) przez `alg2_e_a_undefined_normative_abstain`.
- `AWAITING_CONTEXT_INPUT` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_undefined_normative_await`.
- `BLOCKED` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_undefined_normative_block`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NORMATIVE AUTHORITY UNDEFINED
no guess; no READY
await | abstain | block
```

</details>

### HR-092 · `alg2_a_d19` — D19 · COVERAGE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=7200`
- Przyszłe ID komentarza: `alg2_hr_node_a_d19`

**Po ludzku:** Kieruje pełne pokrycie dalej, a luki do jawnego recovery albo checkpointu.

**Wejścia:**

- `CoverageReport` z `alg2_a_n18` (N18 · CHECK COVERAGE) przez `alg2_e_a_n18_d19`.

**Wyjścia:**

- `COVERED` → `alg2_a_n21` (N21 · FORMAL DS INDEX) przez `alg2_e_a_d19_covered`.
- `CRITICAL_GAP` → `alg2_a_n20` (N20 · GAP RECOVERY OPTIONS) przez `alg2_e_a_d19_gap`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D19 · COVERAGE
```

</details>

### HR-093 · `alg2_a_gap_narrow` — NARROW_SCOPE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=7420`
- Przyszłe ID komentarza: `alg2_hr_node_a_gap_narrow`

**Po ludzku:** Wykonuje krok „NARROW_SCOPE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `NARROW_SCOPE` z `alg2_a_gap_recovery` (CRITICAL GAP ROUTER) przez `alg2_e_a_gap_narrow`.

**Wyjścia:**

- `scope expansion approved + reauthorized` → `alg2_a_context_retry` (RETRIEVAL ROUND CONTROL) przez `alg2_e_a_gap_narrow_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NARROW_SCOPE
compute smaller dependency-closed scope;
request/verify updated authority
```

</details>

### HR-094 · `alg2_a_exhaustion_gate` — BOUNDED CONTEXT EXHAUSTION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17280, y=7420`
- Przyszłe ID komentarza: `alg2_hr_node_a_exhaustion_gate`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `context rounds exhausted or deadline` z `alg2_a_context_retry` (RETRIEVAL ROUND CONTROL) przez `alg2_e_a_context_exhausted`.
- `dependency churn exhausted` z `alg2_a_n44` (N44A · INVALIDATE ACQUISITION CLOSURE) przez `alg2_e_a_n44_exhausted`.
- `EXHAUSTED` z `alg2_a_gap_recovery` (CRITICAL GAP ROUTER) przez `alg2_e_a_gap_exhausted`.
- `packing recovery exhausted` z `alg2_a_pack_retry` (PACK ROUND CONTROL) przez `alg2_e_a_pack_exhausted`.
- `packing restart exhausted` z `alg2_a_n44_pack` (N44P · INVALIDATE PACKING SLICE) przez `alg2_e_a_n44_pack_exhausted`.
- `permission policy classifies result` z `alg2_a_scope_forbidden` (ScopeResolution.FORBIDDEN) przez `alg2_e_a_scope_forbidden_exhaust`.
- `policy classifies await/abstain/block` z `alg2_a_unversionable` (UNVERSIONABLE) przez `alg2_e_a_unversionable_exhaust`.
- `refresh exhausted or deadline` z `alg2_a_authority_refresh` (STALE · BOUNDED REFRESH) przez `alg2_e_a_authority_exhausted`.

**Wyjścia:**

- `ABSTAINED` → `alg2_a_outcome_abstain_bus` (ABSTAIN OUTCOME BUS) przez `alg2_e_a_exhaust_abstain`.
- `AWAITING_CONTEXT_INPUT` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_exhaust_await`.
- `BLOCKED` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_exhaust_block`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
BOUNDED CONTEXT EXHAUSTION
policy chooses resumable/terminal result
```

</details>

### HR-095 · `alg2_a_gap_recovery` — CRITICAL GAP ROUTER

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15120, y=7500`
- Przyszłe ID komentarza: `alg2_hr_node_a_gap_recovery`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: NARROW_SCOPE | ALTERNATE_AUTHORIZED_SOURCE | TYPED_USER_INPUT | RETRIEVE_AGAIN | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `RETRYABLE` z `alg2_a_retrieval_issue_map` (RetrievalIssue[] MAPPING) przez `alg2_e_a_issue_retryable`.
- `typed safe recovery set` z `alg2_a_n20` (N20 · GAP RECOVERY OPTIONS) przez `alg2_e_a_n20_recovery`.

**Wyjścia:**

- `ALTERNATE_AUTHORIZED_SOURCE` → `alg2_a_gap_alternate` (ALTERNATE_AUTHORIZED_SOURCE) przez `alg2_e_a_gap_alternate`.
- `EXHAUSTED` → `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_gap_exhausted`.
- `NARROW_SCOPE` → `alg2_a_gap_narrow` (NARROW_SCOPE) przez `alg2_e_a_gap_narrow`.
- `RETRIEVE_AGAIN` → `alg2_a_context_retry` (RETRIEVAL ROUND CONTROL) przez `alg2_e_a_gap_again`.
- `TYPED_USER_INPUT` → `alg2_a_result_awaiting` (ContextResult.AWAITING_CONTEXT_INPUT) przez `alg2_e_a_gap_user`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CRITICAL GAP ROUTER
emit one typed recovery
```

</details>

### HR-096 · `alg2_a_n20` — N20 · GAP RECOVERY OPTIONS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=7500`
- Przyszłe ID komentarza: `alg2_hr_node_a_n20`

**Po ludzku:** Buduje bezpieczne opcje uzupełnienia luki: węższy scope, inne autoryzowane źródło, typed user input lub ograniczona kolejna runda.

**Wejścia:**

- `CRITICAL_GAP` z `alg2_a_d19` (D19 · COVERAGE) przez `alg2_e_a_d19_gap`.

**Wyjścia:**

- `typed safe recovery set` → `alg2_a_gap_recovery` (CRITICAL GAP ROUTER) przez `alg2_e_a_n20_recovery`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N20 · GAP RECOVERY OPTIONS
narrow scope · alternate authorized source ·
typed user input · another bounded round;
reauthorize before every newly expanded read
```

</details>

### HR-097 · `alg2_a_gap_alternate` — ALTERNATE_AUTHORIZED_SOURCE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=7700`
- Przyszłe ID komentarza: `alg2_hr_node_a_gap_alternate`

**Po ludzku:** Wykonuje krok „ALTERNATE_AUTHORIZED_SOURCE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ALTERNATE_AUTHORIZED_SOURCE` z `alg2_a_gap_recovery` (CRITICAL GAP ROUTER) przez `alg2_e_a_gap_alternate`.

**Wyjścia:**

- `source route approved + reauthorized` → `alg2_a_context_retry` (RETRIEVAL ROUND CONTROL) przez `alg2_e_a_gap_alt_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ALTERNATE_AUTHORIZED_SOURCE
verify equivalent property coverage;
reauthorize route before read
```

</details>

### HR-098 · `alg2_a_n21` — N21 · FORMAL DS INDEX

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=7800`
- Przyszłe ID komentarza: `alg2_hr_node_a_n21`

**Po ludzku:** Indeksuje wyłącznie aktualne formalne elementy design systemu. Hipotezy latentne nie są tu faktami.

**Wejścia:**

- `COVERED` z `alg2_a_d19` (D19 · COVERAGE) przez `alg2_e_a_d19_covered`.

**Wyjścia:**

- `FormalDSIndex + inference policy` → `alg2_a_d22` (D22 · LATENT INFERENCE POLICY) przez `alg2_e_a_n21_d22`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N21 · FORMAL DS INDEX
current declared tokens/components/instances/
variants/mappings/patterns only;
conflict/stale never becomes fact
```

</details>

### HR-099 · `alg2_a_context_retry` — RETRIEVAL ROUND CONTROL

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=7850`
- Przyszłe ID komentarza: `alg2_hr_node_a_context_retry`

**Po ludzku:** Wykonuje krok „RETRIEVAL ROUND CONTROL” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `RETRIEVE_AGAIN` z `alg2_a_gap_recovery` (CRITICAL GAP ROUTER) przez `alg2_e_a_gap_again`.
- `scope expansion approved + reauthorized` z `alg2_a_gap_narrow` (NARROW_SCOPE) przez `alg2_e_a_gap_narrow_retry`.
- `source route approved + reauthorized` z `alg2_a_gap_alternate` (ALTERNATE_AUTHORIZED_SOURCE) przez `alg2_e_a_gap_alt_retry`.

**Wyjścia:**

- `context rounds exhausted or deadline` → `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_context_exhausted`.
- `contextRound<maxContextRounds; before deadline; backoff; cacheKey current; stale invalidate` → `alg2_a_n07` (N07 · COVERAGE + RETRIEVAL DISPATCH) przez `alg2_e_a_context_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RETRIEVAL ROUND CONTROL
contextRound/maxContextRounds · deadline;
source backoff · complete cache key;
stale invalidation + explicit exhaustion
```

</details>

### HR-100 · `alg2_a_latent_irrelevant` — IRRELEVANT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=8050`
- Przyszłe ID komentarza: `alg2_hr_node_a_latent_irrelevant`

**Po ludzku:** Wykonuje krok „IRRELEVANT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `IRRELEVANT` z `alg2_a_d22` (D22 · LATENT INFERENCE POLICY) przez `alg2_e_a_d22_irrelevant`.

**Wyjścia:**

- `skip reason + empty latent slice` → `alg2_a_n36` (N36 · EXACT DEPENDENCY INVALIDATION) przez `alg2_e_a_latent_irrelevant_n36`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
IRRELEVANT
record skip reason; empty latent slice;
continue without inference
```

</details>

### HR-101 · `alg2_a_d22` — D22 · LATENT INFERENCE POLICY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=8100`
- Przyszłe ID komentarza: `alg2_hr_node_a_d22`

**Po ludzku:** Decyduje, czy latent inference jest potrzebne i dozwolone dla tego zadania.

**Wejścia:**

- `FormalDSIndex + inference policy` z `alg2_a_n21` (N21 · FORMAL DS INDEX) przez `alg2_e_a_n21_d22`.

**Wyjścia:**

- `ENABLED` → `alg2_a_n23` (N23 · COLLECT OCCURRENCES) przez `alg2_e_a_d22_enabled`.
- `FORBIDDEN` → `alg2_a_latent_forbidden` (FORBIDDEN) przez `alg2_e_a_d22_forbidden`.
- `IRRELEVANT` → `alg2_a_latent_irrelevant` (IRRELEVANT) przez `alg2_e_a_d22_irrelevant`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D22 · LATENT INFERENCE POLICY
```

</details>

### HR-102 · `alg2_a_latent_forbidden` — FORBIDDEN

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=8330`
- Przyszłe ID komentarza: `alg2_hr_node_a_latent_forbidden`

**Po ludzku:** Wykonuje krok „FORBIDDEN” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `FORBIDDEN` z `alg2_a_d22` (D22 · LATENT INFERENCE POLICY) przez `alg2_e_a_d22_forbidden`.

**Wyjścia:**

- `policy reason + no cross-scope reads` → `alg2_a_n36` (N36 · EXACT DEPENDENCY INVALIDATION) przez `alg2_e_a_latent_forbidden_n36`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FORBIDDEN
policy/grant blocks cross-scope mining;
record reason; no hidden retrieval
```

</details>

### HR-103 · `alg2_a_n24` — N24 · NORMALIZE FEATURES

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=8400`
- Przyszłe ID komentarza: `alg2_hr_node_a_n24`

**Po ludzku:** Normalizuje occurrence bez zlewania odmiennych zachowań, dostępności, platform lub stanów.

**Wejścia:**

- `DSFeatureOccurrence[]` z `alg2_a_n23` (N23 · COLLECT OCCURRENCES) przez `alg2_e_a_n23_n24`.

**Wyjścia:**

- `normalized token-like features` → `alg2_a_n25` (N25 · TOKEN CLUSTERS) przez `alg2_e_a_n24_n25`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N24 · NORMALIZE FEATURES
property role/mode/platform/state partitions;
raw values preserved; noise filtered;
never merge distinct behaviour/a11y
```

</details>

### HR-104 · `alg2_a_n23` — N23 · COLLECT OCCURRENCES

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=8400`
- Przyszłe ID komentarza: `alg2_hr_node_a_n23`

**Po ludzku:** Zbiera rzeczywiste occurrence wraz ze stanem, platformą, pochodzeniem i lineage.

**Wejścia:**

- `ENABLED` z `alg2_a_d22` (D22 · LATENT INFERENCE POLICY) przez `alg2_e_a_d22_enabled`.

**Wyjścia:**

- `DSFeatureOccurrence[]` → `alg2_a_n24` (N24 · NORMALIZE FEATURES) przez `alg2_e_a_n23_n24`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N23 · COLLECT OCCURRENCES
authored + computed; token/component/state/
usage/flow/behaviour/a11y; origin + lineage
```

</details>

### HR-105 · `alg2_a_n25` — N25 · TOKEN CLUSTERS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=8700`
- Przyszłe ID komentarza: `alg2_hr_node_a_n25`

**Po ludzku:** Szuka kandydatów na tokeny na podstawie wartości i sposobu użycia; częstotliwość sama nie nadaje normatywności.

**Wejścia:**

- `normalized token-like features` z `alg2_a_n24` (N24 · NORMALIZE FEATURES) przez `alg2_e_a_n24_n25`.

**Wyjścia:**

- `token clusters + exception hypotheses` → `alg2_a_n26` (N26 · COMPONENT/SLOT/STATE CLUSTERS) przez `alg2_e_a_n25_n26`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N25 · TOKEN CLUSTERS
literal + near-value + usage context;
scale/alias/rare-exception hypotheses;
frequency alone never normative
```

</details>

### HR-106 · `alg2_a_n26` — N26 · COMPONENT/SLOT/STATE CLUSTERS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=8700`
- Przyszłe ID komentarza: `alg2_hr_node_a_n26`

**Po ludzku:** Szuka kandydatów na komponenty, sloty i stany z topologii, ról i zachowania, nie tylko z podobnego wyglądu.

**Wejścia:**

- `token clusters + exception hypotheses` z `alg2_a_n25` (N25 · TOKEN CLUSTERS) przez `alg2_e_a_n25_n26`.

**Wyjścia:**

- `token/component/slot/state clusters` → `alg2_a_n27` (N27 · INDEPENDENT EVIDENCE GROUPS) przez `alg2_e_a_n26_n27`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N26 · COMPONENT/SLOT/STATE CLUSTERS
topology + roles + constraints + API + states;
visual similarity is discovery only
```

</details>

### HR-107 · `alg2_a_n27` — N27 · INDEPENDENT EVIDENCE GROUPS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=8700`
- Przyszłe ID komentarza: `alg2_hr_node_a_n27`

**Po ludzku:** Grupuje dowody według niezależnego lineage, aby wiele kopii tego samego źródła nie udawało wielu potwierdzeń.

**Wejścia:**

- `token/component/slot/state clusters` z `alg2_a_n26` (N26 · COMPONENT/SLOT/STATE CLUSTERS) przez `alg2_e_a_n26_n27`.

**Wyjścia:**

- `evidence vectors + counterexamples` → `alg2_a_n28` (N28 · REMOVE CIRCULAR LINEAGE) przez `alg2_e_a_n27_n28`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N27 · INDEPENDENT EVIDENCE GROUPS
positive + negative + unavailable per axis;
copied/common lineage = one evidence family
```

</details>

### HR-108 · `alg2_a_n28` — N28 · REMOVE CIRCULAR LINEAGE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=9000`
- Przyszłe ID komentarza: `alg2_hr_node_a_n28`

**Po ludzku:** Usuwa circular evidence: wynik wygenerowany wcześniej przez agenta nie może sam podnosić pewności swojej tożsamości.

**Wejścia:**

- `evidence vectors + counterexamples` z `alg2_a_n27` (N27 · INDEPENDENT EVIDENCE GROUPS) przez `alg2_e_a_n27_n28`.

**Wyjścia:**

- `independent lineage groups` → `alg2_a_n29` (N29 · RELATION CLASSIFICATION) przez `alg2_e_a_n28_n29`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N28 · REMOVE CIRCULAR LINEAGE
agent descendants never raise identity confidence;
accepted design ≠ governance approval
```

</details>

### HR-109 · `alg2_a_n29` — N29 · RELATION CLASSIFICATION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=9300`
- Przyszłe ID komentarza: `alg2_hr_node_a_n29`

**Po ludzku:** Klasyfikuje relację jako exact, variant, accidental albo unknown; podobieństwo jest wskazówką, nie dowodem identity.

**Wejścia:**

- `independent lineage groups` z `alg2_a_n28` (N28 · REMOVE CIRCULAR LINEAGE) przez `alg2_e_a_n28_n29`.

**Wyjścia:**

- `EXACT | VARIANT | ACCIDENTAL | UNKNOWN` → `alg2_a_n30` (N30 · COVERAGE / RISK / COUNTEREXAMPLES) przez `alg2_e_a_n29_n30`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N29 · RELATION CLASSIFICATION
EXACT | VARIANT | ACCIDENTAL | UNKNOWN
formal-first; explicit different IDs/exception/
OOD or missing coverage remain distinct
```

</details>

### HR-110 · `alg2_a_n30` — N30 · COVERAGE / RISK / COUNTEREXAMPLES

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=9300`
- Przyszłe ID komentarza: `alg2_hr_node_a_n30`

**Po ludzku:** Liczy blast radius błędnego połączenia/rozdzielenia i zachowuje niepokryte wymiary jako UNKNOWN.

**Wejścia:**

- `EXACT | VARIANT | ACCIDENTAL | UNKNOWN` z `alg2_a_n29` (N29 · RELATION CLASSIFICATION) przez `alg2_e_a_n29_n30`.

**Wyjścia:**

- `classified relation + authority proof` → `alg2_a_formalization_authority_gate` (FORMALIZATION AUTHORITY GATE) przez `alg2_e_a_n30_formal_authority`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N30 · COVERAGE / RISK / COUNTEREXAMPLES
false-merge blast radius; false-split cost;
flows/platforms/states; behaviour/a11y/maps;
missing dimensions stay UNKNOWN
```

</details>

### HR-111 · `alg2_a_d31` — D31 · DECLARED IDENTITY?

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=9300`
- Przyszłe ID komentarza: `alg2_hr_node_a_d31`

**Po ludzku:** Sprawdza, czy identity pochodzi z aktualnej formalnej deklaracji.

**Wejścia:**

- `AUTHORITATIVE_CURRENT_APPLICABLE` z `alg2_a_formalization_authority_gate` (FORMALIZATION AUTHORITY GATE) przez `alg2_e_a_formal_authorized`.

**Wyjścia:**

- `DECLARED` → `alg2_a_n32` (N32 · FORMAL FACT) przez `alg2_e_a_d31_declared`.
- `NOT_DECLARED` → `alg2_a_d33` (D33 · INFERENCE SAFETY) przez `alg2_e_a_d31_not_declared`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D31 · DECLARED IDENTITY?
```

</details>

### HR-112 · `alg2_a_formalization_authority_gate` — FORMALIZATION AUTHORITY GATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17100, y=9300`
- Przyszłe ID komentarza: `alg2_hr_node_a_formalization_authority_gate`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AUTHORITATIVE_CURRENT_APPLICABLE | OBSERVATIONAL | CONFLICTING | STALE | UNDEFINED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `classified relation + authority proof` z `alg2_a_n30` (N30 · COVERAGE / RISK / COUNTEREXAMPLES) przez `alg2_e_a_n30_formal_authority`.

**Wyjścia:**

- `AUTHORITATIVE_CURRENT_APPLICABLE` → `alg2_a_d31` (D31 · DECLARED IDENTITY?) przez `alg2_e_a_formal_authorized`.
- `CONFLICTING` → `alg2_a_n34` (N34 · SUGGESTION / UNKNOWN / ABSTENTION) przez `alg2_e_a_formal_conflicting`.
- `OBSERVATIONAL` → `alg2_a_d33` (D33 · INFERENCE SAFETY) przez `alg2_e_a_formal_observational`.
- `STALE` → `alg2_a_authority_refresh` (STALE · BOUNDED REFRESH) przez `alg2_e_a_formal_stale`.
- `UNDEFINED` → `alg2_a_undefined_requirement_gate` (UNDEFINED AUTHORITY) przez `alg2_e_a_formal_undefined`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FORMALIZATION AUTHORITY GATE
source owner + policy version + applicable scope
CURRENT and AUTHORITATIVE required
```

</details>

### HR-113 · `alg2_a_d33` — D33 · INFERENCE SAFETY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15780, y=9700`
- Przyszłe ID komentarza: `alg2_hr_node_a_d33`

**Po ludzku:** Sprawdza, czy latent inference jest wystarczająco bezpieczne do użycia jako branch-local candidate.

**Wejścia:**

- `NOT_DECLARED` z `alg2_a_d31` (D31 · DECLARED IDENTITY?) przez `alg2_e_a_d31_not_declared`.
- `OBSERVATIONAL` z `alg2_a_formalization_authority_gate` (FORMALIZATION AUTHORITY GATE) przez `alg2_e_a_formal_observational`.

**Wyjścia:**

- `SAFE_CANDIDATE` → `alg2_a_n35` (N35 · LATENT CANDIDATE) przez `alg2_e_a_d33_safe`.
- `UNSAFE_OR_UNCALIBRATED` → `alg2_a_n34` (N34 · SUGGESTION / UNKNOWN / ABSTENTION) przez `alg2_e_a_d33_unsafe`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D33 · INFERENCE SAFETY
```

</details>

### HR-114 · `alg2_a_n32` — N32 · FORMAL FACT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=9700`
- Przyszłe ID komentarza: `alg2_hr_node_a_n32`

**Po ludzku:** Tworzy formalny EvidenceBackedRecord tylko dla zadeklarowanej, aktualnej tożsamości w poprawnym zakresie.

**Wejścia:**

- `DECLARED` z `alg2_a_d31` (D31 · DECLARED IDENTITY?) przez `alg2_e_a_d31_declared`.

**Wyjścia:**

- `formal fact EvidenceBackedRecord` → `alg2_a_n36` (N36 · EXACT DEPENDENCY INVALIDATION) przez `alg2_e_a_n32_n36`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N32 · FORMAL FACT
EvidenceBackedRecord modality=DECLARED;
current source + authority + scope + version;
only D31.DECLARED may enter
```

</details>

### HR-115 · `alg2_a_n34` — N34 · SUGGESTION / UNKNOWN / ABSTENTION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=10000`
- Przyszłe ID komentarza: `alg2_hr_node_a_n34`

**Po ludzku:** Zamienia niewystarczający sygnał na sugestię, UNKNOWN lub abstention; nigdy na formalny fakt.

**Wejścia:**

- `conflict object -> suggestion/unknown; no formal fact` z `alg2_a_n17` (N17 · FIRST-CLASS CONFLICT OBJECT) przez `alg2_e_a_n17_n18`.
- `CONFLICTING` z `alg2_a_formalization_authority_gate` (FORMALIZATION AUTHORITY GATE) przez `alg2_e_a_formal_conflicting`.
- `NON_NORMATIVE` z `alg2_a_undefined_requirement_gate` (UNDEFINED AUTHORITY) przez `alg2_e_a_undefined_non_normative`.
- `UNSAFE_OR_UNCALIBRATED` z `alg2_a_d33` (D33 · INFERENCE SAFETY) przez `alg2_e_a_d33_unsafe`.

**Wyjścia:**

- `suggestion/unknown/abstention only` → `alg2_a_n36` (N36 · EXACT DEPENDENCY INVALIDATION) przez `alg2_e_a_n34_n36`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N34 · SUGGESTION / UNKNOWN / ABSTENTION
UNSAFE_OR_UNCALIBRATED only;
INVENTORY/SUGGEST/ABSTAIN;
never latent candidate or formal fact
```

</details>

### HR-116 · `alg2_a_n35` — N35 · LATENT CANDIDATE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=10000`
- Przyszłe ID komentarza: `alg2_hr_node_a_n35`

**Po ludzku:** Tworzy latent candidate do lokalnego użycia w gałęzi. Nie promuje go do oficjalnego design systemu.

**Wejścia:**

- `SAFE_CANDIDATE` z `alg2_a_d33` (D33 · INFERENCE SAFETY) przez `alg2_e_a_d33_safe`.

**Wyjścia:**

- `latent candidate; no promotion` → `alg2_a_n36` (N36 · EXACT DEPENDENCY INVALIDATION) przez `alg2_e_a_n35_n36`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N35 · LATENT CANDIDATE
EvidenceBackedRecord modality=OBSERVED/INFERRED;
relation/evidence/risk/permitted action;
branch-local use only; NEVER PROMOTE
```

</details>

### HR-117 · `alg2_a_n36` — N36 · EXACT DEPENDENCY INVALIDATION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=10300`
- Przyszłe ID komentarza: `alg2_hr_node_a_n36`

**Po ludzku:** Wiąże latent candidate z kompletnym zestawem zależności; zmiana dowolnej z nich oznacza STALE i rebuild.

**Wejścia:**

- `formal fact EvidenceBackedRecord` z `alg2_a_n32` (N32 · FORMAL FACT) przez `alg2_e_a_n32_n36`.
- `latent candidate; no promotion` z `alg2_a_n35` (N35 · LATENT CANDIDATE) przez `alg2_e_a_n35_n36`.
- `policy reason + no cross-scope reads` z `alg2_a_latent_forbidden` (FORBIDDEN) przez `alg2_e_a_latent_forbidden_n36`.
- `skip reason + empty latent slice` z `alg2_a_latent_irrelevant` (IRRELEVANT) przez `alg2_e_a_latent_irrelevant_n36`.
- `suggestion/unknown/abstention only` z `alg2_a_n34` (N34 · SUGGESTION / UNKNOWN / ABSTENTION) przez `alg2_e_a_n34_n36`.

**Wyjścia:**

- `current facts/candidates + exact deps` → `alg2_a_creative_classify` (REFERENCE ROLE CLASSIFIER) przez `alg2_e_a_n36_creative`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N36 · EXACT DEPENDENCY INVALIDATION
candidate key = snapshot + scope + extractor +
cluster/classifier + authority + lineage policy;
changed dependency → STALE/rebuild
```

</details>

### HR-118 · `alg2_a_creative_classify` — REFERENCE ROLE CLASSIFIER

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=10600`
- Przyszłe ID komentarza: `alg2_hr_node_a_creative_classify`

**Po ludzku:** Wykonuje krok „REFERENCE ROLE CLASSIFIER” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `current facts/candidates + exact deps` z `alg2_a_n36` (N36 · EXACT DEPENDENCY INVALIDATION) przez `alg2_e_a_n36_creative`.

**Wyjścia:**

- `ReferenceRole per reference` → `alg2_a_creative_scope` (REFERENCE SCOPE + CHAIN OF CUSTODY) przez `alg2_e_a_creative_classify_scope`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REFERENCE ROLE CLASSIFIER
LOCAL_ELEMENT | LAYOUT_STRUCTURE |
VISUAL_LANGUAGE | DOMAIN_PRECEDENT |
NEAR_FEASIBLE | FAR_EXPLORATORY |
FIRST_PARTY_SYSTEM | EXPLICIT_STYLE_REQUEST
```

</details>

### HR-119 · `alg2_a_creative_scope` — REFERENCE SCOPE + CHAIN OF CUSTODY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=10600`
- Przyszłe ID komentarza: `alg2_hr_node_a_creative_scope`

**Po ludzku:** Wykonuje krok „REFERENCE SCOPE + CHAIN OF CUSTODY” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ReferenceRole per reference` z `alg2_a_creative_classify` (REFERENCE ROLE CLASSIFIER) przez `alg2_e_a_creative_classify_scope`.

**Wyjścia:**

- `scoped provenance + constraints` → `alg2_a_taste_modalities` (SEPARATE PREFERENCE MODALITIES) przez `alg2_e_a_creative_scope_taste`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REFERENCE SCOPE + CHAIN OF CUSTODY
region/attribute scope + negative scope;
source/owner/hash/licence/allowed purpose;
doNotCopy + provenance + transform log
```

</details>

### HR-120 · `alg2_a_taste_modalities` — SEPARATE PREFERENCE MODALITIES

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=10600`
- Przyszłe ID komentarza: `alg2_hr_node_a_taste_modalities`

**Po ludzku:** Wykonuje krok „SEPARATE PREFERENCE MODALITIES” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `scoped provenance + constraints` z `alg2_a_creative_scope` (REFERENCE SCOPE + CHAIN OF CUSTODY) przez `alg2_e_a_creative_scope_taste`.

**Wyjścia:**

- `separate modalities` → `alg2_a_pre_reference_direction` (PRE-REFERENCE PORTFOLIO DIRECTION) przez `alg2_e_a_taste_pre`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SEPARATE PREFERENCE MODALITIES
population prior ≠ project preference ≠
explicit personal preference ≠
ephemeral task preference
```

</details>

### HR-121 · `alg2_a_pre_reference_direction` — PRE-REFERENCE PORTFOLIO DIRECTION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=11000`
- Przyszłe ID komentarza: `alg2_hr_node_a_pre_reference_direction`

**Po ludzku:** Najpierw zapisuje własny kierunek projektu, aby późniejsze referencje nie zamieniły generacji w kopiowanie pierwszego przykładu.

**Wejścia:**

- `separate modalities` z `alg2_a_taste_modalities` (SEPARATE PREFERENCE MODALITIES) przez `alg2_e_a_taste_pre`.

**Wyjścia:**

- `far/distinctive exposure set` → `alg2_a_far_refs` (FAR_EXPLORATORY) przez `alg2_e_a_pre_far`.
- `near/useful exposure set` → `alg2_a_near_refs` (NEAR_FEASIBLE) przez `alg2_e_a_pre_near`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PRE-REFERENCE PORTFOLIO DIRECTION
independently named + evidence/constraints/
differentiation axes before strong risky
reference exposure
```

</details>

### HR-122 · `alg2_a_near_refs` — NEAR_FEASIBLE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=11000`
- Przyszłe ID komentarza: `alg2_hr_node_a_near_refs`

**Po ludzku:** Wykonuje krok „NEAR_FEASIBLE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `near/useful exposure set` z `alg2_a_pre_reference_direction` (PRE-REFERENCE PORTFOLIO DIRECTION) przez `alg2_e_a_pre_near`.

**Wyjścia:**

- `near scoped evidence` → `alg2_a_reference_extract` (EXTRACT SCOPED ATTRIBUTES/CONSTRAINTS) przez `alg2_e_a_near_extract`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NEAR_FEASIBLE
usefulness/feasibility lane;
scoped attributes, not template
```

</details>

### HR-123 · `alg2_a_far_refs` — FAR_EXPLORATORY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=11000`
- Przyszłe ID komentarza: `alg2_hr_node_a_far_refs`

**Po ludzku:** Wykonuje krok „FAR_EXPLORATORY” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `far/distinctive exposure set` z `alg2_a_pre_reference_direction` (PRE-REFERENCE PORTFOLIO DIRECTION) przez `alg2_e_a_pre_far`.

**Wyjścia:**

- `far scoped evidence` → `alg2_a_reference_extract` (EXTRACT SCOPED ATTRIBUTES/CONSTRAINTS) przez `alg2_e_a_far_extract`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FAR_EXPLORATORY
distinctiveness lane;
separate retrieval objective
```

</details>

### HR-124 · `alg2_a_reference_extract` — EXTRACT SCOPED ATTRIBUTES/CONSTRAINTS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=11300`
- Przyszłe ID komentarza: `alg2_hr_node_a_reference_extract`

**Po ludzku:** Wyciąga tylko dozwolone cechy i ograniczenia z referencji, a nie cały gotowy layout.

**Wejścia:**

- `far scoped evidence` z `alg2_a_far_refs` (FAR_EXPLORATORY) przez `alg2_e_a_far_extract`.
- `near scoped evidence` z `alg2_a_near_refs` (NEAR_FEASIBLE) przez `alg2_e_a_near_extract`.

**Wyjścia:**

- `attributes + doNotCopy + exposure lineage` → `alg2_a_similarity_gate` (SIMILARITY = ESCALATION SIGNAL) przez `alg2_e_a_extract_similarity`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EXTRACT SCOPED ATTRIBUTES/CONSTRAINTS
hierarchy/density/type/color/surface/etc.;
inspiration guides direction unless explicit
named-style request; never whole-design template
```

</details>

### HR-125 · `alg2_a_similarity_gate` — SIMILARITY = ESCALATION SIGNAL

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15780, y=11300`
- Przyszłe ID komentarza: `alg2_hr_node_a_similarity_gate`

**Po ludzku:** Traktuje podobieństwo jako sygnał do eskalacji lub review, nie jako automatyczny wyrok jakości, oryginalności albo legalności.

**Wejścia:**

- `attributes + doNotCopy + exposure lineage` z `alg2_a_reference_extract` (EXTRACT SCOPED ATTRIBUTES/CONSTRAINTS) przez `alg2_e_a_extract_similarity`.

**Wyjścia:**

- `ABSTAIN` → `alg2_a_outcome_abstain_bus` (ABSTAIN OUTCOME BUS) przez `alg2_e_a_similarity_abstain`.
- `LOW_RISK` → `alg2_a_transform_log` (REFERENCE EXPOSURE LINEAGE) przez `alg2_e_a_similarity_low`.
- `NARROW_SCOPE` → `alg2_a_ref_narrow` (NARROW_SCOPE) przez `alg2_e_a_similarity_narrow`.
- `REMOVE_REFERENCE` → `alg2_a_ref_remove` (REMOVE_REFERENCE) przez `alg2_e_a_similarity_remove`.
- `REQUEST_REVIEW` → `alg2_a_ref_review` (REQUEST_REVIEW) przez `alg2_e_a_similarity_review`.
- `TRANSFORM` → `alg2_a_ref_transform` (TRANSFORM) przez `alg2_e_a_similarity_transform`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SIMILARITY = ESCALATION SIGNAL
not legal clearance, originality oracle,
or quality score
```

</details>

### HR-126 · `alg2_a_ref_narrow` — NARROW_SCOPE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=11650`
- Przyszłe ID komentarza: `alg2_hr_node_a_ref_narrow`

**Po ludzku:** Wykonuje krok „NARROW_SCOPE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `NARROW_SCOPE` z `alg2_a_similarity_gate` (SIMILARITY = ESCALATION SIGNAL) przez `alg2_e_a_similarity_narrow`.

**Wyjścia:**

- `narrowed exposure recorded` → `alg2_a_transform_log` (REFERENCE EXPOSURE LINEAGE) przez `alg2_e_a_ref_narrow_log`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NARROW_SCOPE
reduce role/region/attribute exposure
```

</details>

### HR-127 · `alg2_a_ref_transform` — TRANSFORM

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=11650`
- Przyszłe ID komentarza: `alg2_hr_node_a_ref_transform`

**Po ludzku:** Wykonuje krok „TRANSFORM” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `TRANSFORM` z `alg2_a_similarity_gate` (SIMILARITY = ESCALATION SIGNAL) przez `alg2_e_a_similarity_transform`.

**Wyjścia:**

- `allowed transform recorded` → `alg2_a_transform_log` (REFERENCE EXPOSURE LINEAGE) przez `alg2_e_a_ref_transform_log`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
TRANSFORM
apply allowed transformation;
append transform/provenance log
```

</details>

### HR-128 · `alg2_a_ref_remove` — REMOVE_REFERENCE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=11650`
- Przyszłe ID komentarza: `alg2_hr_node_a_ref_remove`

**Po ludzku:** Wykonuje krok „REMOVE_REFERENCE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `REMOVE_REFERENCE` z `alg2_a_similarity_gate` (SIMILARITY = ESCALATION SIGNAL) przez `alg2_e_a_similarity_remove`.

**Wyjścia:**

- `removal + invalidation recorded` → `alg2_a_transform_log` (REFERENCE EXPOSURE LINEAGE) przez `alg2_e_a_ref_remove_log`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REMOVE_REFERENCE
evict reference-derived constraints;
invalidate affected lineage
```

</details>

### HR-129 · `alg2_a_ref_review` — REQUEST_REVIEW

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=11650`
- Przyszłe ID komentarza: `alg2_hr_node_a_ref_review`

**Po ludzku:** Wykonuje krok „REQUEST_REVIEW” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `REQUEST_REVIEW` z `alg2_a_similarity_gate` (SIMILARITY = ESCALATION SIGNAL) przez `alg2_e_a_similarity_review`.

**Wyjścia:**

- `review request durable and resumable` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_ref_review_await`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REQUEST_REVIEW
resumable IP/licence/brand review;
no clearance inferred
```

</details>

### HR-130 · `alg2_a_transform_log` — REFERENCE EXPOSURE LINEAGE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=11920`
- Przyszłe ID komentarza: `alg2_hr_node_a_transform_log`

**Po ludzku:** Wykonuje krok „REFERENCE EXPOSURE LINEAGE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `allowed transform recorded` z `alg2_a_ref_transform` (TRANSFORM) przez `alg2_e_a_ref_transform_log`.
- `LOW_RISK` z `alg2_a_similarity_gate` (SIMILARITY = ESCALATION SIGNAL) przez `alg2_e_a_similarity_low`.
- `narrowed exposure recorded` z `alg2_a_ref_narrow` (NARROW_SCOPE) przez `alg2_e_a_ref_narrow_log`.
- `removal + invalidation recorded` z `alg2_a_ref_remove` (REMOVE_REFERENCE) przez `alg2_e_a_ref_remove_log`.

**Wyjścia:**

- `exposure lineage + negative constraints` → `alg2_a_creative_evidence` (CREATIVE DIRECTION EVIDENCE) przez `alg2_e_a_log_evidence`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REFERENCE EXPOSURE LINEAGE
pre/post exposure · extracted attributes ·
negative constraints · allowed transforms ·
review/remove/narrow decisions
```

</details>

### HR-131 · `alg2_a_creative_evidence` — CREATIVE DIRECTION EVIDENCE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=11920`
- Przyszłe ID komentarza: `alg2_hr_node_a_creative_evidence`

**Po ludzku:** Wykonuje krok „CREATIVE DIRECTION EVIDENCE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `exposure lineage + negative constraints` z `alg2_a_transform_log` (REFERENCE EXPOSURE LINEAGE) przez `alg2_e_a_log_evidence`.

**Wyjścia:**

- `CreativeDirection evidence` → `alg2_a_design_debt` (DESIGN-DEBT ASSESSMENT) przez `alg2_e_a_evidence_debt`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CREATIVE DIRECTION EVIDENCE
project/domain constraints + named style intent;
explicit uncertainty and counter-references
```

</details>

### HR-132 · `alg2_a_design_debt` — DESIGN-DEBT ASSESSMENT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=12210`
- Przyszłe ID komentarza: `alg2_hr_node_a_design_debt`

**Po ludzku:** Rozdziela zgodność z istniejącym projektem od oceny szkody i design debt.

**Wejścia:**

- `CreativeDirection evidence` z `alg2_a_creative_evidence` (CREATIVE DIRECTION EVIDENCE) przez `alg2_e_a_evidence_debt`.

**Wyjścia:**

- `CONSISTENCY` → `alg2_a_debt_consistency` (CONSISTENCY) przez `alg2_e_a_debt_consistency`.
- `QUALITY/DEBT` → `alg2_a_debt_quality` (QUALITY/DEBT) przez `alg2_e_a_debt_quality`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DESIGN-DEBT ASSESSMENT
fan out independently; existing inconsistency
may be consistent but still poor quality/debt
```

</details>

### HR-133 · `alg2_a_debt_consistency` — CONSISTENCY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=12500`
- Przyszłe ID komentarza: `alg2_hr_node_a_debt_consistency`

**Po ludzku:** Wykonuje krok „CONSISTENCY” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `CONSISTENCY` z `alg2_a_design_debt` (DESIGN-DEBT ASSESSMENT) przez `alg2_e_a_debt_consistency`.

**Wyjścia:**

- `consistency result` → `alg2_a_creative_join` (CREATIVE JOIN) przez `alg2_e_a_consistency_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CONSISTENCY
match/drift relative to existing artifact;
not automatically a quality verdict
```

</details>

### HR-134 · `alg2_a_debt_quality` — QUALITY/DEBT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=12500`
- Przyszłe ID komentarza: `alg2_hr_node_a_debt_quality`

**Po ludzku:** Wykonuje krok „QUALITY/DEBT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `QUALITY/DEBT` z `alg2_a_design_debt` (DESIGN-DEBT ASSESSMENT) przez `alg2_e_a_debt_quality`.

**Wyjścia:**

- `quality/debt result` → `alg2_a_creative_join` (CREATIVE JOIN) przez `alg2_e_a_quality_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
QUALITY/DEBT
separate evidence for harm, exception,
or migration need; no beauty scalar
```

</details>

### HR-135 · `alg2_a_creative_join` — CREATIVE JOIN

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15120, y=12760`
- Przyszłe ID komentarza: `alg2_hr_node_a_creative_join`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: both dimensions terminal. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `consistency result` z `alg2_a_debt_consistency` (CONSISTENCY) przez `alg2_e_a_consistency_join`.
- `quality/debt result` z `alg2_a_debt_quality` (QUALITY/DEBT) przez `alg2_e_a_quality_join`.

**Wyjścia:**

- `both dimensions terminal` → `alg2_a_creative_context` (CreativeContext) przez `alg2_e_a_creative_join_context`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CREATIVE JOIN
requires both debt dimensions +
reference exposure lineage
```

</details>

### HR-136 · `alg2_a_creative_context` — CreativeContext

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=12760`
- Przyszłe ID komentarza: `alg2_hr_node_a_creative_context`

**Po ludzku:** Zamraża kierunki, referencje, negatywne ograniczenia, preferencje i lineage ekspozycji w formie gotowej dla B.

**Wejścia:**

- `both dimensions terminal` z `alg2_a_creative_join` (CREATIVE JOIN) przez `alg2_e_a_creative_join_context`.

**Wyjścia:**

- `CreativeContext + formal/latent state` → `alg2_a_ds_available` (DESIGN-SYSTEM AVAILABILITY) przez `alg2_e_a_context_ds`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CreativeContext
scoped evidence + negative constraints +
allowed transformations + differentiation axes +
pre-reference direction + exposure lineage +
separate preference modalities
```

</details>

### HR-137 · `alg2_a_ds_available` — DESIGN-SYSTEM AVAILABILITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=13080`
- Przyszłe ID komentarza: `alg2_hr_node_a_ds_available`

**Po ludzku:** Rozróżnia formalny i wiarygodny DS, same latent candidates oraz rzeczywisty brak istniejącego DS.

**Wejścia:**

- `CreativeContext + formal/latent state` z `alg2_a_creative_context` (CreativeContext) przez `alg2_e_a_context_ds`.

**Wyjścia:**

- `LATENT_ONLY` → `alg2_a_ds_latent_only` (LATENT_ONLY) przez `alg2_e_a_ds_latent`.
- `NO_EXISTING_DS` → `alg2_a_no_existing_ds` (NO_EXISTING_DS) przez `alg2_e_a_ds_none`.
- `TRUSTWORTHY_DS` → `alg2_a_ds_trustworthy` (TRUSTWORTHY_DS) przez `alg2_e_a_ds_trust`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DESIGN-SYSTEM AVAILABILITY
```

</details>

### HR-138 · `alg2_a_ds_trustworthy` — TRUSTWORTHY_DS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=13400`
- Przyszłe ID komentarza: `alg2_hr_node_a_ds_trustworthy`

**Po ludzku:** Wykonuje krok „TRUSTWORTHY_DS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `TRUSTWORTHY_DS` z `alg2_a_ds_available` (DESIGN-SYSTEM AVAILABILITY) przez `alg2_e_a_ds_trust`.

**Wyjścia:**

- `governed facts + observations` → `alg2_a_ds_join` (DS CONTEXT JOIN) przez `alg2_e_a_ds_trust_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
TRUSTWORTHY_DS
governed/formal current facts + applicable
observational evidence; conflicts explicit
```

</details>

### HR-139 · `alg2_a_ds_latent_only` — LATENT_ONLY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=13400`
- Przyszłe ID komentarza: `alg2_hr_node_a_ds_latent_only`

**Po ludzku:** Wykonuje krok „LATENT_ONLY” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `LATENT_ONLY` z `alg2_a_ds_available` (DESIGN-SYSTEM AVAILABILITY) przez `alg2_e_a_ds_latent`.

**Wyjścia:**

- `provisional candidates + unknowns` → `alg2_a_ds_join` (DS CONTEXT JOIN) przez `alg2_e_a_ds_latent_join`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
LATENT_ONLY
calibrated provisional candidates only;
conflicts/unknowns/actions preserved
```

</details>

### HR-140 · `alg2_a_no_existing_ds` — NO_EXISTING_DS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=13400`
- Przyszłe ID komentarza: `alg2_hr_node_a_no_existing_ds`

**Po ludzku:** Wykonuje krok „NO_EXISTING_DS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `NO_EXISTING_DS` z `alg2_a_ds_available` (DESIGN-SYSTEM AVAILABILITY) przez `alg2_e_a_ds_none`.

**Wyjścia:**

- `explicit greenfield bootstrap` → `alg2_a_greenfield_seed` (DRAFT-LOCAL BOOTSTRAP SEED FOR B) przez `alg2_e_a_no_ds_seed`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NO_EXISTING_DS
explicit absence; never imply empty system
is a trustworthy formal DS
```

</details>

### HR-141 · `alg2_a_greenfield_seed` — DRAFT-LOCAL BOOTSTRAP SEED FOR B

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=13700`
- Przyszłe ID komentarza: `alg2_hr_node_a_greenfield_seed`

**Po ludzku:** Dla greenfield tworzy tylko provisional token/component proposals w obrębie draftu, bez formalnej promocji.

**Wejścia:**

- `explicit greenfield bootstrap` z `alg2_a_no_existing_ds` (NO_EXISTING_DS) przez `alg2_e_a_no_ds_seed`.

**Wyjścia:**

- `draft-local proposals; no formal mutation` → `alg2_a_ds_join` (DS CONTEXT JOIN) przez `alg2_e_a_greenfield_seed_n36`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DRAFT-LOCAL BOOTSTRAP SEED FOR B
versioned provisional creative directions +
provisional token/component proposals;
branch-local; NO formal mutation/promotion
```

</details>

### HR-142 · `alg2_a_ds_join` — DS CONTEXT JOIN

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15780, y=14020`
- Przyszłe ID komentarza: `alg2_hr_node_a_ds_join`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: typed DS availability + CreativeContext. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `draft-local proposals; no formal mutation` z `alg2_a_greenfield_seed` (DRAFT-LOCAL BOOTSTRAP SEED FOR B) przez `alg2_e_a_greenfield_seed_n36`.
- `governed facts + observations` z `alg2_a_ds_trustworthy` (TRUSTWORTHY_DS) przez `alg2_e_a_ds_trust_join`.
- `provisional candidates + unknowns` z `alg2_a_ds_latent_only` (LATENT_ONLY) przez `alg2_e_a_ds_latent_join`.

**Wyjścia:**

- `typed DS availability + CreativeContext` → `alg2_a_n37` (N37 · PRIORITISE) przez `alg2_e_a_ds_join_n37`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DS CONTEXT JOIN
preserve fact/candidate/no-DS modality
```

</details>

### HR-143 · `alg2_a_n37` — N37 · PRIORITISE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=14300`
- Przyszłe ID komentarza: `alg2_hr_node_a_n37`

**Po ludzku:** Ustawia kolejność ważności kontekstu: intencja i preserve, polityki, konflikty, żywy graf, formalne fakty, luki, latent i opcjonalne referencje.

**Wejścia:**

- `packRestartCount<maxPackRestarts; deadline; dependency key current` z `alg2_a_n44_pack` (N44P · INVALIDATE PACKING SLICE) przez `alg2_e_a_n44_pack_restart`.
- `packRound<maxPackRounds; before deadline; authorized route; dependency key current` z `alg2_a_pack_retry` (PACK ROUND CONTROL) przez `alg2_e_a_pack_retry`.
- `typed DS availability + CreativeContext` z `alg2_a_ds_join` (DS CONTEXT JOIN) przez `alg2_e_a_ds_join_n37`.

**Wyjścia:**

- `ordered EvidenceBackedRecord projections` → `alg2_a_n38` (N38 · LOSS-AWARE PROJECTION) przez `alg2_e_a_n37_n38`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N37 · PRIORITISE
intent/preserve → policy/snapshot → MUST/
exceptions/conflicts → live graph/states →
formal facts → gaps → latent → optional refs
```

</details>

### HR-144 · `alg2_a_n38` — N38 · LOSS-AWARE PROJECTION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=14300`
- Przyszłe ID komentarza: `alg2_hr_node_a_n38`

**Po ludzku:** Zmniejsza payload bez utraty modality, authority, scope, provenance, konfliktów i unknowns.

**Wejścia:**

- `ordered EvidenceBackedRecord projections` z `alg2_a_n37` (N37 · PRIORITISE) przez `alg2_e_a_n37_n38`.

**Wyjścia:**

- `TokenAccounting + mandatory/optional sets` → `alg2_a_d39` (D39 · PACKING OUTCOME) przez `alg2_e_a_n38_d39`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N38 · LOSS-AWARE PROJECTION
dedupe payload, not identity; typed slices +
provenance pointers + explicit gaps/unknowns/
conflicts; never erase modality/status/scope/
authority/version/lineage
```

</details>

### HR-145 · `alg2_a_d39` — D39 · PACKING OUTCOME

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=14300`
- Przyszłe ID komentarza: `alg2_hr_node_a_d39`

**Po ludzku:** Sprawdza, czy kontekst mieści się w budżecie bez utraty obowiązkowych rekordów.

**Wejścia:**

- `TokenAccounting + mandatory/optional sets` z `alg2_a_n38` (N38 · LOSS-AWARE PROJECTION) przez `alg2_e_a_n38_d39`.

**Wyjścia:**

- `FITS` → `alg2_a_n40` (N40 · ASSEMBLE ContextResult DRAFT) przez `alg2_e_a_d39_fits`.
- `MANDATORY_OVERFLOW` → `alg2_a_budget_recovery` (MANDATORY OVERFLOW RECOVERY) przez `alg2_e_a_d39_mandatory`.
- `OPTIONAL_OVERFLOW` → `alg2_a_optional_omission` (OPTIONAL OVERFLOW OMISSION) przez `alg2_e_a_d39_optional`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D39 · PACKING OUTCOME
```

</details>

### HR-146 · `alg2_a_optional_omission` — OPTIONAL OVERFLOW OMISSION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=14650`
- Przyszłe ID komentarza: `alg2_hr_node_a_optional_omission`

**Po ludzku:** Wykonuje krok „OPTIONAL OVERFLOW OMISSION” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `OPTIONAL_OVERFLOW` z `alg2_a_d39` (D39 · PACKING OUTCOME) przez `alg2_e_a_d39_optional`.

**Wyjścia:**

- `recorded omissions + retained evidence` → `alg2_a_n40` (N40 · ASSEMBLE ContextResult DRAFT) przez `alg2_e_a_optional_n40`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
OPTIONAL OVERFLOW OMISSION
record omitted IDs + relevance/evidence reason;
mandatory records untouched
```

</details>

### HR-147 · `alg2_a_budget_recovery` — MANDATORY OVERFLOW RECOVERY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=14650`
- Przyszłe ID komentarza: `alg2_hr_node_a_budget_recovery`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: NARROW_DEPENDENCY_CLOSED | ALTERNATE_AUTHORIZED_ROUTE | AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `MANDATORY_OVERFLOW` z `alg2_a_d39` (D39 · PACKING OUTCOME) przez `alg2_e_a_d39_mandatory`.

**Wyjścia:**

- `ABSTAINED` → `alg2_a_outcome_abstain_bus` (ABSTAIN OUTCOME BUS) przez `alg2_e_a_budget_abstain`.
- `ALTERNATE_AUTHORIZED_ROUTE` → `alg2_a_pack_alternate` (ALTERNATE AUTHORIZED ROUTE) przez `alg2_e_a_budget_alt`.
- `AWAITING_CONTEXT_INPUT` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_budget_await`.
- `BLOCKED` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_budget_block`.
- `NARROW_DEPENDENCY_CLOSED` → `alg2_a_pack_narrow` (NARROW DEPENDENCY-CLOSED SCOPE) przez `alg2_e_a_budget_narrow`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
MANDATORY OVERFLOW RECOVERY
never silently truncate
```

</details>

### HR-148 · `alg2_a_outcome_await_bus` — AWAITING OUTCOME BUS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17100, y=14940`
- Przyszłe ID komentarza: `alg2_hr_node_a_outcome_await_bus`

**Po ludzku:** Wykonuje krok „AWAITING OUTCOME BUS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `AWAITING_CONTEXT_INPUT` z `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_exhaust_await`.
- `AWAITING_CONTEXT_INPUT` z `alg2_a_budget_recovery` (MANDATORY OVERFLOW RECOVERY) przez `alg2_e_a_budget_await`.
- `AWAITING_CONTEXT_INPUT` z `alg2_a_input_policy_error` (INPUT POLICY ERROR) przez `alg2_e_a_input_policy_await`.
- `AWAITING_CONTEXT_INPUT` z `alg2_a_retrieval_policy_outcome` (POLICY / SECURITY ISSUE) przez `alg2_e_a_retrieval_policy_await`.
- `AWAITING_CONTEXT_INPUT` z `alg2_a_undefined_normative_outcome` (NORMATIVE AUTHORITY UNDEFINED) przez `alg2_e_a_undefined_normative_await`.
- `AWAITING_CONTEXT_INPUT` z `alg2_a_affected_indeterminate` (AFFECTED STAGE INDETERMINATE) przez `alg2_e_a_affected_indeterminate_await`.
- `AWAITING_GRANT` z `alg2_a_input_policy_gate` (INPUT POLICY + CLASSIFICATION) przez `alg2_e_a_policy_await_grant`.
- `fresh selection/lineage input required` z `alg2_a_scope_stale` (ScopeResolution.STALE) przez `alg2_e_a_scope_stale_await`.
- `review request durable and resumable` z `alg2_a_ref_review` (REQUEST_REVIEW) przez `alg2_e_a_ref_review_await`.
- `typed target choice required` z `alg2_a_scope_ambiguous` (ScopeResolution.AMBIGUOUS) przez `alg2_e_a_scope_ambiguous_await`.

**Wyjścia:**

- `AWAITING_CONTEXT_INPUT` → `alg2_a_result_awaiting` (ContextResult.AWAITING_CONTEXT_INPUT) przez `alg2_e_a_outcome_await_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AWAITING OUTCOME BUS
typed checkpoint + requested input/grant
no release
```

</details>

### HR-149 · `alg2_a_pack_narrow` — NARROW DEPENDENCY-CLOSED SCOPE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=15000`
- Przyszłe ID komentarza: `alg2_hr_node_a_pack_narrow`

**Po ludzku:** Wykonuje krok „NARROW DEPENDENCY-CLOSED SCOPE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `NARROW_DEPENDENCY_CLOSED` z `alg2_a_budget_recovery` (MANDATORY OVERFLOW RECOVERY) przez `alg2_e_a_budget_narrow`.

**Wyjścia:**

- `reauthorized smaller closure` → `alg2_a_pack_retry` (PACK ROUND CONTROL) przez `alg2_e_a_pack_narrow_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NARROW DEPENDENCY-CLOSED SCOPE
preserve correctness closure;
reauthorize changed scope
```

</details>

### HR-150 · `alg2_a_pack_alternate` — ALTERNATE AUTHORIZED ROUTE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=15000`
- Przyszłe ID komentarza: `alg2_hr_node_a_pack_alternate`

**Po ludzku:** Wykonuje krok „ALTERNATE AUTHORIZED ROUTE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ALTERNATE_AUTHORIZED_ROUTE` z `alg2_a_budget_recovery` (MANDATORY OVERFLOW RECOVERY) przez `alg2_e_a_budget_alt`.

**Wyjścia:**

- `authorized route + policy recheck` → `alg2_a_pack_retry` (PACK ROUND CONTROL) przez `alg2_e_a_pack_alt_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ALTERNATE AUTHORIZED ROUTE
local/handle/split route; provider policy
and data classification rechecked
```

</details>

### HR-151 · `alg2_a_pack_retry` — PACK ROUND CONTROL

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=15000`
- Przyszłe ID komentarza: `alg2_hr_node_a_pack_retry`

**Po ludzku:** Wykonuje krok „PACK ROUND CONTROL” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `authorized route + policy recheck` z `alg2_a_pack_alternate` (ALTERNATE AUTHORIZED ROUTE) przez `alg2_e_a_pack_alt_retry`.
- `reauthorized smaller closure` z `alg2_a_pack_narrow` (NARROW DEPENDENCY-CLOSED SCOPE) przez `alg2_e_a_pack_narrow_retry`.

**Wyjścia:**

- `packing recovery exhausted` → `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_pack_exhausted`.
- `packRound<maxPackRounds; before deadline; authorized route; dependency key current` → `alg2_a_n37` (N37 · PRIORITISE) przez `alg2_e_a_pack_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PACK ROUND CONTROL
packRound/maxPackRounds + deadline;
complete cache dependency key;
stale invalidation + exhaustion
```

</details>

### HR-152 · `alg2_a_outcome_abstain_bus` — ABSTAIN OUTCOME BUS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17100, y=15150`
- Przyszłe ID komentarza: `alg2_hr_node_a_outcome_abstain_bus`

**Po ludzku:** Wykonuje krok „ABSTAIN OUTCOME BUS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ABSTAIN` z `alg2_a_similarity_gate` (SIMILARITY = ESCALATION SIGNAL) przez `alg2_e_a_similarity_abstain`.
- `ABSTAINED` z `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_exhaust_abstain`.
- `ABSTAINED` z `alg2_a_budget_recovery` (MANDATORY OVERFLOW RECOVERY) przez `alg2_e_a_budget_abstain`.
- `ABSTAINED` z `alg2_a_input_policy_error` (INPUT POLICY ERROR) przez `alg2_e_a_input_policy_abstain`.
- `ABSTAINED` z `alg2_a_retrieval_policy_outcome` (POLICY / SECURITY ISSUE) przez `alg2_e_a_retrieval_policy_abstain`.
- `ABSTAINED` z `alg2_a_undefined_normative_outcome` (NORMATIVE AUTHORITY UNDEFINED) przez `alg2_e_a_undefined_normative_abstain`.
- `ABSTAINED` z `alg2_a_affected_indeterminate` (AFFECTED STAGE INDETERMINATE) przez `alg2_e_a_affected_indeterminate_abstain`.

**Wyjścia:**

- `ABSTAINED` → `alg2_a_result_abstained` (ContextResult.ABSTAINED) przez `alg2_e_a_outcome_abstain_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ABSTAIN OUTCOME BUS
reason + evidence/gap provenance
no release
```

</details>

### HR-153 · `alg2_a_n40` — N40 · ASSEMBLE ContextResult DRAFT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=15320`
- Przyszłe ID komentarza: `alg2_hr_node_a_n40`

**Po ludzku:** Składa kompletny szkic ContextResult z osobnymi faktami, latent candidates, creative context, lukami i dozwolonymi akcjami.

**Wejścia:**

- `FITS` z `alg2_a_d39` (D39 · PACKING OUTCOME) przez `alg2_e_a_d39_fits`.
- `recorded omissions + retained evidence` z `alg2_a_optional_omission` (OPTIONAL OVERFLOW OMISSION) przez `alg2_e_a_optional_n40`.

**Wyjścia:**

- `ContextResult draft` → `alg2_a_n41` (N41 · VALIDATE BUNDLE) przez `alg2_e_a_n40_n41`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N40 · ASSEMBLE ContextResult DRAFT
loss-aware typed projection + provenance;
formal/latent/creative/no-DS separated;
conflicts/gaps/unknowns + allowed actions
```

</details>

### HR-154 · `alg2_a_n41` — N41 · VALIDATE BUNDLE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=15320`
- Przyszłe ID komentarza: `alg2_hr_node_a_n41`

**Po ludzku:** Waliduje schemat, referencje, privacy/licence, provenance, coverage i zakaz samonadawania autorytetu.

**Wejścia:**

- `ContextResult draft` z `alg2_a_n40` (N40 · ASSEMBLE ContextResult DRAFT) przez `alg2_e_a_n40_n41`.

**Wyjścia:**

- `validated loss-aware bundle` → `alg2_a_n42` (N42 · RECHECK ALL NORMATIVE HEADS) przez `alg2_e_a_n41_n42`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N41 · VALIDATE BUNDLE
schema/refs/privacy/licence/provenance;
coverage/token accounting; no authority from
content; no inference promotion/action leak
```

</details>

### HR-155 · `alg2_a_outcome_block_bus` — BLOCK OUTCOME BUS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17100, y=15360`
- Przyszłe ID komentarza: `alg2_hr_node_a_outcome_block_bus`

**Po ludzku:** Wykonuje krok „BLOCK OUTCOME BUS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `BLOCKED` z `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_exhaust_block`.
- `BLOCKED` z `alg2_a_budget_recovery` (MANDATORY OVERFLOW RECOVERY) przez `alg2_e_a_budget_block`.
- `BLOCKED` z `alg2_a_input_policy_error` (INPUT POLICY ERROR) przez `alg2_e_a_input_policy_block`.
- `BLOCKED` z `alg2_a_retrieval_policy_outcome` (POLICY / SECURITY ISSUE) przez `alg2_e_a_retrieval_policy_block`.
- `BLOCKED` z `alg2_a_undefined_normative_outcome` (NORMATIVE AUTHORITY UNDEFINED) przez `alg2_e_a_undefined_normative_block`.
- `BLOCKED` z `alg2_a_affected_indeterminate` (AFFECTED STAGE INDETERMINATE) przez `alg2_e_a_affected_indeterminate_block`.
- `DENIED_LICENCE` z `alg2_a_input_policy_gate` (INPUT POLICY + CLASSIFICATION) przez `alg2_e_a_policy_denied_licence`.
- `DENIED_PRIVACY` z `alg2_a_input_policy_gate` (INPUT POLICY + CLASSIFICATION) przez `alg2_e_a_policy_denied_privacy`.
- `DENIED_PURPOSE` z `alg2_a_input_policy_gate` (INPUT POLICY + CLASSIFICATION) przez `alg2_e_a_policy_denied_purpose`.

**Wyjścia:**

- `BLOCKED` → `alg2_a_result_blocked` (ContextResult.BLOCKED) przez `alg2_e_a_outcome_block_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
BLOCK OUTCOME BUS
policy/security/authority reason
no release
```

</details>

### HR-156 · `alg2_a_n42` — N42 · RECHECK ALL NORMATIVE HEADS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15780, y=15650`
- Przyszłe ID komentarza: `alg2_hr_node_a_n42`

**Po ludzku:** Tuż przed zwrotem ponownie porównuje wszystkie normatywne heady z zamrożonym snapshotem.

**Wejścia:**

- `validated loss-aware bundle` z `alg2_a_n41` (N41 · VALIDATE BUNDLE) przez `alg2_e_a_n41_n42`.

**Wyjścia:**

- `current heads + exact dependency diff` → `alg2_a_d43` (D43 · DEPENDENCY STATE) przez `alg2_e_a_n42_d43`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N42 · RECHECK ALL NORMATIVE HEADS
compare readSet/source versions/policy/
selection/baseHeads immediately before release
```

</details>

### HR-157 · `alg2_a_d43` — D43 · DEPENDENCY STATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=16440, y=15650`
- Przyszłe ID komentarza: `alg2_hr_node_a_d43`

**Po ludzku:** Rozstrzyga, czy zmiana zależności wymaga ponownego acquisition, packing albo blokady jako unversionable.

**Wejścia:**

- `current heads + exact dependency diff` z `alg2_a_n42` (N42 · RECHECK ALL NORMATIVE HEADS) przez `alg2_e_a_n42_d43`.

**Wyjścia:**

- `CHANGED` → `alg2_a_affected_stage_gate` (CHANGED DEPENDENCY) przez `alg2_e_a_d43_changed`.
- `STABLE` → `alg2_a_d45` (D45 · ContextResult) przez `alg2_e_a_d43_stable`.
- `UNVERSIONABLE` → `alg2_a_unversionable` (UNVERSIONABLE) przez `alg2_e_a_d43_unversionable`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D43 · DEPENDENCY STATE
```

</details>

### HR-158 · `alg2_a_affected_stage_gate` — CHANGED DEPENDENCY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=17100, y=15650`
- Przyszłe ID komentarza: `alg2_hr_node_a_affected_stage_gate`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AFFECTED_ACQUISITION | AFFECTED_PACKING | INDETERMINATE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `CHANGED` z `alg2_a_d43` (D43 · DEPENDENCY STATE) przez `alg2_e_a_d43_changed`.

**Wyjścia:**

- `AFFECTED_ACQUISITION` → `alg2_a_n44` (N44A · INVALIDATE ACQUISITION CLOSURE) przez `alg2_e_a_affected_acquisition`.
- `AFFECTED_PACKING` → `alg2_a_n44_pack` (N44P · INVALIDATE PACKING SLICE) przez `alg2_e_a_affected_packing`.
- `INDETERMINATE` → `alg2_a_affected_indeterminate` (AFFECTED STAGE INDETERMINATE) przez `alg2_e_a_affected_indeterminate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CHANGED DEPENDENCY
classify exact affected closure
acquisition | packing | indeterminate
```

</details>

### HR-159 · `alg2_a_n44_pack` — N44P · INVALIDATE PACKING SLICE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=14460, y=15980`
- Przyszłe ID komentarza: `alg2_hr_node_a_n44_pack`

**Po ludzku:** Wykonuje krok „N44P · INVALIDATE PACKING SLICE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `AFFECTED_PACKING` z `alg2_a_affected_stage_gate` (CHANGED DEPENDENCY) przez `alg2_e_a_affected_packing`.

**Wyjścia:**

- `packing restart exhausted` → `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_n44_pack_exhausted`.
- `packRestartCount<maxPackRestarts; deadline; dependency key current` → `alg2_a_n37` (N37 · PRIORITISE) przez `alg2_e_a_n44_pack_restart`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N44P · INVALIDATE PACKING SLICE
old bundle fenced; packRestartCount/maxPackRestarts
restart loss-aware projection only
```

</details>

### HR-160 · `alg2_a_n44` — N44A · INVALIDATE ACQUISITION CLOSURE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=15120, y=15980`
- Przyszłe ID komentarza: `alg2_hr_node_a_n44`

**Po ludzku:** Wykonuje krok „N44A · INVALIDATE ACQUISITION CLOSURE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `AFFECTED_ACQUISITION` z `alg2_a_affected_stage_gate` (CHANGED DEPENDENCY) przez `alg2_e_a_affected_acquisition`.

**Wyjścia:**

- `acquisitionRestartCount<maxAcquisitionRestarts; deadline; exact stale invalidate` → `alg2_a_n03` (N03 · CAPTURE HEADS) przez `alg2_e_a_n44_acquisition_restart`.
- `dependency churn exhausted` → `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_n44_exhausted`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
N44A · INVALIDATE ACQUISITION CLOSURE
old bundle fenced; acquisitionRestartCount/max
restart policy/scope/retrieval; deadline + stale invalidation
```

</details>

### HR-161 · `alg2_a_unversionable` — UNVERSIONABLE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=16440, y=15980`
- Przyszłe ID komentarza: `alg2_hr_node_a_unversionable`

**Po ludzku:** Wykonuje krok „UNVERSIONABLE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `UNVERSIONABLE` z `alg2_a_d43` (D43 · DEPENDENCY STATE) przez `alg2_e_a_d43_unversionable`.

**Wyjścia:**

- `policy classifies await/abstain/block` → `alg2_a_exhaustion_gate` (BOUNDED CONTEXT EXHAUSTION) przez `alg2_e_a_unversionable_exhaust`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
UNVERSIONABLE
cannot prove current authority/dependency;
await, abstain, or block by policy
```

</details>

### HR-162 · `alg2_a_affected_indeterminate` — AFFECTED STAGE INDETERMINATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=14460, y=16300`
- Przyszłe ID komentarza: `alg2_hr_node_a_affected_indeterminate`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AWAITING_CONTEXT_INPUT | ABSTAINED | BLOCKED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `INDETERMINATE` z `alg2_a_affected_stage_gate` (CHANGED DEPENDENCY) przez `alg2_e_a_affected_indeterminate`.

**Wyjścia:**

- `ABSTAINED` → `alg2_a_outcome_abstain_bus` (ABSTAIN OUTCOME BUS) przez `alg2_e_a_affected_indeterminate_abstain`.
- `AWAITING_CONTEXT_INPUT` → `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_affected_indeterminate_await`.
- `BLOCKED` → `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_affected_indeterminate_block`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AFFECTED STAGE INDETERMINATE
old bundle fenced; no release
await | abstain | block
```

</details>

### HR-163 · `alg2_a_d45` — D45 · ContextResult

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=15780, y=16300`
- Przyszłe ID komentarza: `alg2_hr_node_a_d45`

**Po ludzku:** Zamraża dokładnie jeden ContextResult: READY, READY_WITH_GAPS, AWAITING_CONTEXT_INPUT, ABSTAINED albo BLOCKED.

**Wejścia:**

- `STABLE` z `alg2_a_d43` (D43 · DEPENDENCY STATE) przez `alg2_e_a_d43_stable`.

**Wyjścia:**

- `ABSTAINED` → `alg2_a_result_abstained` (ContextResult.ABSTAINED) przez `alg2_e_a_d45_abstain`.
- `AWAITING_CONTEXT_INPUT` → `alg2_a_result_awaiting` (ContextResult.AWAITING_CONTEXT_INPUT) przez `alg2_e_a_d45_await`.
- `BLOCKED` → `alg2_a_result_blocked` (ContextResult.BLOCKED) przez `alg2_e_a_d45_block`.
- `READY` → `alg2_a_result_ready` (ContextResult.READY) przez `alg2_e_a_d45_ready`.
- `READY_WITH_GAPS` → `alg2_a_result_gaps` (ContextResult.READY_WITH_GAPS) przez `alg2_e_a_d45_gaps`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
D45 · ContextResult
READY | READY_WITH_GAPS | AWAITING_CONTEXT_INPUT
ABSTAINED | BLOCKED
```

</details>

### HR-164 · `alg2_a_result_ready` — ContextResult.READY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=16300`
- Przyszłe ID komentarza: `alg2_hr_node_a_result_ready`

**Po ludzku:** Wykonuje krok „ContextResult.READY” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `READY` z `alg2_a_d45` (D45 · ContextResult) przez `alg2_e_a_d45_ready`.

**Wyjścia:**

- `READY` → `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_a_return_ready`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ContextResult.READY
current typed bundle; permitted actions only
```

</details>

### HR-165 · `alg2_a_result_gaps` — ContextResult.READY_WITH_GAPS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=16600`
- Przyszłe ID komentarza: `alg2_hr_node_a_result_gaps`

**Po ludzku:** Wykonuje krok „ContextResult.READY_WITH_GAPS” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `READY_WITH_GAPS` z `alg2_a_d45` (D45 · ContextResult) przez `alg2_e_a_d45_gaps`.

**Wyjścia:**

- `READY_WITH_GAPS` → `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_a_return_gaps`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ContextResult.READY_WITH_GAPS
explicit gaps/limits; no high-risk action
requiring missing evidence
```

</details>

### HR-166 · `alg2_a_result_awaiting` — ContextResult.AWAITING_CONTEXT_INPUT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=16900`
- Przyszłe ID komentarza: `alg2_hr_node_a_result_awaiting`

**Po ludzku:** Wykonuje krok „ContextResult.AWAITING_CONTEXT_INPUT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `AWAITING_CONTEXT_INPUT` z `alg2_a_d45` (D45 · ContextResult) przez `alg2_e_a_d45_await`.
- `AWAITING_CONTEXT_INPUT` z `alg2_a_outcome_await_bus` (AWAITING OUTCOME BUS) przez `alg2_e_a_outcome_await_result`.
- `TYPED_USER_INPUT` z `alg2_a_gap_recovery` (CRITICAL GAP ROUTER) przez `alg2_e_a_gap_user`.

**Wyjścia:**

- `AWAITING_CONTEXT_INPUT` → `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_a_return_await`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ContextResult.AWAITING_CONTEXT_INPUT
resumable question/authority/review request
```

</details>

### HR-167 · `alg2_a_result_abstained` — ContextResult.ABSTAINED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=17200`
- Przyszłe ID komentarza: `alg2_hr_node_a_result_abstained`

**Po ludzku:** Wykonuje krok „ContextResult.ABSTAINED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ABSTAINED` z `alg2_a_d45` (D45 · ContextResult) przez `alg2_e_a_d45_abstain`.
- `ABSTAINED` z `alg2_a_outcome_abstain_bus` (ABSTAIN OUTCOME BUS) przez `alg2_e_a_outcome_abstain_result`.

**Wyjścia:**

- `ABSTAINED` → `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_a_return_abstain`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ContextResult.ABSTAINED
reason + safe partial + unblock requirements
```

</details>

### HR-168 · `alg2_a_result_blocked` — ContextResult.BLOCKED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=17280, y=17500`
- Przyszłe ID komentarza: `alg2_hr_node_a_result_blocked`

**Po ludzku:** Wykonuje krok „ContextResult.BLOCKED” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `BLOCKED` z `alg2_a_d45` (D45 · ContextResult) przez `alg2_e_a_d45_block`.
- `BLOCKED` z `alg2_a_outcome_block_bus` (BLOCK OUTCOME BUS) przez `alg2_e_a_outcome_block_result`.

**Wyjścia:**

- `BLOCKED` → `alg2_m_context_gate` (CONTEXT GATE) przez `alg2_e_a_return_block`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ContextResult.BLOCKED
typed errors + recovery options;
no plan/generate/approve/commit
```

</details>

## B — Candidate Engine

Liczba bloków: **112**.

### HR-169 · `alg2_b_n000` — B.N000 · CANDIDATE ENGINE ENTRY

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=18260, y=3200`
- Przyszłe ID komentarza: `alg2_hr_node_b_n000`

**Po ludzku:** Wejście B. Candidate Engine otrzymuje wersjonowaną intencję, gotowy kontekst, grant i bazę draftu.

**Wejścia:**

- `dispatch CandidateRequest` z `alg2_m_call_b` (CALL B) przez `alg2_e_m_call_b_entry`.

**Wyjścia:**

- `start ephemeral presence clock` → `alg2_b_presence_tick` (EPHEMERAL PRESENCE_TICK <=1000 ms) przez `alg2_e_b_entry_presence`.
- `validate immutable input + fences` → `alg2_b_intake_gate` (INTAKE + RUN FENCE) przez `alg2_e_b_entry_intake`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
B.N000 · CANDIDATE ENGINE ENTRY
IntentContract + ContextResult.READY* + RunGrant + DraftBase
runFence{runId,revisionId,intentEpoch,cancelEpoch,baseHash,contextHash}
```

</details>

### HR-170 · `alg2_b_intake_stale_outcome` — STALE FENCE OUTCOME

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18200, y=3490`
- Przyszłe ID komentarza: `alg2_hr_node_b_intake_stale_outcome`

**Po ludzku:** Wykonuje krok „STALE FENCE OUTCOME” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `STALE` z `alg2_b_intake_gate` (INTAKE + RUN FENCE) przez `alg2_e_b_intake_stale`.

**Wyjścia:**

- `STALE; recontext/replan required` → `alg2_b_status_conflict` (CONFLICT REQUEST) przez `alg2_e_b_intake_stale_request`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
STALE FENCE OUTCOME
typed conflict + recontext/replan diagnostics
```

</details>

### HR-171 · `alg2_b_intake_gate` — INTAKE + RUN FENCE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=3490`
- Przyszłe ID komentarza: `alg2_hr_node_b_intake_gate`

**Po ludzku:** Odrzuca stare epochy, niezgodne hashe, cofnięte uprawnienia i niekompatybilny checkpoint zanim uruchomi kosztowną pracę.

**Wejścia:**

- `validate immutable input + fences` z `alg2_b_n000` (B.N000 · CANDIDATE ENGINE ENTRY) przez `alg2_e_b_entry_intake`.

**Wyjścia:**

- `CANCELLED` → `alg2_cmd_cancel` (external entry: CANCEL) przez `alg2_e_b_intake_cancelled`.
- `CURRENT_AUTHORIZED` → `alg2_b_resume_compatibility` (START / RESUME COMPATIBILITY) przez `alg2_e_b_intake_current`.
- `DEPENDENCY_CHANGED` → `alg2_b_intake_dependency_outcome` (DEPENDENCY_CHANGED OUTCOME) przez `alg2_e_b_intake_changed`.
- `STALE` → `alg2_b_intake_stale_outcome` (STALE FENCE OUTCOME) przez `alg2_e_b_intake_stale`.
- `UNAUTHORIZED` → `alg2_b_intake_unauthorized_outcome` (UNAUTHORIZED FAILURE) przez `alg2_e_b_intake_unauthorized`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
INTAKE + RUN FENCE
grant · revision · hashes · epochs · branch namespace
protected scope · budget · capabilities · checkpoint
```

</details>

### HR-172 · `alg2_b_presence_tick` — EPHEMERAL PRESENCE_TICK <=1000 ms

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20720, y=3490`
- Przyszłe ID komentarza: `alg2_hr_node_b_presence_tick`

**Po ludzku:** Lekki nietrwały sygnał do UI, że agent nadal pracuje. Nie oznacza ukończonego patcha ani potwierdzonego postępu.

**Wejścia:**

- `ACTIVE; tick<=1000ms; presenceTick<max; before run deadline` z `alg2_b_presence_state` (PRESENCE CLOCK) przez `alg2_e_b_presence_active`.
- `start ephemeral presence clock` z `alg2_b_n000` (B.N000 · CANDIDATE ENGINE ENTRY) przez `alg2_e_b_entry_presence`.

**Wyjścia:**

- `tick emitted` → `alg2_b_presence_state` (PRESENCE CLOCK) przez `alg2_e_b_presence_state`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EPHEMERAL PRESENCE_TICK <=1000 ms
current stage/region/job + last durable sequence
never semantic progress; never durable
```

</details>

### HR-173 · `alg2_b_resume_compatibility` — START / RESUME COMPATIBILITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18300, y=3810`
- Przyszłe ID komentarza: `alg2_hr_node_b_resume_compatibility`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: FRESH_START | RECONNECT_COMPATIBLE | RETAINED_CHECKPOINT_INCOMPATIBLE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `CURRENT_AUTHORIZED` z `alg2_b_intake_gate` (INTAKE + RUN FENCE) przez `alg2_e_b_intake_current`.

**Wyjścia:**

- `FRESH_START` → `alg2_b_pin_snapshot` (PIN IMMUTABLE B INPUT) przez `alg2_e_b_resume_fresh`.
- `RECONNECT_COMPATIBLE` → `alg2_b_reconnect` (RECONNECT INPUT) przez `alg2_e_b_resume_reconnect`.
- `RETAINED_CHECKPOINT_INCOMPATIBLE` → `alg2_b_status_conflict` (CONFLICT REQUEST) przez `alg2_e_b_resume_incompatible`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
START / RESUME COMPATIBILITY
fresh current fence or retained checkpoint compatibility
```

</details>

### HR-174 · `alg2_b_pin_snapshot` — PIN IMMUTABLE B INPUT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19180, y=3810`
- Przyszłe ID komentarza: `alg2_hr_node_b_pin_snapshot`

**Po ludzku:** Zamraża wszystkie dane B, aby późny model frame nie został zastosowany do innej wersji kontekstu lub projektu.

**Wejścia:**

- `FRESH_START` z `alg2_b_resume_compatibility` (START / RESUME COMPATIBILITY) przez `alg2_e_b_resume_fresh`.
- `last stable checkpoint loaded; re-pin immutable snapshot` z `alg2_b_last_stable` (last stable checkpoint) przez `alg2_e_b_last_ready`.

**Wyjścia:**

- `snapshot pinned` → `alg2_b_strategy` (STRATEGY CONTROLLER) przez `alg2_e_b_pin_strategy`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PIN IMMUTABLE B INPUT
provenance + dependency hashes + retained checkpoint compatibility
```

</details>

### HR-175 · `alg2_b_presence_state` — PRESENCE CLOCK

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20720, y=3810`
- Przyszłe ID komentarza: `alg2_hr_node_b_presence_state`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: ACTIVE; tick<=1000ms; presenceTick<max; before run deadline | STOPPED_OR_EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `tick emitted` z `alg2_b_presence_tick` (EPHEMERAL PRESENCE_TICK <=1000 ms) przez `alg2_e_b_presence_state`.

**Wyjścia:**

- `ACTIVE; tick<=1000ms; presenceTick<max; before run deadline` → `alg2_b_presence_tick` (EPHEMERAL PRESENCE_TICK <=1000 ms) przez `alg2_e_b_presence_active`.
- `STOPPED_OR_EXHAUSTED` → `alg2_b_presence_stop` (presence stops) przez `alg2_e_b_presence_stopped`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PRESENCE CLOCK
```

</details>

### HR-176 · `alg2_b_presence_stop` — presence stops

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20720, y=4090`
- Przyszłe ID komentarza: `alg2_hr_node_b_presence_stop`

**Po ludzku:** Wykonuje krok „presence stops” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `STOPPED_OR_EXHAUSTED` z `alg2_b_presence_state` (PRESENCE CLOCK) przez `alg2_e_b_presence_stopped`.

**Wyjścia:**

- Brak wykonywalnego wyjścia: jest to terminal modułu, pasywny kontrakt albo strefa dokumentacyjna.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
presence stops
without ACK/completion mutation
```

</details>

### HR-177 · `alg2_b_strategy` — STRATEGY CONTROLLER

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=4110`
- Przyszłe ID komentarza: `alg2_hr_node_b_strategy`

**Po ludzku:** Wybiera DIRECT, HIERARCHICAL, PORTFOLIO, TARGETED_REPAIR, ASK albo ABSTAIN wraz z uzasadnieniem i dowodami.

**Wejścia:**

- `snapshot pinned` z `alg2_b_pin_snapshot` (PIN IMMUTABLE B INPUT) przez `alg2_e_b_pin_strategy`.

**Wyjścia:**

- `ABSTAIN` → `alg2_b_strategy_abstain` (ABSTAIN) przez `alg2_e_b_strategy_abstain`.
- `ASK` → `alg2_b_strategy_ask` (ASK) przez `alg2_e_b_strategy_ask`.
- `DIRECT` → `alg2_b_strategy_direct` (DIRECT) przez `alg2_e_b_strategy_direct`.
- `HIERARCHICAL` → `alg2_b_strategy_hier` (HIERARCHICAL) przez `alg2_e_b_strategy_hierarchical`.
- `PORTFOLIO` → `alg2_b_strategy_portfolio` (PORTFOLIO) przez `alg2_e_b_strategy_portfolio`.
- `TARGETED_REPAIR` → `alg2_b_strategy_repair` (TARGETED_REPAIR) przez `alg2_e_b_strategy_targeted_repair`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
STRATEGY CONTROLLER
reason codes + evidence
```

</details>

### HR-178 · `alg2_b_intake_dependency_outcome` — DEPENDENCY_CHANGED OUTCOME

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18200, y=4120`
- Przyszłe ID komentarza: `alg2_hr_node_b_intake_dependency_outcome`

**Po ludzku:** Wykonuje krok „DEPENDENCY_CHANGED OUTCOME” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `DEPENDENCY_CHANGED` z `alg2_b_intake_gate` (INTAKE + RUN FENCE) przez `alg2_e_b_intake_changed`.

**Wyjścia:**

- `DEPENDENCY_CHANGED; recontext/replan required` → `alg2_b_status_conflict` (CONFLICT REQUEST) przez `alg2_e_b_intake_dependency_request`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DEPENDENCY_CHANGED OUTCOME
typed conflict + recontext/replan diagnostics
```

</details>

### HR-179 · `alg2_b_intake_unauthorized_outcome` — UNAUTHORIZED FAILURE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20720, y=4260`
- Przyszłe ID komentarza: `alg2_hr_node_b_intake_unauthorized_outcome`

**Po ludzku:** Wykonuje krok „UNAUTHORIZED FAILURE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `UNAUTHORIZED` z `alg2_b_intake_gate` (INTAKE + RUN FENCE) przez `alg2_e_b_intake_unauthorized`.

**Wyjścia:**

- `UNAUTHORIZED; blocked failure` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_intake_unauthorized_request`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
UNAUTHORIZED FAILURE
blocked authorization reason; never dispatch
```

</details>

### HR-180 · `alg2_b_strategy_direct` — DIRECT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18240, y=4440`
- Przyszłe ID komentarza: `alg2_hr_node_b_strategy_direct`

**Po ludzku:** Wykonuje krok „DIRECT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `DIRECT` z `alg2_b_strategy` (STRATEGY CONTROLLER) przez `alg2_e_b_strategy_direct`.

**Wyjścia:**

- `create single isolated branch` → `alg2_b_branch_contract` (ISOLATED BRANCH CONTRACT) przez `alg2_e_b_strategy_direct_branch`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DIRECT
```

</details>

### HR-181 · `alg2_b_strategy_hier` — HIERARCHICAL

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18800, y=4440`
- Przyszłe ID komentarza: `alg2_hr_node_b_strategy_hier`

**Po ludzku:** Wykonuje krok „HIERARCHICAL” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `HIERARCHICAL` z `alg2_b_strategy` (STRATEGY CONTROLLER) przez `alg2_e_b_strategy_hierarchical`.

**Wyjścia:**

- `create single isolated branch` → `alg2_b_branch_contract` (ISOLATED BRANCH CONTRACT) przez `alg2_e_b_strategy_hier_branch`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
HIERARCHICAL
```

</details>

### HR-182 · `alg2_b_strategy_portfolio` — PORTFOLIO

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19360, y=4440`
- Przyszłe ID komentarza: `alg2_hr_node_b_strategy_portfolio`

**Po ludzku:** Wykonuje krok „PORTFOLIO” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `PORTFOLIO` z `alg2_b_strategy` (STRATEGY CONTROLLER) przez `alg2_e_b_strategy_portfolio`.

**Wyjścia:**

- `create independent portfolio` → `alg2_b_portfolio_create` (Create independently named hypothesis branches) przez `alg2_e_b_strategy_portfolio_create`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PORTFOLIO
```

</details>

### HR-183 · `alg2_b_strategy_repair` — TARGETED_REPAIR

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19920, y=4440`
- Przyszłe ID komentarza: `alg2_hr_node_b_strategy_repair`

**Po ludzku:** Wykonuje krok „TARGETED_REPAIR” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `TARGETED_REPAIR` z `alg2_b_strategy` (STRATEGY CONTROLLER) przez `alg2_e_b_strategy_targeted_repair`.

**Wyjścia:**

- `create single isolated branch` → `alg2_b_branch_contract` (ISOLATED BRANCH CONTRACT) przez `alg2_e_b_strategy_repair_branch`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
TARGETED_REPAIR
```

</details>

### HR-184 · `alg2_b_portfolio_create` — Create independently named hypothesis branches

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19360, y=4690`
- Przyszłe ID komentarza: `alg2_hr_node_b_portfolio_create`

**Po ludzku:** Tworzy rzeczywiście różne, nazwane hipotezy z osobnym lineage, ograniczeniami, ryzykiem, budżetem i namespace.

**Wejścia:**

- `create independent portfolio` z `alg2_b_strategy_portfolio` (PORTFOLIO) przez `alg2_e_b_strategy_portfolio_create`.

**Wyjścia:**

- `classify differentiation` → `alg2_b_differentiation` (DIFFERENTIATION) przez `alg2_e_b_portfolio_diff`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
Create independently named hypothesis branches
independent/pre-reference lineage · exposure sets
positive/negative constraints · differentiation axes
risk/budget allocation · branch-local temp-ID namespaces
```

</details>

### HR-185 · `alg2_b_strategy_ask` — ASK

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20480, y=4690`
- Przyszłe ID komentarza: `alg2_hr_node_b_strategy_ask`

**Po ludzku:** Wykonuje krok „ASK” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ASK` z `alg2_b_strategy` (STRATEGY CONTROLLER) przez `alg2_e_b_strategy_ask`.

**Wyjścia:**

- `AWAITING_SELECTION` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_strategy_ask_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ASK
```

</details>

### HR-186 · `alg2_b_strategy_abstain` — ABSTAIN

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=21040, y=4690`
- Przyszłe ID komentarza: `alg2_hr_node_b_strategy_abstain`

**Po ludzku:** Wykonuje krok „ABSTAIN” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ABSTAIN` z `alg2_b_strategy` (STRATEGY CONTROLLER) przez `alg2_e_b_strategy_abstain`.

**Wyjścia:**

- `ABSTAINED` → `alg2_b_status_abstained` (ABSTAINED REQUEST) przez `alg2_e_b_strategy_abstain_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ABSTAIN
```

</details>

### HR-187 · `alg2_b_differentiation` — DIFFERENTIATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19360, y=5020`
- Przyszłe ID komentarza: `alg2_hr_node_b_differentiation`

**Po ludzku:** Sprawdza, czy portfolio zawiera odróżnialne kierunki zamiast kosmetycznych wariantów tej samej propozycji.

**Wejścia:**

- `classify differentiation` z `alg2_b_portfolio_create` (Create independently named hypothesis branches) przez `alg2_e_b_portfolio_diff`.

**Wyjścia:**

- `MANY_DIRECTIONS` → `alg2_b_branch_contract` (ISOLATED BRANCH CONTRACT) przez `alg2_e_b_diff_many`.
- `ONE_DIRECTION` → `alg2_b_branch_contract` (ISOLATED BRANCH CONTRACT) przez `alg2_e_b_diff_one`.
- `ZERO_DIFFERENTIATED` → `alg2_b_zero_differentiated` (ZERO recovery) przez `alg2_e_b_diff_zero`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DIFFERENTIATION
```

</details>

### HR-188 · `alg2_b_zero_differentiated` — ZERO recovery

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20520, y=5020`
- Przyszłe ID komentarza: `alg2_hr_node_b_zero_differentiated`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: ASK | DEGRADE_SINGLE_BRANCH | ABSTAIN. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `ZERO_DIFFERENTIATED` z `alg2_b_differentiation` (DIFFERENTIATION) przez `alg2_e_b_diff_zero`.

**Wyjścia:**

- `ABSTAIN` → `alg2_b_status_abstained` (ABSTAINED REQUEST) przez `alg2_e_b_zero_abstain`.
- `ASK` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_zero_ask`.
- `DEGRADE_SINGLE_BRANCH` → `alg2_b_branch_contract` (ISOLATED BRANCH CONTRACT) przez `alg2_e_b_zero_degrade`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ZERO recovery
```

</details>

### HR-189 · `alg2_b_branch_contract` — ISOLATED BRANCH CONTRACT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18720, y=5350`
- Przyszłe ID komentarza: `alg2_hr_node_b_branch_contract`

**Po ludzku:** Definiuje izolację gałęzi i zakazuje promowania provisional design systemu do formalnego źródła.

**Wejścia:**

- `create single isolated branch` z `alg2_b_strategy_direct` (DIRECT) przez `alg2_e_b_strategy_direct_branch`.
- `create single isolated branch` z `alg2_b_strategy_hier` (HIERARCHICAL) przez `alg2_e_b_strategy_hier_branch`.
- `create single isolated branch` z `alg2_b_strategy_repair` (TARGETED_REPAIR) przez `alg2_e_b_strategy_repair_branch`.
- `DEGRADE_SINGLE_BRANCH` z `alg2_b_zero_differentiated` (ZERO recovery) przez `alg2_e_b_zero_degrade`.
- `MANY_DIRECTIONS` z `alg2_b_differentiation` (DIFFERENTIATION) przez `alg2_e_b_diff_many`.
- `ONE_DIRECTION` z `alg2_b_differentiation` (DIFFERENTIATION) przez `alg2_e_b_diff_one`.

**Wyjścia:**

- `build branch-local plan` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_branch_plan`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ISOLATED BRANCH CONTRACT
CreativeContext + debt split + reference lineage
negative constraints; provisional greenfield DS only
no promotion/formalization; recombination only when authorized
```

</details>

### HR-190 · `alg2_b_plan_build` — BUILD HIERARCHICAL PlanGraph

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18720, y=5680`
- Przyszłe ID komentarza: `alg2_hr_node_b_plan_build`

**Po ludzku:** Buduje DAG pracy: operacje, zależności, grupy atomowe, walidatory, sets, koszty i checkpointy.

**Wejścia:**

- `BRANCH_REPAIR_ALLOWED` z `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_retry_repair`.
- `build branch-local plan` z `alg2_b_branch_contract` (ISOLATED BRANCH CONTRACT) przez `alg2_e_b_branch_plan`.
- `CONTEXT_REFRESH_ALLOWED` z `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_retry_context`.
- `new deterministic split plan` z `alg2_b_split` (split and replan) przez `alg2_e_b_split_plan`.
- `REPLAN_ALLOWED` z `alg2_b_plan_loop_budget` (PLAN LOOP BUDGET) przez `alg2_e_b_plan_loop_replan`.
- `REPLAN_ALLOWED` z `alg2_b_reservation_loop_budget` (RESERVATION LOOP BUDGET) przez `alg2_e_b_reservation_loop_replan`.
- `REPLAN_ALLOWED` z `alg2_b_collision_loop_budget` (COLLISION RECOVERY BUDGET) przez `alg2_e_b_collision_loop_replan`.
- `SPLIT_ALLOWED` z `alg2_b_plan_loop_budget` (PLAN LOOP BUDGET) przez `alg2_e_b_plan_loop_split`.
- `SPLIT_ALLOWED` z `alg2_b_reservation_loop_budget` (RESERVATION LOOP BUDGET) przez `alg2_e_b_reservation_loop_split`.

**Wyjścia:**

- `validate PlanGraph` → `alg2_b_plan_validate` (PLAN VALIDATION) przez `alg2_e_b_plan_validate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
BUILD HIERARCHICAL PlanGraph
WorkUnits + dependency DAG + atomic groups + validators
conservative readSet/writeSet/touchedClosure
resource/reference deps · latency/cost · checkpoints
```

</details>

### HR-191 · `alg2_b_plan_validate` — PLAN VALIDATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=6010`
- Przyszłe ID komentarza: `alg2_hr_node_b_plan_validate`

**Po ludzku:** Sprawdza plan pod kątem cykli, deadlocków, scope, niespełnialnych constraints i pustej pracy.

**Wejścia:**

- `validate PlanGraph` z `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_plan_validate`.

**Wyjścia:**

- `CYCLE` → `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_cycle`.
- `DEADLOCK` → `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_deadlock`.
- `EMPTY` → `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_empty`.
- `INVALID_SCOPE` → `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_invalid_scope`.
- `UNSATISFIABLE` → `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_unsatisfiable`.
- `VALID` → `alg2_b_plan_valid` (VALID PlanGraph) przez `alg2_e_b_plan_valid`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PLAN VALIDATION
```

</details>

### HR-192 · `alg2_b_plan_recovery` — Typed recovery

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18180, y=6310`
- Przyszłe ID komentarza: `alg2_hr_node_b_plan_recovery`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: REPLAN | SPLIT | DEGRADE | AWAIT | PARTIAL | FAILED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `CYCLE` z `alg2_b_plan_validate` (PLAN VALIDATION) przez `alg2_e_b_plan_cycle`.
- `DEADLOCK` z `alg2_b_plan_validate` (PLAN VALIDATION) przez `alg2_e_b_plan_deadlock`.
- `EMPTY` z `alg2_b_plan_validate` (PLAN VALIDATION) przez `alg2_e_b_plan_empty`.
- `EMPTY_WHILE_INCOMPLETE` z `alg2_b_ready_set` (READY-SET DECISION) przez `alg2_e_b_ready_empty_while_incomplete`.
- `INVALID_SCOPE` z `alg2_b_plan_validate` (PLAN VALIDATION) przez `alg2_e_b_plan_invalid_scope`.
- `REPLAN_REQUIRED` z `alg2_b_compiler_result` (COMPILER RESULT) przez `alg2_e_b_compiler_replan_required`.
- `UNSATISFIABLE` z `alg2_b_plan_validate` (PLAN VALIDATION) przez `alg2_e_b_plan_unsatisfiable`.

**Wyjścia:**

- `AWAIT` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_plan_recovery_await`.
- `DEGRADE` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_plan_recovery_degrade`.
- `FAILED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_plan_recovery_failed`.
- `PARTIAL` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_plan_recovery_partial`.
- `REPLAN` → `alg2_b_plan_loop_budget` (PLAN LOOP BUDGET) przez `alg2_e_b_plan_recovery_replan`.
- `SPLIT` → `alg2_b_plan_loop_budget` (PLAN LOOP BUDGET) przez `alg2_e_b_plan_recovery_split`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
Typed recovery
cycle/deadlock/scope/unsat/empty
```

</details>

### HR-193 · `alg2_b_plan_valid` — VALID PlanGraph

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19180, y=6310`
- Przyszłe ID komentarza: `alg2_hr_node_b_plan_valid`

**Po ludzku:** Wykonuje krok „VALID PlanGraph” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `VALID` z `alg2_b_plan_validate` (PLAN VALIDATION) przez `alg2_e_b_plan_valid`.

**Wyjścia:**

- `initialize scheduler` → `alg2_b_ready_set` (READY-SET DECISION) przez `alg2_e_b_plan_valid_ready`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VALID PlanGraph
deterministic plan/branch sequence
```

</details>

### HR-194 · `alg2_b_ready_set` — READY-SET DECISION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=6570`
- Przyszłe ID komentarza: `alg2_hr_node_b_ready_set`

**Po ludzku:** Wybiera deterministyczny zbiór work units gotowych do uruchomienia przy aktualnym backpressure i deadline.

**Wejścia:**

- `initialize scheduler` z `alg2_b_plan_valid` (VALID PlanGraph) przez `alg2_e_b_plan_valid_ready`.
- `RESTORE_ALLOWED` z `alg2_b_worker_recovery` (WORKER RECOVERY BUDGET) przez `alg2_e_b_worker_restore`.

**Wyjścia:**

- `COMPLETE` → `alg2_b_branch_complete` (branch complete candidate) przez `alg2_e_b_ready_complete`.
- `EMPTY_WHILE_INCOMPLETE` → `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_ready_empty_while_incomplete`.
- `PAUSED_OR_CANCELLED` → `alg2_b_paused` (pause/cancel checkpoint) przez `alg2_e_b_ready_paused_or_cancelled`.
- `READY_NONEMPTY` → `alg2_b_reservation` (ATOMIC RESERVATION) przez `alg2_e_b_ready_ready_nonempty`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
READY-SET DECISION
dependency order · deterministic ready ordering
backpressure · cap · deadline · lease
```

</details>

### HR-195 · `alg2_b_plan_loop_budget` — PLAN LOOP BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18180, y=6580`
- Przyszłe ID komentarza: `alg2_hr_node_b_plan_loop_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: REPLAN_ALLOWED | SPLIT_ALLOWED | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `REPLAN` z `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_recovery_replan`.
- `SPLIT` z `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_recovery_split`.
- `SPLIT; new branch requires bounded full B recheck` z `alg2_b_recombine` (AUTHORIZED RECOMBINATION) przez `alg2_e_b_recombine_plan`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_plan_loop_exhausted`.
- `REPLAN_ALLOWED` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_plan_loop_replan`.
- `SPLIT_ALLOWED` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_plan_loop_split`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PLAN LOOP BUDGET
mode + counter/max + global deadline + typed exhaustion
```

</details>

### HR-196 · `alg2_b_branch_complete` — branch complete candidate

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18180, y=6900`
- Przyszłe ID komentarza: `alg2_hr_node_b_branch_complete`

**Po ludzku:** Wykonuje krok „branch complete candidate” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ACK semantic checkpoint; branch unit complete` z `alg2_b_durable_ack` (advance durable ACK) przez `alg2_e_b_ack_ready`.
- `COMPLETE` z `alg2_b_ready_set` (READY-SET DECISION) przez `alg2_e_b_ready_complete`.

**Wyjścia:**

- `settle reservation` → `alg2_b_cost_settle` (COST LEDGER) przez `alg2_e_b_branch_cost`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
branch complete candidate
last valid checkpoint retained
```

</details>

### HR-197 · `alg2_b_reservation` — ATOMIC RESERVATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=6900`
- Przyszłe ID komentarza: `alg2_hr_node_b_reservation`

**Po ludzku:** Atomowo rezerwuje koszt, przewidywany footprint gałęzi i worker capacity. Bez rezerwacji nie ma dispatchu.

**Wejścia:**

- `READY_NONEMPTY` z `alg2_b_ready_set` (READY-SET DECISION) przez `alg2_e_b_ready_ready_nonempty`.

**Wyjścia:**

- `AWAIT` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_reservation_await`.
- `DEGRADE` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_reservation_degrade`.
- `FAILED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_reservation_failed`.
- `PARTIAL` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_reservation_partial`.
- `REPLAN` → `alg2_b_reservation_loop_budget` (RESERVATION LOOP BUDGET) przez `alg2_e_b_reservation_replan`.
- `RESERVED` → `alg2_b_circuit` (PROVIDER / VALIDATOR CIRCUIT) przez `alg2_e_b_reservation_reserved`.
- `SPLIT` → `alg2_b_reservation_loop_budget` (RESERVATION LOOP BUDGET) przez `alg2_e_b_reservation_split`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ATOMIC RESERVATION
global cost + branch predicted footprint + worker capacity
no reservation => no dispatch
```

</details>

### HR-198 · `alg2_b_paused` — pause/cancel checkpoint

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20420, y=6900`
- Przyszłe ID komentarza: `alg2_hr_node_b_paused`

**Po ludzku:** Wykonuje krok „pause/cancel checkpoint” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `PAUSED_OR_CANCELLED` z `alg2_b_ready_set` (READY-SET DECISION) przez `alg2_e_b_ready_paused_or_cancelled`.

**Wyjścia:**

- `AWAITING_SELECTION` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_paused_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
pause/cancel checkpoint
no new dispatch
```

</details>

### HR-199 · `alg2_b_circuit` — PROVIDER / VALIDATOR CIRCUIT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=7220`
- Przyszłe ID komentarza: `alg2_hr_node_b_circuit`

**Po ludzku:** Chroni przed ciągłym wysyłaniem do niesprawnego providera lub walidatora i steruje half-open próbą.

**Wejścia:**

- `RESERVED` z `alg2_b_reservation` (ATOMIC RESERVATION) przez `alg2_e_b_reservation_reserved`.
- `RETRY_ALLOWED` z `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_retry_retry`.

**Wyjścia:**

- `CLOSED` → `alg2_b_egress` (PROVIDER EGRESS — immediately before dispatch) przez `alg2_e_b_circuit_closed`.
- `HALF_OPEN` → `alg2_b_egress` (PROVIDER EGRESS — immediately before dispatch) przez `alg2_e_b_circuit_half_open`.
- `OPEN` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_circuit_open`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PROVIDER / VALIDATOR CIRCUIT
closed · open · half-open
```

</details>

### HR-200 · `alg2_b_reservation_loop_budget` — RESERVATION LOOP BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20420, y=7220`
- Przyszłe ID komentarza: `alg2_hr_node_b_reservation_loop_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: REPLAN_ALLOWED | SPLIT_ALLOWED | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `REPLAN` z `alg2_b_reservation` (ATOMIC RESERVATION) przez `alg2_e_b_reservation_replan`.
- `SPLIT` z `alg2_b_reservation` (ATOMIC RESERVATION) przez `alg2_e_b_reservation_split`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_reservation_loop_exhausted`.
- `REPLAN_ALLOWED` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_reservation_loop_replan`.
- `SPLIT_ALLOWED` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_reservation_loop_split`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RESERVATION LOOP BUDGET
mode + counter/max + global deadline + typed exhaustion
```

</details>

### HR-201 · `alg2_b_remote_coverage` — REMOTE DECISION-CRITICAL COVERAGE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18380, y=7520`
- Przyszłe ID komentarza: `alg2_hr_node_b_remote_coverage`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: COMPLETE | EQUIVALENT_LOCAL_TYPED_EXTRACTION | MISSING_DECISION_CRITICAL. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `ALLOWED` z `alg2_b_egress` (PROVIDER EGRESS — immediately before dispatch) przez `alg2_e_b_egress_allowed`.

**Wyjścia:**

- `COMPLETE` → `alg2_b_provider_dispatch` (REMOTE PROVIDER DISPATCH) przez `alg2_e_b_remote_coverage_complete`.
- `EQUIVALENT_LOCAL_TYPED_EXTRACTION` → `alg2_b_provider_dispatch` (REMOTE PROVIDER DISPATCH) przez `alg2_e_b_remote_coverage_equivalent`.
- `MISSING_DECISION_CRITICAL` → `alg2_b_remote_missing_policy` (REMOTE MISSING DECISION-CRITICAL POLICY) przez `alg2_e_b_remote_coverage_missing`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REMOTE DECISION-CRITICAL COVERAGE
route=REMOTE retained · structural field-by-field proof
```

</details>

### HR-202 · `alg2_b_egress` — PROVIDER EGRESS — immediately before dispatch

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=7520`
- Przyszłe ID komentarza: `alg2_hr_node_b_egress`

**Po ludzku:** Ostatnia pełna kontrola danych przed zewnętrznym providerem: ACL, injection, sekrety, licencja, residency, capability, limity i hash audytowy.

**Wejścia:**

- `CLOSED` z `alg2_b_circuit` (PROVIDER / VALIDATOR CIRCUIT) przez `alg2_e_b_circuit_closed`.
- `CLOSED_OR_HALF_OPEN` z `alg2_b_fallback_route_check` (FALLBACK CIRCUIT + DATA-ROUTE RECHECK) przez `alg2_e_b_fallback_route_allowed`.
- `HALF_OPEN` z `alg2_b_circuit` (PROVIDER / VALIDATOR CIRCUIT) przez `alg2_e_b_circuit_half_open`.

**Wyjścia:**

- `ABSTAINED` → `alg2_b_status_abstained` (ABSTAINED REQUEST) przez `alg2_e_b_egress_abstained`.
- `ALLOWED` → `alg2_b_remote_coverage` (REMOTE DECISION-CRITICAL COVERAGE) przez `alg2_e_b_egress_allowed`.
- `AWAITING_EXPANSION_APPROVAL` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_egress_await`.
- `DENIED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_egress_denied`.
- `LOCAL_ONLY` → `alg2_b_local_coverage` (LOCAL DECISION-CRITICAL COVERAGE) przez `alg2_e_b_egress_local`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PROVIDER EGRESS — immediately before dispatch
1 tenant/grant/ACL least privilege
2 data/instruction separation + injection isolation
3 secrets/PII redaction/tokenization
4 licence/owner/purpose/doNotCopy/transform/scope
5 capability/residency/retention/data-route
6 asset/reference transform + allowed purpose
7 payload/depth/asset/token limits
8 final content hash + audit; no critical silent drop
```

</details>

### HR-203 · `alg2_b_local_coverage` — LOCAL DECISION-CRITICAL COVERAGE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20720, y=7520`
- Przyszłe ID komentarza: `alg2_hr_node_b_local_coverage`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: COMPLETE | EQUIVALENT_LOCAL_TYPED_EXTRACTION | MISSING_DECISION_CRITICAL. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `LOCAL_ONLY` z `alg2_b_egress` (PROVIDER EGRESS — immediately before dispatch) przez `alg2_e_b_egress_local`.

**Wyjścia:**

- `COMPLETE` → `alg2_b_local_dispatch` (COMPATIBLE LOCAL ROUTE) przez `alg2_e_b_local_coverage_complete`.
- `EQUIVALENT_LOCAL_TYPED_EXTRACTION` → `alg2_b_local_dispatch` (COMPATIBLE LOCAL ROUTE) przez `alg2_e_b_local_coverage_equivalent`.
- `MISSING_DECISION_CRITICAL` → `alg2_b_local_missing_policy` (LOCAL MISSING DECISION-CRITICAL POLICY) przez `alg2_e_b_local_coverage_missing`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
LOCAL DECISION-CRITICAL COVERAGE
route=LOCAL retained · structural field-by-field proof
```

</details>

### HR-204 · `alg2_b_provider_dispatch` — REMOTE PROVIDER DISPATCH

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18380, y=7980`
- Przyszłe ID komentarza: `alg2_hr_node_b_provider_dispatch`

**Po ludzku:** Wysyła autoryzowany WorkUnit do zdalnego providera z lease, rezerwacją i idempotency key.

**Wejścia:**

- `COMPLETE` z `alg2_b_remote_coverage` (REMOTE DECISION-CRITICAL COVERAGE) przez `alg2_e_b_remote_coverage_complete`.
- `EQUIVALENT_LOCAL_TYPED_EXTRACTION` z `alg2_b_remote_coverage` (REMOTE DECISION-CRITICAL COVERAGE) przez `alg2_e_b_remote_coverage_equivalent`.

**Wyjścia:**

- `framed bytes` → `alg2_b_frame_state` (FRAME STATE) przez `alg2_e_b_remote_frame`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REMOTE PROVIDER DISPATCH
reserved WorkUnit + worker lease + idempotency key
typed/versioned framed protocol
```

</details>

### HR-205 · `alg2_b_remote_missing_policy` — REMOTE MISSING DECISION-CRITICAL POLICY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19600, y=7980`
- Przyszłe ID komentarza: `alg2_hr_node_b_remote_missing_policy`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AWAITING_EXPANSION_APPROVAL | DENIED | ABSTAINED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `MISSING_DECISION_CRITICAL` z `alg2_b_remote_coverage` (REMOTE DECISION-CRITICAL COVERAGE) przez `alg2_e_b_remote_coverage_missing`.

**Wyjścia:**

- `ABSTAINED` → `alg2_b_status_abstained` (ABSTAINED REQUEST) przez `alg2_e_b_remote_missing_abstained`.
- `AWAITING_EXPANSION_APPROVAL` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_remote_missing_await`.
- `DENIED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_remote_missing_denied`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REMOTE MISSING DECISION-CRITICAL POLICY
never dispatch with silent loss
```

</details>

### HR-206 · `alg2_b_local_dispatch` — COMPATIBLE LOCAL ROUTE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20720, y=7980`
- Przyszłe ID komentarza: `alg2_hr_node_b_local_dispatch`

**Po ludzku:** Uruchamia kompatybilną lokalną ścieżkę po tych samych kontrolach polityki i pokrycia.

**Wejścia:**

- `COMPLETE` z `alg2_b_local_coverage` (LOCAL DECISION-CRITICAL COVERAGE) przez `alg2_e_b_local_coverage_complete`.
- `EQUIVALENT_LOCAL_TYPED_EXTRACTION` z `alg2_b_local_coverage` (LOCAL DECISION-CRITICAL COVERAGE) przez `alg2_e_b_local_coverage_equivalent`.

**Wyjścia:**

- `framed local result` → `alg2_b_frame_state` (FRAME STATE) przez `alg2_e_b_local_frame`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
COMPATIBLE LOCAL ROUTE
after the same policy gate
```

</details>

### HR-207 · `alg2_b_local_missing_policy` — LOCAL MISSING DECISION-CRITICAL POLICY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=21620, y=7980`
- Przyszłe ID komentarza: `alg2_hr_node_b_local_missing_policy`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AWAITING_EXPANSION_APPROVAL | DENIED | ABSTAINED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `MISSING_DECISION_CRITICAL` z `alg2_b_local_coverage` (LOCAL DECISION-CRITICAL COVERAGE) przez `alg2_e_b_local_coverage_missing`.

**Wyjścia:**

- `ABSTAINED` → `alg2_b_status_abstained` (ABSTAINED REQUEST) przez `alg2_e_b_local_missing_abstained`.
- `AWAITING_EXPANSION_APPROVAL` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_local_missing_await`.
- `DENIED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_local_missing_denied`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
LOCAL MISSING DECISION-CRITICAL POLICY
never dispatch with silent loss
```

</details>

### HR-208 · `alg2_b_frame_state` — FRAME STATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=8300`
- Przyszłe ID komentarza: `alg2_hr_node_b_frame_state`

**Po ludzku:** Definiuje typed JSON envelope dla streamu. Zwarty JSX-like subtree jest tylko danymi wewnątrz dozwolonej operacji.

**Wejścia:**

- `framed bytes` z `alg2_b_provider_dispatch` (REMOTE PROVIDER DISPATCH) przez `alg2_e_b_remote_frame`.
- `framed local result` z `alg2_b_local_dispatch` (COMPATIBLE LOCAL ROUTE) przez `alg2_e_b_local_frame`.
- `next frame; bounded; before deadline` z `alg2_b_reassembly` (bounded reassembly / quarantine) przez `alg2_e_b_reassembly_frame`.

**Wyjścia:**

- `BEGIN` → `alg2_b_reassembly` (bounded reassembly / quarantine) przez `alg2_e_b_frame_begin`.
- `COMPLETE` → `alg2_b_sequence` (SEQUENCE / REASSEMBLY) przez `alg2_e_b_frame_complete`.
- `DELTA` → `alg2_b_reassembly` (bounded reassembly / quarantine) przez `alg2_e_b_frame_delta`.
- `ERROR` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_frame_error`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FRAME STATE
typed JSON outer envelope
JSX-like only inside InsertSubtree.payload; no code execution
```

</details>

### HR-209 · `alg2_b_reassembly` — bounded reassembly / quarantine

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18180, y=8640`
- Przyszłe ID komentarza: `alg2_hr_node_b_reassembly`

**Po ludzku:** Składa fragmenty według sequence, hashy i limitów; niekompletne lub błędne dane trafiają do kwarantanny.

**Wejścia:**

- `BEGIN` z `alg2_b_frame_state` (FRAME STATE) przez `alg2_e_b_frame_begin`.
- `DELTA` z `alg2_b_frame_state` (FRAME STATE) przez `alg2_e_b_frame_delta`.

**Wyjścia:**

- `next frame; bounded; before deadline` → `alg2_b_frame_state` (FRAME STATE) przez `alg2_e_b_reassembly_frame`.
- `reassembly exhausted; deadline/window exceeded` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_reassembly_exhausted`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
bounded reassembly / quarantine
schemaVersion + fences + frame/op IDs + hashes
namespace + preconditions + deps + payload hash + sequence + limits
```

</details>

### HR-210 · `alg2_b_sequence` — SEQUENCE / REASSEMBLY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=8640`
- Przyszłe ID komentarza: `alg2_hr_node_b_sequence`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: IN_ORDER | DUPLICATE | GAP_BUFFERED | GAP_OVERFLOW | MALFORMED | OVERSIZE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `COMPLETE` z `alg2_b_frame_state` (FRAME STATE) przez `alg2_e_b_frame_complete`.

**Wyjścia:**

- `DUPLICATE` → `alg2_b_durable_ack` (advance durable ACK) przez `alg2_e_b_sequence_duplicate`.
- `GAP_BUFFERED` → `alg2_b_gap_buffer` (bounded gap buffer) przez `alg2_e_b_sequence_gap`.
- `GAP_OVERFLOW` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_sequence_overflow`.
- `IN_ORDER` → `alg2_b_complete_fence` (COMPLETE-FRAME FENCE) przez `alg2_e_b_sequence_in_order`.
- `MALFORMED` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_sequence_malformed`.
- `OVERSIZE` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_sequence_oversize`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SEQUENCE / REASSEMBLY
```

</details>

### HR-211 · `alg2_b_gap_buffer` — bounded gap buffer

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20420, y=8640`
- Przyszłe ID komentarza: `alg2_hr_node_b_gap_buffer`

**Po ludzku:** Wykonuje krok „bounded gap buffer” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `GAP` z `alg2_b_complete_fence` (COMPLETE-FRAME FENCE) przez `alg2_e_b_fence_gap`.
- `GAP_BUFFERED` z `alg2_b_sequence` (SEQUENCE / REASSEMBLY) przez `alg2_e_b_sequence_gap`.

**Wyjścia:**

- `gap unresolved; await bounded replay or reconnect` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_gap_replay`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
bounded gap buffer
gap timer/window + replay request
```

</details>

### HR-212 · `alg2_b_complete_fence` — COMPLETE-FRAME FENCE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=8940`
- Przyszłe ID komentarza: `alg2_hr_node_b_complete_fence`

**Po ludzku:** Przepuszcza do kompilatora tylko kompletną ramkę z aktualnym run/revision/epoch/base/context fence.

**Wejścia:**

- `IN_ORDER` z `alg2_b_sequence` (SEQUENCE / REASSEMBLY) przez `alg2_e_b_sequence_in_order`.

**Wyjścia:**

- `CURRENT` → `alg2_b_envelope_gate` (STRICT ENVELOPE VALIDATION) przez `alg2_e_b_fence_current`.
- `DUPLICATE` → `alg2_b_durable_ack` (advance durable ACK) przez `alg2_e_b_fence_duplicate`.
- `GAP` → `alg2_b_gap_buffer` (bounded gap buffer) przez `alg2_e_b_fence_gap`.
- `MALFORMED` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_fence_malformed`.
- `OVERSIZE` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_fence_oversize`.
- `STALE` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_fence_stale`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
COMPLETE-FRAME FENCE
only CURRENT may validate/compile
```

</details>

### HR-213 · `alg2_b_frame_quarantine` — buffer/quarantine/replay/retry/fail

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20420, y=8940`
- Przyszłe ID komentarza: `alg2_hr_node_b_frame_quarantine`

**Po ludzku:** Wykonuje krok „buffer/quarantine/replay/retry/fail” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `MALFORMED` z `alg2_b_sequence` (SEQUENCE / REASSEMBLY) przez `alg2_e_b_sequence_malformed`.
- `MALFORMED` z `alg2_b_complete_fence` (COMPLETE-FRAME FENCE) przez `alg2_e_b_fence_malformed`.
- `MALFORMED` z `alg2_b_envelope_gate` (STRICT ENVELOPE VALIDATION) przez `alg2_e_b_envelope_malformed`.
- `OVERSIZE` z `alg2_b_sequence` (SEQUENCE / REASSEMBLY) przez `alg2_e_b_sequence_oversize`.
- `OVERSIZE` z `alg2_b_complete_fence` (COMPLETE-FRAME FENCE) przez `alg2_e_b_fence_oversize`.
- `PARTIAL` z `alg2_b_envelope_gate` (STRICT ENVELOPE VALIDATION) przez `alg2_e_b_envelope_partial`.
- `QUARANTINED` z `alg2_b_compiler_result` (COMPILER RESULT) przez `alg2_e_b_compiler_quarantined`.
- `STALE` z `alg2_b_complete_fence` (COMPLETE-FRAME FENCE) przez `alg2_e_b_fence_stale`.
- `UNKNOWN_FIELD` z `alg2_b_envelope_gate` (STRICT ENVELOPE VALIDATION) przez `alg2_e_b_envelope_unknown`.

**Wyjścia:**

- `typed frame/schema failure` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_frame_quarantine_error`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
buffer/quarantine/replay/retry/fail
never draft mutation
```

</details>

### HR-214 · `alg2_b_envelope_gate` — STRICT ENVELOPE VALIDATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=9240`
- Przyszłe ID komentarza: `alg2_hr_node_b_envelope_gate`

**Po ludzku:** Waliduje schemaVersion, canonical serialization, payload hash i odrzuca nieznane pola.

**Wejścia:**

- `CURRENT` z `alg2_b_complete_fence` (COMPLETE-FRAME FENCE) przez `alg2_e_b_fence_current`.

**Wyjścia:**

- `MALFORMED` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_envelope_malformed`.
- `PARTIAL` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_envelope_partial`.
- `STRICT_VALID` → `alg2_b_compile_migrate` (ISOLATED schema-version migration) przez `alg2_e_b_envelope_valid`.
- `UNKNOWN_FIELD` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_envelope_unknown`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
STRICT ENVELOPE VALIDATION
canonical payload hash + unknown-field rejection
```

</details>

### HR-215 · `alg2_b_compile_migrate` — ISOLATED schema-version migration

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18820, y=9540`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_migrate`

**Po ludzku:** Migruje starszy wspierany schemat na kopii, nigdy przez częściową interpretację w locie.

**Wejścia:**

- `STRICT_VALID` z `alg2_b_envelope_gate` (STRICT ENVELOPE VALIDATION) przez `alg2_e_b_envelope_valid`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_parse` (canonical parse/serialization; reject unknown fields) przez `alg2_e_b_compile_0_1`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ISOLATED schema-version migration
```

</details>

### HR-216 · `alg2_b_compile_parse` — canonical parse/serialization; reject unknown fields

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19980, y=9540`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_parse`

**Po ludzku:** Parsuje kanonicznie i odrzuca dowolne pole lub konstrukcję spoza języka IR.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_migrate` (ISOLATED schema-version migration) przez `alg2_e_b_compile_0_1`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_ids` (deterministic clientTempId -> stable draft ID) przez `alg2_e_b_compile_1_2`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
canonical parse/serialization; reject unknown fields
```

</details>

### HR-217 · `alg2_b_compile_ids` — deterministic clientTempId -> stable draft ID

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18820, y=9790`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_ids`

**Po ludzku:** Zamienia clientTempId na stabilne ID tylko w namespace danego runu, branchu i frame'u.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_parse` (canonical parse/serialization; reject unknown fields) przez `alg2_e_b_compile_1_2`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_ast` (typed DesignAST construction) przez `alg2_e_b_compile_2_3`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
deterministic clientTempId -> stable draft ID
scoped run/branch/frame
```

</details>

### HR-218 · `alg2_b_compile_ast` — typed DesignAST construction

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19980, y=9790`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_ast`

**Po ludzku:** Buduje typed DesignAST; payload podobny do JSX nie jest kodem i nie może wykonać JavaScriptu.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_ids` (deterministic clientTempId -> stable draft ID) przez `alg2_e_b_compile_2_3`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_targets` (stable target/selector resolution) przez `alg2_e_b_compile_3_4`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
typed DesignAST construction
no arbitrary JSX/code runtime
```

</details>

### HR-219 · `alg2_b_compile_targets` — stable target/selector resolution

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18820, y=10040`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_targets`

**Po ludzku:** Rozwiązuje target po stabilnych selektorach i jawnie obsługuje ZERO, ONE oraz MANY matches.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_ast` (typed DesignAST construction) przez `alg2_e_b_compile_3_4`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_contracts` (component · variant · slot · token) przez `alg2_e_b_compile_4_5`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
stable target/selector resolution
ZERO | ONE | MANY handling
```

</details>

### HR-220 · `alg2_b_compile_contracts` — component · variant · slot · token

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19980, y=10040`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_contracts`

**Po ludzku:** Sprawdza komponenty, warianty, sloty, tokeny i protected scope przed utworzeniem operacji.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_targets` (stable target/selector resolution) przez `alg2_e_b_compile_4_5`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_identity` (identity transitions + anti-laundering rules) przez `alg2_e_b_compile_5_6`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
component · variant · slot · token
protected-scope contracts
```

</details>

### HR-221 · `alg2_b_compile_identity` — identity transitions + anti-laundering rules

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18820, y=10290`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_identity`

**Po ludzku:** Pilnuje dozwolonych zmian identity i blokuje przemianowanie lub kopiowanie użyte do ominięcia polityki.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_contracts` (component · variant · slot · token) przez `alg2_e_b_compile_5_6`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_sets` (exact readSet/writeSet/touchedClosure) przez `alg2_e_b_compile_6_7`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
identity transitions + anti-laundering rules
```

</details>

### HR-222 · `alg2_b_compile_sets` — exact readSet/writeSet/touchedClosure

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19980, y=10290`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_sets`

**Po ludzku:** Wylicza dokładne readSet, writeSet i touchedClosure, które później chronią przed konfliktem i ukrytym wpływem.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_identity` (identity transitions + anti-laundering rules) przez `alg2_e_b_compile_6_7`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_constraints` (collision + constraint detection) przez `alg2_e_b_compile_7_8`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
exact readSet/writeSet/touchedClosure
```

</details>

### HR-223 · `alg2_b_compile_constraints` — collision + constraint detection

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18820, y=10540`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_constraints`

**Po ludzku:** Wykrywa kolizje i niespełnialne constraints zanim patch dotknie draftu.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_sets` (exact readSet/writeSet/touchedClosure) przez `alg2_e_b_compile_7_8`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_ops` (primitive operation DAG + dependencies) przez `alg2_e_b_compile_8_9`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
collision + constraint detection
```

</details>

### HR-224 · `alg2_b_compile_ops` — primitive operation DAG + dependencies

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19980, y=10540`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_ops`

**Po ludzku:** Kompiluje opis designu do dozwolonych prymitywnych operacji oraz ich DAG zależności.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_constraints` (collision + constraint detection) przez `alg2_e_b_compile_8_9`.

**Wyjścia:**

- `deterministic compile stage complete` → `alg2_b_compile_finalize` (atomic groups + inverse/reversibility) przez `alg2_e_b_compile_9_10`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
primitive operation DAG + dependencies
```

</details>

### HR-225 · `alg2_b_compile_finalize` — atomic groups + inverse/reversibility

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18820, y=10790`
- Przyszłe ID komentarza: `alg2_hr_node_b_compile_finalize`

**Po ludzku:** Buduje atomic groups, opis odwracalności, plan walidacji i kanoniczny patch hash.

**Wejścia:**

- `deterministic compile stage complete` z `alg2_b_compile_ops` (primitive operation DAG + dependencies) przez `alg2_e_b_compile_9_10`.

**Wyjścia:**

- `emit exact compiler result` → `alg2_b_compiler_result` (COMPILER RESULT) przez `alg2_e_b_compile_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
atomic groups + inverse/reversibility
validator plan + canonical patch hash
```

</details>

### HR-226 · `alg2_b_compiler_result` — COMPILER RESULT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=11040`
- Przyszłe ID komentarza: `alg2_hr_node_b_compiler_result`

**Po ludzku:** Zwraca pełny poprawny patch albo zero operacji; partial, malformed i unknown nie są wykonywane best-effort.

**Wejścia:**

- `emit exact compiler result` z `alg2_b_compile_finalize` (atomic groups + inverse/reversibility) przez `alg2_e_b_compile_result`.

**Wyjścia:**

- `ACCEPTED` → `alg2_b_collision` (EXACT-SET COLLISION) przez `alg2_e_b_compiler_accepted`.
- `BUFFERED` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_compiler_buffered`.
- `FAILED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_compiler_failed`.
- `QUARANTINED` → `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_compiler_quarantined`.
- `REPLAN_REQUIRED` → `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_compiler_replan_required`.
- `RETRYABLE` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_compiler_retryable`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
COMPILER RESULT
unknown/malformed/partial => zero ops
```

</details>

### HR-227 · `alg2_b_collision` — EXACT-SET COLLISION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=11350`
- Przyszłe ID komentarza: `alg2_hr_node_b_collision`

**Po ludzku:** Porównuje dokładne sets z każdą aktywną i zapisaną grupą według deklarowanej kolejności, nie czasu przyjścia.

**Wejścia:**

- `ACCEPTED` z `alg2_b_compiler_result` (COMPILER RESULT) przez `alg2_e_b_compiler_accepted`.
- `RECHECK_ALLOWED` z `alg2_b_serialize` (SERIALIZE BUDGET) przez `alg2_e_b_serialize_recheck`.

**Wyjścia:**

- `CONFLICT` → `alg2_b_status_conflict` (CONFLICT REQUEST) przez `alg2_e_b_collision_conflict`.
- `DISJOINT` → `alg2_b_apply` (ATOMIC BRANCH MVCC/CAS APPLY) przez `alg2_e_b_collision_disjoint`.
- `REPLAN` → `alg2_b_collision_loop_budget` (COLLISION RECOVERY BUDGET) przez `alg2_e_b_collision_replan`.
- `SERIALIZE` → `alg2_b_serialize` (SERIALIZE BUDGET) przez `alg2_e_b_collision_serialize`.
- `SPLIT` → `alg2_b_collision_loop_budget` (COLLISION RECOVERY BUDGET) przez `alg2_e_b_collision_split`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EXACT-SET COLLISION
compare every in-flight + committed branch batch
deterministic declared order; never arrival-time/LWW
```

</details>

### HR-228 · `alg2_b_collision_loop_budget` — COLLISION RECOVERY BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20720, y=11350`
- Przyszłe ID komentarza: `alg2_hr_node_b_collision_loop_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: SPLIT_ALLOWED | REPLAN_ALLOWED | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `REPLAN` z `alg2_b_collision` (EXACT-SET COLLISION) przez `alg2_e_b_collision_replan`.
- `SPLIT` z `alg2_b_collision` (EXACT-SET COLLISION) przez `alg2_e_b_collision_split`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_collision_loop_exhausted`.
- `REPLAN_ALLOWED` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_collision_loop_replan`.
- `SPLIT_ALLOWED` → `alg2_b_split` (split and replan) przez `alg2_e_b_collision_loop_split`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
COLLISION RECOVERY BUDGET
mode + counter/max + global deadline + typed exhaustion
```

</details>

### HR-229 · `alg2_b_serialize` — SERIALIZE BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18180, y=11690`
- Przyszłe ID komentarza: `alg2_hr_node_b_serialize`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: RECHECK_ALLOWED | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `SERIALIZE` z `alg2_b_collision` (EXACT-SET COLLISION) przez `alg2_e_b_collision_serialize`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_b_status_conflict` (CONFLICT REQUEST) przez `alg2_e_b_serialize_exhausted`.
- `RECHECK_ALLOWED` → `alg2_b_collision` (EXACT-SET COLLISION) przez `alg2_e_b_serialize_recheck`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SERIALIZE BUDGET
serializeCount/max + global deadline
deterministic declared plan/branch order
```

</details>

### HR-230 · `alg2_b_split` — split and replan

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19020, y=11690`
- Przyszłe ID komentarza: `alg2_hr_node_b_split`

**Po ludzku:** Wykonuje krok „split and replan” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `SPLIT_ALLOWED` z `alg2_b_collision_loop_budget` (COLLISION RECOVERY BUDGET) przez `alg2_e_b_collision_loop_split`.

**Wyjścia:**

- `new deterministic split plan` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_split_plan`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
split and replan
```

</details>

### HR-231 · `alg2_b_apply` — ATOMIC BRANCH MVCC/CAS APPLY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19820, y=11690`
- Przyszłe ID komentarza: `alg2_hr_node_b_apply`

**Po ludzku:** Atomowo stosuje grupę operacji do branch draftu przez MVCC/CAS. Nie zmienia canonical design.

**Wejścia:**

- `DISJOINT` z `alg2_b_collision` (EXACT-SET COLLISION) przez `alg2_e_b_collision_disjoint`.

**Wyjścia:**

- `APPLIED` → `alg2_b_apply_join` (ATOMIC-GROUP APPLY BARRIER) przez `alg2_e_b_apply_applied`.
- `IDEMPOTENT_HIT` → `alg2_b_apply_join` (ATOMIC-GROUP APPLY BARRIER) przez `alg2_e_b_apply_idempotent`.
- `PRECONDITION_FAILED` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_apply_precondition`.
- `REJECTED` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_apply_rejected`.
- `TRANSIENT_UNKNOWN` → `alg2_b_reconcile` (TRANSIENT_UNKNOWN) przez `alg2_e_b_apply_transient`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ATOMIC BRANCH MVCC/CAS APPLY
exact base/checkpoint hash + all preconditions
```

</details>

### HR-232 · `alg2_b_reconcile` — TRANSIENT_UNKNOWN

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20720, y=11690`
- Przyszłe ID komentarza: `alg2_hr_node_b_reconcile`

**Po ludzku:** Po nieznanym wyniku apply sprawdza ten sam idempotency key przed jakąkolwiek kolejną próbą.

**Wejścia:**

- `TRANSIENT_UNKNOWN` z `alg2_b_apply` (ATOMIC BRANCH MVCC/CAS APPLY) przez `alg2_e_b_apply_transient`.

**Wyjścia:**

- `lookup exact idempotency key` → `alg2_b_reconcile_gate` (RECONCILIATION) przez `alg2_e_b_reconcile_gate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
TRANSIENT_UNKNOWN
branch-local idempotency lookup + reconciliation
before any retry
```

</details>

### HR-233 · `alg2_b_apply_join` — ATOMIC-GROUP APPLY BARRIER

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19500, y=12010`
- Przyszłe ID komentarza: `alg2_hr_node_b_apply_join`

**Po ludzku:** Czeka na wszystkie elementy wymaganej grupy atomowej; brak jednego elementu nie pozwala zwolnić dependents.

**Wejścia:**

- `APPLIED` z `alg2_b_apply` (ATOMIC BRANCH MVCC/CAS APPLY) przez `alg2_e_b_apply_applied`.
- `FOUND_APPLIED` z `alg2_b_reconcile_gate` (RECONCILIATION) przez `alg2_e_b_reconcile_found_applied`.
- `IDEMPOTENT_HIT` z `alg2_b_apply` (ATOMIC BRANCH MVCC/CAS APPLY) przez `alg2_e_b_apply_idempotent`.

**Wyjścia:**

- `all required atomic members complete` → `alg2_b_group_validation` (REQUIRED GROUP VALIDATION) przez `alg2_e_b_join_validate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ATOMIC-GROUP APPLY BARRIER
all required members complete
```

</details>

### HR-234 · `alg2_b_reconcile_gate` — RECONCILIATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20720, y=12010`
- Przyszłe ID komentarza: `alg2_hr_node_b_reconcile_gate`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: FOUND_APPLIED | NOT_FOUND_SAFE_TO_RETRY | INDETERMINATE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `lookup exact idempotency key` z `alg2_b_reconcile` (TRANSIENT_UNKNOWN) przez `alg2_e_b_reconcile_gate`.

**Wyjścia:**

- `FOUND_APPLIED` → `alg2_b_apply_join` (ATOMIC-GROUP APPLY BARRIER) przez `alg2_e_b_reconcile_found_applied`.
- `INDETERMINATE` → `alg2_b_status_conflict` (CONFLICT REQUEST) przez `alg2_e_b_reconcile_indeterminate`.
- `NOT_FOUND_SAFE_TO_RETRY` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_reconcile_not_found_safe_to_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RECONCILIATION
```

</details>

### HR-235 · `alg2_b_group_validation` — REQUIRED GROUP VALIDATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19500, y=12300`
- Przyszłe ID komentarza: `alg2_hr_node_b_group_validation`

**Po ludzku:** Wymagane walidatory grupy muszą dać PASS. FAIL, ERROR lub UNKNOWN zatrzymują release.

**Wejścia:**

- `all required atomic members complete` z `alg2_b_apply_join` (ATOMIC-GROUP APPLY BARRIER) przez `alg2_e_b_join_validate`.

**Wyjścia:**

- `ERROR` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_validation_error`.
- `FAIL` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_validation_fail`.
- `PASS` → `alg2_b_dependency_release` (RELEASE DEPENDENTS) przez `alg2_e_b_validation_pass`.
- `UNKNOWN` → `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_validation_unknown`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
REQUIRED GROUP VALIDATION
PASS | FAIL | ERROR | UNKNOWN
last valid checkpoint retained on hard failure
```

</details>

### HR-236 · `alg2_b_dependency_release` — RELEASE DEPENDENTS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19500, y=12620`
- Przyszłe ID komentarza: `alg2_hr_node_b_dependency_release`

**Po ludzku:** Odblokowuje zależne work units dopiero po potwierdzonym apply całej grupy i walidacji.

**Wejścia:**

- `PASS` z `alg2_b_group_validation` (REQUIRED GROUP VALIDATION) przez `alg2_e_b_validation_pass`.

**Wyjścia:**

- `release after required validation` → `alg2_b_semantic_checkpoint` (PUBLISH SEMANTIC CHECKPOINT) przez `alg2_e_b_release_checkpoint`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RELEASE DEPENDENTS
only after APPLIED|IDEMPOTENT_HIT + all members + required validation
```

</details>

### HR-237 · `alg2_b_semantic_checkpoint` — PUBLISH SEMANTIC CHECKPOINT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19500, y=12910`
- Przyszłe ID komentarza: `alg2_hr_node_b_semantic_checkpoint`

**Po ludzku:** Publikuje trwały, odtwarzalny checkpoint: patch, diff, provenance, coverage, preview i epoch.

**Wejścia:**

- `release after required validation` z `alg2_b_dependency_release` (RELEASE DEPENDENTS) przez `alg2_e_b_release_checkpoint`.

**Wyjścia:**

- `durable semantic checkpoint` → `alg2_b_stream_event` (durable continuous-sequence event) przez `alg2_e_b_checkpoint_stream`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PUBLISH SEMANTIC CHECKPOINT
patch/checkpoint hashes · semantic diff · provenance
validation coverage · stable preview · monotonic epoch
```

</details>

### HR-238 · `alg2_b_stream_event` — durable continuous-sequence event

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19500, y=13230`
- Przyszłe ID komentarza: `alg2_hr_node_b_stream_event`

**Po ludzku:** Nadaje semantic eventowi ciągły numer; duplikaty są odrzucane, a późne epochy trafiają do kwarantanny.

**Wejścia:**

- `durable semantic checkpoint` z `alg2_b_semantic_checkpoint` (PUBLISH SEMANTIC CHECKPOINT) przez `alg2_e_b_checkpoint_stream`.

**Wyjścia:**

- `sequence and epoch check` → `alg2_b_ack_gate` (ACK / REPLAY) przez `alg2_e_b_stream_ack`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
durable continuous-sequence event
duplicate suppression; stale/later epoch quarantine
```

</details>

### HR-239 · `alg2_b_ack_gate` — ACK / REPLAY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19500, y=13520`
- Przyszłe ID komentarza: `alg2_hr_node_b_ack_gate`

**Po ludzku:** Rozstrzyga ACK, replay lub snapshot na podstawie ostatniej trwałej sekwencji klienta.

**Wejścia:**

- `sequence and epoch check` z `alg2_b_stream_event` (durable continuous-sequence event) przez `alg2_e_b_stream_ack`.

**Wyjścia:**

- `CONTIGUOUS` → `alg2_b_durable_ack` (advance durable ACK) przez `alg2_e_b_ack_contiguous`.
- `DUPLICATE` → `alg2_b_durable_ack` (advance durable ACK) przez `alg2_e_b_ack_duplicate`.
- `GAP` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_ack_gap`.
- `OVERFLOW` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_ack_overflow`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ACK / REPLAY
```

</details>

### HR-240 · `alg2_b_durable_ack` — advance durable ACK

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18400, y=13810`
- Przyszłe ID komentarza: `alg2_hr_node_b_durable_ack`

**Po ludzku:** Wykonuje krok „advance durable ACK” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `CONTIGUOUS` z `alg2_b_ack_gate` (ACK / REPLAY) przez `alg2_e_b_ack_contiguous`.
- `DUPLICATE` z `alg2_b_sequence` (SEQUENCE / REASSEMBLY) przez `alg2_e_b_sequence_duplicate`.
- `DUPLICATE` z `alg2_b_complete_fence` (COMPLETE-FRAME FENCE) przez `alg2_e_b_fence_duplicate`.
- `DUPLICATE` z `alg2_b_ack_gate` (ACK / REPLAY) przez `alg2_e_b_ack_duplicate`.

**Wyjścia:**

- `ACK semantic checkpoint; branch unit complete` → `alg2_b_branch_complete` (branch complete candidate) przez `alg2_e_b_ack_ready`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
advance durable ACK
semantic events only
```

</details>

### HR-241 · `alg2_b_replay` — replay > lastDurableSequence

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19100, y=13810`
- Przyszłe ID komentarza: `alg2_hr_node_b_replay`

**Po ludzku:** Wykonuje krok „replay > lastDurableSequence” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `replay > lastDurableSequence` z `alg2_b_reconnect` (RECONNECT INPUT) przez `alg2_e_b_reconnect_replay`.

**Wyjścia:**

- `durable replay complete` → `alg2_b_snapshot_sync` (current state snapshot) przez `alg2_e_b_replay_snapshot`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
replay > lastDurableSequence
```

</details>

### HR-242 · `alg2_b_snapshot_sync` — current state snapshot

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19800, y=13810`
- Przyszłe ID komentarza: `alg2_hr_node_b_snapshot_sync`

**Po ludzku:** Wykonuje krok „current state snapshot” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `durable replay complete` z `alg2_b_replay` (replay > lastDurableSequence) przez `alg2_e_b_replay_snapshot`.

**Wyjścia:**

- `then current state snapshot` → `alg2_b_last_stable` (last stable checkpoint) przez `alg2_e_b_snapshot_checkpoint`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
current state snapshot
```

</details>

### HR-243 · `alg2_b_last_stable` — last stable checkpoint

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20500, y=13810`
- Przyszłe ID komentarza: `alg2_hr_node_b_last_stable`

**Po ludzku:** Wykonuje krok „last stable checkpoint” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `then current state snapshot` z `alg2_b_snapshot_sync` (current state snapshot) przez `alg2_e_b_snapshot_checkpoint`.

**Wyjścia:**

- `last stable checkpoint loaded; re-pin immutable snapshot` → `alg2_b_pin_snapshot` (PIN IMMUTABLE B INPUT) przez `alg2_e_b_last_ready`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
last stable checkpoint
replay -> snapshot -> checkpoint
```

</details>

### HR-244 · `alg2_b_error_classifier` — TYPED ERROR CLASS

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18180, y=14100`
- Przyszłe ID komentarza: `alg2_hr_node_b_error_classifier`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: PROVIDER_OR_TRANSPORT | RATE_LIMIT | POLICY | SCHEMA_OR_FRAME | COMPILER_INTEGRITY | DRAFT_APPLY | VALIDATOR | SOURCE_OR_CONTEXT | BUDGET | WORKER_LEASE | PERSISTENCE_OR_CHECKPOINT. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `ERROR` z `alg2_b_frame_state` (FRAME STATE) przez `alg2_e_b_frame_error`.
- `ERROR` z `alg2_b_group_validation` (REQUIRED GROUP VALIDATION) przez `alg2_e_b_validation_error`.
- `FAIL` z `alg2_b_group_validation` (REQUIRED GROUP VALIDATION) przez `alg2_e_b_validation_fail`.
- `PRECONDITION_FAILED` z `alg2_b_apply` (ATOMIC BRANCH MVCC/CAS APPLY) przez `alg2_e_b_apply_precondition`.
- `reassembly exhausted; deadline/window exceeded` z `alg2_b_reassembly` (bounded reassembly / quarantine) przez `alg2_e_b_reassembly_exhausted`.
- `REJECTED` z `alg2_b_apply` (ATOMIC BRANCH MVCC/CAS APPLY) przez `alg2_e_b_apply_rejected`.
- `RETRYABLE` z `alg2_b_compiler_result` (COMPILER RESULT) przez `alg2_e_b_compiler_retryable`.
- `typed frame/schema failure` z `alg2_b_frame_quarantine` (buffer/quarantine/replay/retry/fail) przez `alg2_e_b_frame_quarantine_error`.
- `UNKNOWN` z `alg2_b_group_validation` (REQUIRED GROUP VALIDATION) przez `alg2_e_b_validation_unknown`.

**Wyjścia:**

- `BUDGET` → `alg2_b_exhausted` (EXHAUSTION RESULT) przez `alg2_e_b_error_budget`.
- `COMPILER_INTEGRITY` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_error_compiler_integrity`.
- `DRAFT_APPLY` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_error_draft_apply`.
- `PERSISTENCE_OR_CHECKPOINT` → `alg2_b_worker_recovery` (WORKER RECOVERY BUDGET) przez `alg2_e_b_error_persistence_or_checkpoint`.
- `POLICY` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_error_policy`.
- `PROVIDER_OR_TRANSPORT` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_error_provider_or_transport`.
- `RATE_LIMIT` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_error_rate_limit`.
- `SCHEMA_OR_FRAME` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_error_schema_or_frame`.
- `SOURCE_OR_CONTEXT` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_error_source_or_context`.
- `VALIDATOR` → `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_error_validator`.
- `WORKER_LEASE` → `alg2_b_worker_recovery` (WORKER RECOVERY BUDGET) przez `alg2_e_b_error_worker_lease`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
TYPED ERROR CLASS
provider · transport · rate limit · policy · schema/frame
compiler integrity · draft apply · validator · source/context
budget · worker lease · persistence/checkpoint
```

</details>

### HR-245 · `alg2_b_reconnect` — RECONNECT INPUT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20500, y=14100`
- Przyszłe ID komentarza: `alg2_hr_node_b_reconnect`

**Po ludzku:** Wykonuje krok „RECONNECT INPUT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `RECONNECT_COMPATIBLE` z `alg2_b_resume_compatibility` (START / RESUME COMPATIBILITY) przez `alg2_e_b_resume_reconnect`.

**Wyjścia:**

- `replay > lastDurableSequence` → `alg2_b_replay` (replay > lastDurableSequence) przez `alg2_e_b_reconnect_replay`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RECONNECT INPUT
(runId,lastDurableSequence,lastCheckpointId)
```

</details>

### HR-246 · `alg2_b_fallback_route_check` — FALLBACK CIRCUIT + DATA-ROUTE RECHECK

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=21800, y=14100`
- Przyszłe ID komentarza: `alg2_hr_node_b_fallback_route_check`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: CLOSED_OR_HALF_OPEN | OPEN_OR_ROUTE_INCOMPATIBLE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `COMPATIBLE` z `alg2_b_fallback` (FALLBACK COMPATIBILITY) przez `alg2_e_b_fallback_compatible`.

**Wyjścia:**

- `CLOSED_OR_HALF_OPEN` → `alg2_b_egress` (PROVIDER EGRESS — immediately before dispatch) przez `alg2_e_b_fallback_route_allowed`.
- `OPEN_OR_ROUTE_INCOMPATIBLE` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_fallback_route_open`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FALLBACK CIRCUIT + DATA-ROUTE RECHECK
never inherit prior route mode
```

</details>

### HR-247 · `alg2_b_retry_budget` — BOUNDED RETRY POLICY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18180, y=14460`
- Przyszłe ID komentarza: `alg2_hr_node_b_retry_budget`

**Po ludzku:** Ogranicza retry według rodzaju, liczby prób, całkowitego deadline, kosztu i backoff; exhaustion ma jawny wynik.

**Wejścia:**

- `COMPILER_INTEGRITY` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_compiler_integrity`.
- `DRAFT_APPLY` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_draft_apply`.
- `NOT_FOUND_SAFE_TO_RETRY` z `alg2_b_reconcile_gate` (RECONCILIATION) przez `alg2_e_b_reconcile_not_found_safe_to_retry`.
- `OPEN` z `alg2_b_circuit` (PROVIDER / VALIDATOR CIRCUIT) przez `alg2_e_b_circuit_open`.
- `PROVIDER_OR_TRANSPORT` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_provider_or_transport`.
- `RATE_LIMIT` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_rate_limit`.
- `SCHEMA_OR_FRAME` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_schema_or_frame`.
- `SOURCE_OR_CONTEXT` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_source_or_context`.
- `VALIDATOR` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_validator`.

**Wyjścia:**

- `BRANCH_REPAIR_ALLOWED` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_retry_repair`.
- `CONTEXT_REFRESH_ALLOWED` → `alg2_b_plan_build` (BUILD HIERARCHICAL PlanGraph) przez `alg2_e_b_retry_context`.
- `EXHAUSTED` → `alg2_b_exhausted` (EXHAUSTION RESULT) przez `alg2_e_b_retry_exhausted`.
- `FALLBACK_ALLOWED` → `alg2_b_fallback` (FALLBACK COMPATIBILITY) przez `alg2_e_b_retry_fallback`.
- `RETRY_ALLOWED` → `alg2_b_circuit` (PROVIDER / VALIDATOR CIRCUIT) przez `alg2_e_b_retry_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
BOUNDED RETRY POLICY
providerAttempt · formatRepair · contextRefresh
branchRepair · fallback · totalModelCalls
max + global deadline + backoff/jitter + exhaustion
no same-model aesthetic loop without new evidence/diagnostic
```

</details>

### HR-248 · `alg2_b_fallback` — FALLBACK COMPATIBILITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19200, y=14460`
- Przyszłe ID komentarza: `alg2_hr_node_b_fallback`

**Po ludzku:** Sprawdza, czy alternatywny provider/route obsługuje wymagany schemat, capabilities, fences i data policy.

**Wejścia:**

- `FALLBACK_ALLOWED` z `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_retry_fallback`.

**Wyjścia:**

- `COMPATIBLE` → `alg2_b_fallback_route_check` (FALLBACK CIRCUIT + DATA-ROUTE RECHECK) przez `alg2_e_b_fallback_compatible`.
- `INCOMPATIBLE` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_fallback_incompatible`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FALLBACK COMPATIBILITY
schema + capabilities + fences
```

</details>

### HR-249 · `alg2_b_worker_recovery` — WORKER RECOVERY BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20120, y=14460`
- Przyszłe ID komentarza: `alg2_hr_node_b_worker_recovery`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: RESTORE_ALLOWED | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `PERSISTENCE_OR_CHECKPOINT` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_persistence_or_checkpoint`.
- `WORKER_LEASE` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_worker_lease`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_worker_exhausted`.
- `RESTORE_ALLOWED` → `alg2_b_ready_set` (READY-SET DECISION) przez `alg2_e_b_worker_restore`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
WORKER RECOVERY BUDGET
fence old worker · counter/max + deadline
restore checkpoint · reconcile cost/idempotency
```

</details>

### HR-250 · `alg2_b_exhausted` — EXHAUSTION RESULT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18180, y=14870`
- Przyszłe ID komentarza: `alg2_hr_node_b_exhausted`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: PARTIAL_VALID | ABSTAINED | FAILED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `BUDGET` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_budget`.
- `EXHAUSTED` z `alg2_b_retry_budget` (BOUNDED RETRY POLICY) przez `alg2_e_b_retry_exhausted`.

**Wyjścia:**

- `ABSTAINED` → `alg2_b_status_abstained` (ABSTAINED REQUEST) przez `alg2_e_b_exhausted_abstained`.
- `FAILED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_exhausted_failed`.
- `PARTIAL_VALID` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_exhausted_partial_valid`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EXHAUSTION RESULT
```

</details>

### HR-251 · `alg2_b_cost_settle` — COST LEDGER

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19180, y=14870`
- Przyszłe ID komentarza: `alg2_hr_node_b_cost_settle`

**Po ludzku:** Zapisuje faktyczny koszt i zwalnia niewykorzystaną rezerwację przed każdym normalnym wynikiem B.

**Wejścia:**

- `settle reservation` z `alg2_b_branch_complete` (branch complete candidate) przez `alg2_e_b_branch_cost`.

**Wyjścia:**

- `actual cost recorded` → `alg2_b_viability` (PORTFOLIO VIABILITY) przez `alg2_e_b_cost_viability`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
COST LEDGER
atomically settle actual + release unused/failed reservation
parallel jobs cannot overspend shared budget
```

</details>

### HR-252 · `alg2_b_viability` — PORTFOLIO VIABILITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=15180`
- Przyszłe ID komentarza: `alg2_hr_node_b_viability`

**Po ludzku:** Sprawdza, czy po błędach i anulowaniu pozostała minimalna liczba poprawnych branchy.

**Wejścia:**

- `actual cost recorded` z `alg2_b_cost_settle` (COST LEDGER) przez `alg2_e_b_cost_viability`.

**Wyjścia:**

- `BELOW_MINIMUM` → `alg2_b_zero_result` (ZERO eligible) przez `alg2_e_b_viability_below_minimum`.
- `MIN_CARDINALITY_RETAINED` → `alg2_b_shortlist` (SHORTLIST CARDINALITY) przez `alg2_e_b_viability_min_cardinality_retained`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PORTFOLIO VIABILITY
incomplete/hard failure/stop/budget/control/checkpoint
preserve other branches if minimum valid cardinality remains
```

</details>

### HR-253 · `alg2_b_recombine` — AUTHORIZED RECOMBINATION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20720, y=15480`
- Przyszłe ID komentarza: `alg2_hr_node_b_recombine`

**Po ludzku:** Wykonuje krok „AUTHORIZED RECOMBINATION” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `RECOMBINE_AUTHORIZED` z `alg2_b_many_policy` (MANY eligible) przez `alg2_e_b_many_recombine`.

**Wyjścia:**

- `SPLIT; new branch requires bounded full B recheck` → `alg2_b_plan_loop_budget` (PLAN LOOP BUDGET) przez `alg2_e_b_recombine_plan`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AUTHORIZED RECOMBINATION
new branch + selected-parent provenance
new plan/hash/fences; full B checks + later C validation
```

</details>

### HR-254 · `alg2_b_shortlist` — SHORTLIST CARDINALITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=15520`
- Przyszłe ID komentarza: `alg2_hr_node_b_shortlist`

**Po ludzku:** Rozróżnia zero, jednego i wielu kwalifikujących się kandydatów bez ukrytego scalar winnera.

**Wejścia:**

- `MIN_CARDINALITY_RETAINED` z `alg2_b_viability` (PORTFOLIO VIABILITY) przez `alg2_e_b_viability_min_cardinality_retained`.

**Wyjścia:**

- `MANY` → `alg2_b_many_policy` (MANY eligible) przez `alg2_e_b_shortlist_many`.
- `ONE` → `alg2_b_one_policy` (ONE eligible) przez `alg2_e_b_shortlist_one`.
- `ZERO` → `alg2_b_zero_result` (ZERO eligible) przez `alg2_e_b_shortlist_zero`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SHORTLIST CARDINALITY
```

</details>

### HR-255 · `alg2_b_zero_result` — ZERO eligible

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=18180, y=15820`
- Przyszłe ID komentarza: `alg2_hr_node_b_zero_result`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: PARTIAL_VALID | ABSTAINED | FAILED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `BELOW_MINIMUM` z `alg2_b_viability` (PORTFOLIO VIABILITY) przez `alg2_e_b_viability_below_minimum`.
- `ZERO` z `alg2_b_shortlist` (SHORTLIST CARDINALITY) przez `alg2_e_b_shortlist_zero`.

**Wyjścia:**

- `ABSTAINED` → `alg2_b_status_abstained` (ABSTAINED REQUEST) przez `alg2_e_b_zero_abstained`.
- `FAILED` → `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_zero_failed`.
- `PARTIAL_VALID` → `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_zero_partial_valid`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ZERO eligible
use retained checkpoint/evidence
```

</details>

### HR-256 · `alg2_b_one_policy` — ONE eligible

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=15820`
- Przyszłe ID komentarza: `alg2_hr_node_b_one_policy`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AUTO | USER_SELECTION_REQUIRED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `ONE` z `alg2_b_shortlist` (SHORTLIST CARDINALITY) przez `alg2_e_b_shortlist_one`.

**Wyjścia:**

- `AUTO` → `alg2_b_status_candidates` (CANDIDATES REQUEST) przez `alg2_e_b_one_auto`.
- `USER_SELECTION_REQUIRED` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_one_select`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ONE eligible
auto unless policy/user selection required
```

</details>

### HR-257 · `alg2_b_many_policy` — MANY eligible

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20180, y=15820`
- Przyszłe ID komentarza: `alg2_hr_node_b_many_policy`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: AWAIT_SELECTION | RECOMBINE_AUTHORIZED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `MANY` z `alg2_b_shortlist` (SHORTLIST CARDINALITY) przez `alg2_e_b_shortlist_many`.

**Wyjścia:**

- `AWAIT_SELECTION` → `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_many_await`.
- `RECOMBINE_AUTHORIZED` → `alg2_b_recombine` (AUTHORIZED RECOMBINATION) przez `alg2_e_b_many_recombine`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
MANY eligible
comparison axes + stable previews
no hidden scalar winner
```

</details>

### HR-258 · `alg2_b_status_candidates` — CANDIDATES REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18220, y=16120`
- Przyszłe ID komentarza: `alg2_hr_node_b_status_candidates`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `AUTO` z `alg2_b_one_policy` (ONE eligible) przez `alg2_e_b_one_auto`.

**Wyjścia:**

- `CANDIDATES; reason=typed source outcome; diagnostics+checkpoint` → `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_status_candidates`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CANDIDATES REQUEST
retain reason/diagnostics/checkpoint
```

</details>

### HR-259 · `alg2_b_status_awaiting` — AWAITING_SELECTION REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18800, y=16120`
- Przyszłe ID komentarza: `alg2_hr_node_b_status_awaiting`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `ASK` z `alg2_b_zero_differentiated` (ZERO recovery) przez `alg2_e_b_zero_ask`.
- `AWAIT` z `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_recovery_await`.
- `AWAIT` z `alg2_b_reservation` (ATOMIC RESERVATION) przez `alg2_e_b_reservation_await`.
- `AWAIT_SELECTION` z `alg2_b_many_policy` (MANY eligible) przez `alg2_e_b_many_await`.
- `AWAITING_EXPANSION_APPROVAL` z `alg2_b_egress` (PROVIDER EGRESS — immediately before dispatch) przez `alg2_e_b_egress_await`.
- `AWAITING_EXPANSION_APPROVAL` z `alg2_b_remote_missing_policy` (REMOTE MISSING DECISION-CRITICAL POLICY) przez `alg2_e_b_remote_missing_await`.
- `AWAITING_EXPANSION_APPROVAL` z `alg2_b_local_missing_policy` (LOCAL MISSING DECISION-CRITICAL POLICY) przez `alg2_e_b_local_missing_await`.
- `AWAITING_SELECTION` z `alg2_b_strategy_ask` (ASK) przez `alg2_e_b_strategy_ask_result`.
- `AWAITING_SELECTION` z `alg2_b_paused` (pause/cancel checkpoint) przez `alg2_e_b_paused_result`.
- `BUFFERED` z `alg2_b_compiler_result` (COMPILER RESULT) przez `alg2_e_b_compiler_buffered`.
- `GAP` z `alg2_b_ack_gate` (ACK / REPLAY) przez `alg2_e_b_ack_gap`.
- `gap unresolved; await bounded replay or reconnect` z `alg2_b_gap_buffer` (bounded gap buffer) przez `alg2_e_b_gap_replay`.
- `GAP_OVERFLOW` z `alg2_b_sequence` (SEQUENCE / REASSEMBLY) przez `alg2_e_b_sequence_overflow`.
- `USER_SELECTION_REQUIRED` z `alg2_b_one_policy` (ONE eligible) przez `alg2_e_b_one_select`.

**Wyjścia:**

- `AWAITING_SELECTION; reason=typed source outcome; diagnostics+checkpoint` → `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_status_awaiting`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AWAITING_SELECTION REQUEST
retain reason/diagnostics/checkpoint
```

</details>

### HR-260 · `alg2_b_status_partial` — PARTIAL_VALID REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19380, y=16120`
- Przyszłe ID komentarza: `alg2_hr_node_b_status_partial`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `DEGRADE` z `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_recovery_degrade`.
- `DEGRADE` z `alg2_b_reservation` (ATOMIC RESERVATION) przez `alg2_e_b_reservation_degrade`.
- `EXHAUSTED` z `alg2_b_reservation_loop_budget` (RESERVATION LOOP BUDGET) przez `alg2_e_b_reservation_loop_exhausted`.
- `EXHAUSTED` z `alg2_b_collision_loop_budget` (COLLISION RECOVERY BUDGET) przez `alg2_e_b_collision_loop_exhausted`.
- `EXHAUSTED` z `alg2_b_worker_recovery` (WORKER RECOVERY BUDGET) przez `alg2_e_b_worker_exhausted`.
- `PARTIAL` z `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_recovery_partial`.
- `PARTIAL` z `alg2_b_reservation` (ATOMIC RESERVATION) przez `alg2_e_b_reservation_partial`.
- `PARTIAL_VALID` z `alg2_b_exhausted` (EXHAUSTION RESULT) przez `alg2_e_b_exhausted_partial_valid`.
- `PARTIAL_VALID` z `alg2_b_zero_result` (ZERO eligible) przez `alg2_e_b_zero_partial_valid`.

**Wyjścia:**

- `PARTIAL_VALID; reason=typed source outcome; diagnostics+checkpoint` → `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_status_partial`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PARTIAL_VALID REQUEST
retain reason/diagnostics/checkpoint
```

</details>

### HR-261 · `alg2_b_status_conflict` — CONFLICT REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19960, y=16120`
- Przyszłe ID komentarza: `alg2_hr_node_b_status_conflict`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `CONFLICT` z `alg2_b_collision` (EXACT-SET COLLISION) przez `alg2_e_b_collision_conflict`.
- `DEPENDENCY_CHANGED; recontext/replan required` z `alg2_b_intake_dependency_outcome` (DEPENDENCY_CHANGED OUTCOME) przez `alg2_e_b_intake_dependency_request`.
- `EXHAUSTED` z `alg2_b_serialize` (SERIALIZE BUDGET) przez `alg2_e_b_serialize_exhausted`.
- `INDETERMINATE` z `alg2_b_reconcile_gate` (RECONCILIATION) przez `alg2_e_b_reconcile_indeterminate`.
- `RETAINED_CHECKPOINT_INCOMPATIBLE` z `alg2_b_resume_compatibility` (START / RESUME COMPATIBILITY) przez `alg2_e_b_resume_incompatible`.
- `STALE; recontext/replan required` z `alg2_b_intake_stale_outcome` (STALE FENCE OUTCOME) przez `alg2_e_b_intake_stale_request`.

**Wyjścia:**

- `CONFLICT; reason=typed source outcome; diagnostics+checkpoint` → `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_status_conflict`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CONFLICT REQUEST
retain reason/diagnostics/checkpoint
```

</details>

### HR-262 · `alg2_b_status_abstained` — ABSTAINED REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20540, y=16120`
- Przyszłe ID komentarza: `alg2_hr_node_b_status_abstained`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `ABSTAIN` z `alg2_b_zero_differentiated` (ZERO recovery) przez `alg2_e_b_zero_abstain`.
- `ABSTAINED` z `alg2_b_strategy_abstain` (ABSTAIN) przez `alg2_e_b_strategy_abstain_result`.
- `ABSTAINED` z `alg2_b_egress` (PROVIDER EGRESS — immediately before dispatch) przez `alg2_e_b_egress_abstained`.
- `ABSTAINED` z `alg2_b_exhausted` (EXHAUSTION RESULT) przez `alg2_e_b_exhausted_abstained`.
- `ABSTAINED` z `alg2_b_zero_result` (ZERO eligible) przez `alg2_e_b_zero_abstained`.
- `ABSTAINED` z `alg2_b_remote_missing_policy` (REMOTE MISSING DECISION-CRITICAL POLICY) przez `alg2_e_b_remote_missing_abstained`.
- `ABSTAINED` z `alg2_b_local_missing_policy` (LOCAL MISSING DECISION-CRITICAL POLICY) przez `alg2_e_b_local_missing_abstained`.

**Wyjścia:**

- `ABSTAINED; reason=typed source outcome; diagnostics+checkpoint` → `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_status_abstained`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ABSTAINED REQUEST
retain reason/diagnostics/checkpoint
```

</details>

### HR-263 · `alg2_b_status_failed` — FAILED REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=21120, y=16120`
- Przyszłe ID komentarza: `alg2_hr_node_b_status_failed`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `DENIED` z `alg2_b_egress` (PROVIDER EGRESS — immediately before dispatch) przez `alg2_e_b_egress_denied`.
- `DENIED` z `alg2_b_remote_missing_policy` (REMOTE MISSING DECISION-CRITICAL POLICY) przez `alg2_e_b_remote_missing_denied`.
- `DENIED` z `alg2_b_local_missing_policy` (LOCAL MISSING DECISION-CRITICAL POLICY) przez `alg2_e_b_local_missing_denied`.
- `EXHAUSTED` z `alg2_b_plan_loop_budget` (PLAN LOOP BUDGET) przez `alg2_e_b_plan_loop_exhausted`.
- `FAILED` z `alg2_b_plan_recovery` (Typed recovery) przez `alg2_e_b_plan_recovery_failed`.
- `FAILED` z `alg2_b_reservation` (ATOMIC RESERVATION) przez `alg2_e_b_reservation_failed`.
- `FAILED` z `alg2_b_compiler_result` (COMPILER RESULT) przez `alg2_e_b_compiler_failed`.
- `FAILED` z `alg2_b_exhausted` (EXHAUSTION RESULT) przez `alg2_e_b_exhausted_failed`.
- `FAILED` z `alg2_b_zero_result` (ZERO eligible) przez `alg2_e_b_zero_failed`.
- `INCOMPATIBLE` z `alg2_b_fallback` (FALLBACK COMPATIBILITY) przez `alg2_e_b_fallback_incompatible`.
- `OPEN_OR_ROUTE_INCOMPATIBLE` z `alg2_b_fallback_route_check` (FALLBACK CIRCUIT + DATA-ROUTE RECHECK) przez `alg2_e_b_fallback_route_open`.
- `OVERFLOW` z `alg2_b_ack_gate` (ACK / REPLAY) przez `alg2_e_b_ack_overflow`.
- `POLICY` z `alg2_b_error_classifier` (TYPED ERROR CLASS) przez `alg2_e_b_error_policy`.
- `UNAUTHORIZED; blocked failure` z `alg2_b_intake_unauthorized_outcome` (UNAUTHORIZED FAILURE) przez `alg2_e_b_intake_unauthorized_request`.

**Wyjścia:**

- `FAILED; reason=typed source outcome; diagnostics+checkpoint` → `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_status_failed`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FAILED REQUEST
retain reason/diagnostics/checkpoint
```

</details>

### HR-264 · `alg2_b_result_request` — TYPED RESULT REQUEST

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=16320`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_request`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `ABSTAINED; reason=typed source outcome; diagnostics+checkpoint` z `alg2_b_status_abstained` (ABSTAINED REQUEST) przez `alg2_e_b_status_abstained`.
- `AWAITING_SELECTION; reason=typed source outcome; diagnostics+checkpoint` z `alg2_b_status_awaiting` (AWAITING_SELECTION REQUEST) przez `alg2_e_b_status_awaiting`.
- `CANDIDATES; reason=typed source outcome; diagnostics+checkpoint` z `alg2_b_status_candidates` (CANDIDATES REQUEST) przez `alg2_e_b_status_candidates`.
- `CONFLICT; reason=typed source outcome; diagnostics+checkpoint` z `alg2_b_status_conflict` (CONFLICT REQUEST) przez `alg2_e_b_status_conflict`.
- `FAILED; reason=typed source outcome; diagnostics+checkpoint` z `alg2_b_status_failed` (FAILED REQUEST) przez `alg2_e_b_status_failed`.
- `PARTIAL_VALID; reason=typed source outcome; diagnostics+checkpoint` z `alg2_b_status_partial` (PARTIAL_VALID REQUEST) przez `alg2_e_b_status_partial`.

**Wyjścia:**

- `ABSTAINED` → `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_request_abstained`.
- `AWAITING_SELECTION` → `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_request_awaiting_selection`.
- `CANDIDATES` → `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_request_candidates`.
- `CONFLICT` → `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_request_conflict`.
- `FAILED` → `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_request_failed`.
- `PARTIAL_VALID` → `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_request_partial_valid`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
TYPED RESULT REQUEST
status + reason + diagnostics + retained checkpoints
```

</details>

### HR-265 · `alg2_b_reservation_finalize` — RESERVATION FINALIZATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=16580`
- Przyszłe ID komentarza: `alg2_hr_node_b_reservation_finalize`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: NO_RESERVATION | RESERVED_KNOWN | RESERVATION_UNKNOWN. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `ABSTAINED` z `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_request_abstained`.
- `AWAITING_SELECTION` z `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_request_awaiting_selection`.
- `CANDIDATES` z `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_request_candidates`.
- `CONFLICT` z `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_request_conflict`.
- `FAILED` z `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_request_failed`.
- `PARTIAL_VALID` z `alg2_b_result_request` (TYPED RESULT REQUEST) przez `alg2_e_b_request_partial_valid`.

**Wyjścia:**

- `NO_RESERVATION` → `alg2_b_reservation_noop` (NO RESERVATION) przez `alg2_e_b_finalize_no_reservation`.
- `RESERVATION_UNKNOWN` → `alg2_b_reservation_lookup` (LOOKUP + RECONCILE UNKNOWN RESERVATION) przez `alg2_e_b_finalize_reservation_unknown`.
- `RESERVED_KNOWN` → `alg2_b_reservation_settle` (SETTLE KNOWN RESERVATION) przez `alg2_e_b_finalize_reserved_known`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RESERVATION FINALIZATION
inspect branch reservation ledger before every normal result
```

</details>

### HR-266 · `alg2_b_reservation_noop` — NO RESERVATION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18180, y=16840`
- Przyszłe ID komentarza: `alg2_hr_node_b_reservation_noop`

**Po ludzku:** Wykonuje krok „NO RESERVATION” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `NO_RESERVATION` z `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_finalize_no_reservation`.

**Wyjścia:**

- `no-op verified; NO_RESERVATION only; status unchanged` → `alg2_b_result_cleanup_join` (RESULT CLEANUP JOIN) przez `alg2_e_b_cleanup_noop`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
NO RESERVATION
verified no-op cleanup
```

</details>

### HR-267 · `alg2_b_reservation_settle` — SETTLE KNOWN RESERVATION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19180, y=16840`
- Przyszłe ID komentarza: `alg2_hr_node_b_reservation_settle`

**Po ludzku:** Wykonuje krok „SETTLE KNOWN RESERVATION” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `RESERVED_KNOWN` z `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_finalize_reserved_known`.

**Wyjścia:**

- `settlement attempt complete; retain exact status envelope` → `alg2_b_settlement_result` (SETTLEMENT RESULT) przez `alg2_e_b_settlement_attempt`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SETTLE KNOWN RESERVATION
actual usage + release unused/failed
```

</details>

### HR-268 · `alg2_b_reservation_lookup` — LOOKUP + RECONCILE UNKNOWN RESERVATION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20180, y=16840`
- Przyszłe ID komentarza: `alg2_hr_node_b_reservation_lookup`

**Po ludzku:** Wykonuje krok „LOOKUP + RECONCILE UNKNOWN RESERVATION” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `RESERVATION_UNKNOWN` z `alg2_b_reservation_finalize` (RESERVATION FINALIZATION) przez `alg2_e_b_finalize_reservation_unknown`.
- `SETTLEMENT_UNKNOWN` z `alg2_b_settlement_result` (SETTLEMENT RESULT) przez `alg2_e_b_settlement_unknown`.

**Wyjścia:**

- `lookup/reconcile exact reservation identity` → `alg2_b_reconciliation_result` (RECONCILIATION RESULT) przez `alg2_e_b_lookup_reconcile`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
LOOKUP + RECONCILE UNKNOWN RESERVATION
resolve exact identity idempotently
```

</details>

### HR-269 · `alg2_b_settlement_result` — SETTLEMENT RESULT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=17040`
- Przyszłe ID komentarza: `alg2_hr_node_b_settlement_result`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: SETTLED_ACTUAL_AND_RELEASED_UNUSED | SETTLEMENT_UNKNOWN. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `settlement attempt complete; retain exact status envelope` z `alg2_b_reservation_settle` (SETTLE KNOWN RESERVATION) przez `alg2_e_b_settlement_attempt`.

**Wyjścia:**

- `SETTLED_ACTUAL_AND_RELEASED_UNUSED` → `alg2_b_result_cleanup_join` (RESULT CLEANUP JOIN) przez `alg2_e_b_cleanup_settled`.
- `SETTLEMENT_UNKNOWN` → `alg2_b_reservation_lookup` (LOOKUP + RECONCILE UNKNOWN RESERVATION) przez `alg2_e_b_settlement_unknown`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SETTLEMENT RESULT
structural proof of actual settlement + unused release
```

</details>

### HR-270 · `alg2_b_reconciliation_result` — RECONCILIATION RESULT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=20180, y=17040`
- Przyszłe ID komentarza: `alg2_hr_node_b_reconciliation_result`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: RECONCILED_SETTLED_ACTUAL_AND_RELEASED_UNUSED | RECONCILED_ABSENT_CONFIRMED | INDETERMINATE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `lookup/reconcile exact reservation identity` z `alg2_b_reservation_lookup` (LOOKUP + RECONCILE UNKNOWN RESERVATION) przez `alg2_e_b_lookup_reconcile`.

**Wyjścia:**

- `INDETERMINATE` → `alg2_b_reservation_indeterminate` (INDETERMINATE FINALIZATION) przez `alg2_e_b_reservation_reconcile_indeterminate`.
- `RECONCILED_ABSENT_CONFIRMED` → `alg2_b_result_cleanup_join` (RESULT CLEANUP JOIN) przez `alg2_e_b_cleanup_reconciled_absent`.
- `RECONCILED_SETTLED_ACTUAL_AND_RELEASED_UNUSED` → `alg2_b_result_cleanup_join` (RESULT CLEANUP JOIN) przez `alg2_e_b_cleanup_reconciled_settled`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RECONCILIATION RESULT
exact reservation disposition
```

</details>

### HR-271 · `alg2_b_result_cleanup_join` — RESULT CLEANUP JOIN

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=17260`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_cleanup_join`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `INDETERMINATE_FINALIZED_FAILED; reservation quarantined; no release claimed` z `alg2_b_reservation_indeterminate` (INDETERMINATE FINALIZATION) przez `alg2_e_b_cleanup_indeterminate`.
- `no-op verified; NO_RESERVATION only; status unchanged` z `alg2_b_reservation_noop` (NO RESERVATION) przez `alg2_e_b_cleanup_noop`.
- `RECONCILED_ABSENT_CONFIRMED` z `alg2_b_reconciliation_result` (RECONCILIATION RESULT) przez `alg2_e_b_cleanup_reconciled_absent`.
- `RECONCILED_SETTLED_ACTUAL_AND_RELEASED_UNUSED` z `alg2_b_reconciliation_result` (RECONCILIATION RESULT) przez `alg2_e_b_cleanup_reconciled_settled`.
- `SETTLED_ACTUAL_AND_RELEASED_UNUSED` z `alg2_b_settlement_result` (SETTLEMENT RESULT) przez `alg2_e_b_cleanup_settled`.

**Wyjścia:**

- `cleanup complete; freeze exact envelope` → `alg2_b_freeze` (FREEZE CandidateSetResult envelope) przez `alg2_e_b_cleanup_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RESULT CLEANUP JOIN
reservation disposition structurally proven
```

</details>

### HR-272 · `alg2_b_reservation_indeterminate` — INDETERMINATE FINALIZATION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=21120, y=17260`
- Przyszłe ID komentarza: `alg2_hr_node_b_reservation_indeterminate`

**Po ludzku:** Wykonuje krok „INDETERMINATE FINALIZATION” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `INDETERMINATE` z `alg2_b_reconciliation_result` (RECONCILIATION RESULT) przez `alg2_e_b_reservation_reconcile_indeterminate`.

**Wyjścia:**

- `INDETERMINATE_FINALIZED_FAILED; reservation quarantined; no release claimed` → `alg2_b_result_cleanup_join` (RESULT CLEANUP JOIN) przez `alg2_e_b_cleanup_indeterminate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
INDETERMINATE FINALIZATION
status=FAILED · quarantine reservation identity
no release claimed
```

</details>

### HR-273 · `alg2_b_freeze` — FREEZE CandidateSetResult envelope

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19180, y=17480`
- Przyszłe ID komentarza: `alg2_hr_node_b_freeze`

**Po ludzku:** Zamraża CandidateSetResult ze wszystkimi hashami, sets, dowodami, kosztami i recovery. Nie daje prawa do commitu.

**Wejścia:**

- `cleanup complete; freeze exact envelope` z `alg2_b_result_cleanup_join` (RESULT CLEANUP JOIN) przez `alg2_e_b_cleanup_freeze`.

**Wyjścia:**

- `frozen immutable CandidateSetResult` → `alg2_b_result_router` (EXACT FROZEN RESULT ROUTER) przez `alg2_e_b_freeze_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FREEZE CandidateSetResult envelope
status + candidate/branch/checkpoint IDs · intent/context/base/plan/patch hashes
exact sets · provenance · reference exposure · provisional DS
validation coverage · gaps/failures/conflicts · settled cost · recovery/resume
NO approval / commit authority
```

</details>

### HR-274 · `alg2_b_result_router` — EXACT FROZEN RESULT ROUTER

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=19180, y=17700`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_router`

**Po ludzku:** Kieruje dokładnie jeden zamrożony status B do odpowiadającego mu wyniku modułu.

**Wejścia:**

- `frozen immutable CandidateSetResult` z `alg2_b_freeze` (FREEZE CandidateSetResult envelope) przez `alg2_e_b_freeze_router`.

**Wyjścia:**

- `ABSTAINED` → `alg2_b_result_abstained` (ABSTAINED) przez `alg2_e_b_route_abstained`.
- `AWAITING_SELECTION` → `alg2_b_result_awaiting` (AWAITING_SELECTION) przez `alg2_e_b_route_awaiting`.
- `CANDIDATES` → `alg2_b_result_candidates` (CANDIDATES) przez `alg2_e_b_route_candidates`.
- `CONFLICT` → `alg2_b_result_conflict` (CONFLICT) przez `alg2_e_b_route_conflict`.
- `FAILED` → `alg2_b_result_failed` (FAILED) przez `alg2_e_b_route_failed`.
- `PARTIAL_VALID` → `alg2_b_result_partial` (PARTIAL_VALID) przez `alg2_e_b_route_partial`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EXACT FROZEN RESULT ROUTER
```

</details>

### HR-275 · `alg2_b_result_candidates` — CANDIDATES

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18220, y=17860`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_candidates`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `CANDIDATES` z `alg2_b_result_router` (EXACT FROZEN RESULT ROUTER) przez `alg2_e_b_route_candidates`.

**Wyjścia:**

- `CANDIDATES` → `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_b_return_candidates`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CANDIDATES
```

</details>

### HR-276 · `alg2_b_result_awaiting` — AWAITING_SELECTION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=18800, y=17860`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_awaiting`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `AWAITING_SELECTION` z `alg2_b_result_router` (EXACT FROZEN RESULT ROUTER) przez `alg2_e_b_route_awaiting`.

**Wyjścia:**

- `AWAITING_SELECTION` → `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_b_return_awaiting`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AWAITING_SELECTION
```

</details>

### HR-277 · `alg2_b_result_partial` — PARTIAL_VALID

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19380, y=17860`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_partial`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `PARTIAL_VALID` z `alg2_b_result_router` (EXACT FROZEN RESULT ROUTER) przez `alg2_e_b_route_partial`.

**Wyjścia:**

- `PARTIAL_VALID` → `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_b_return_partial`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PARTIAL_VALID
```

</details>

### HR-278 · `alg2_b_result_conflict` — CONFLICT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=19960, y=17860`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_conflict`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `CONFLICT` z `alg2_b_result_router` (EXACT FROZEN RESULT ROUTER) przez `alg2_e_b_route_conflict`.

**Wyjścia:**

- `CONFLICT` → `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_b_return_conflict`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CONFLICT
```

</details>

### HR-279 · `alg2_b_result_abstained` — ABSTAINED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=20540, y=17860`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_abstained`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `ABSTAINED` z `alg2_b_result_router` (EXACT FROZEN RESULT ROUTER) przez `alg2_e_b_route_abstained`.

**Wyjścia:**

- `ABSTAINED` → `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_b_return_abstained`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
ABSTAINED
```

</details>

### HR-280 · `alg2_b_result_failed` — FAILED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=21120, y=17860`
- Przyszłe ID komentarza: `alg2_hr_node_b_result_failed`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `FAILED` z `alg2_b_result_router` (EXACT FROZEN RESULT ROUTER) przez `alg2_e_b_route_failed`.

**Wyjścia:**

- `FAILED` → `alg2_m_candidate_gate` (CANDIDATE) przez `alg2_e_b_return_failed`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FAILED
```

</details>

## C — Decision / Validation / Commit

Liczba bloków: **96**.

### HR-281 · `alg2_c_result_committed` — DecisionResult.COMMITTED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=27000, y=-3500`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_committed`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `COMMITTED` z `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_route_committed`.

**Wyjścia:**

- `COMMITTED` → `alg2_m_result_gate` (RESULT) przez `alg2_e_c_return_committed`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.COMMITTED
```

</details>

### HR-282 · `alg2_c_result_preview_ready` — DecisionResult.PREVIEW_READY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=28500, y=-3100`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_preview_ready`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `PREVIEW_READY` z `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_route_preview_ready`.

**Wyjścia:**

- `PREVIEW_READY` → `alg2_m_result_gate` (RESULT) przez `alg2_e_c_return_preview_ready`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.PREVIEW_READY
```

</details>

### HR-283 · `alg2_c_result_rejected` — DecisionResult.REJECTED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=30000, y=-2700`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_rejected`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `REJECTED` z `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_route_rejected`.

**Wyjścia:**

- `REJECTED` → `alg2_m_result_gate` (RESULT) przez `alg2_e_c_return_rejected`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.REJECTED
```

</details>

### HR-284 · `alg2_c_result_cancelled_no_commit` — DecisionResult.CANCELLED_NO_COMMIT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=31500, y=-2300`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_cancelled_no_commit`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `CANCELLED_NO_COMMIT` z `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_route_cancelled_no_commit`.

**Wyjścia:**

- `CANCELLED_NO_COMMIT` → `alg2_m_result_gate` (RESULT) przez `alg2_e_c_return_cancelled_no_commit`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.CANCELLED_NO_COMMIT
```

</details>

### HR-285 · `alg2_c_result_conflict_open` — DecisionResult.CONFLICT_OPEN

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=33000, y=-1900`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_conflict_open`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `CONFLICT_OPEN` z `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_route_conflict_open`.

**Wyjścia:**

- `CONFLICT_OPEN` → `alg2_m_result_gate` (RESULT) przez `alg2_e_c_return_conflict_open`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.CONFLICT_OPEN
```

</details>

### HR-286 · `alg2_c_result_blocked` — DecisionResult.BLOCKED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=34500, y=-1500`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_blocked`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `BLOCKED` z `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_route_blocked`.

**Wyjścia:**

- `BLOCKED` → `alg2_m_result_gate` (RESULT) przez `alg2_e_c_return_blocked`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.BLOCKED
```

</details>

### HR-287 · `alg2_c_result_failed_no_commit` — DecisionResult.FAILED_NO_COMMIT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=36000, y=-1100`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_failed_no_commit`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `FAILED_NO_COMMIT` z `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_route_failed_no_commit`.

**Wyjścia:**

- `FAILED_NO_COMMIT` → `alg2_m_result_gate` (RESULT) przez `alg2_e_c_return_failed_no_commit`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.FAILED_NO_COMMIT
```

</details>

### HR-288 · `alg2_c_result_indeterminate` — DecisionResult.INDETERMINATE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=37500, y=-700`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_indeterminate`

**Po ludzku:** Nazwany wynik graniczny modułu. Jest zamrożony i przekazywany dalej jako typ danych; ten blok nie wykonuje dodatkowej pracy ani canonical mutation.

**Wejścia:**

- `INDETERMINATE` z `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_route_indeterminate`.

**Wyjścia:**

- `INDETERMINATE` → `alg2_m_result_gate` (RESULT) przez `alg2_e_c_return_indeterminate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.INDETERMINATE
```

</details>

### HR-289 · `alg2_c_result_router` — EXACT DecisionResult ROUTER

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=43800, y=2200`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_router`

**Po ludzku:** Rozdziela dokładnie osiem wyników C i zwraca je do M; żadna dziewiąta ukryta ścieżka nie jest legalna.

**Wejścia:**

- `frozen authoritative DecisionResult` z `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_freeze_router`.

**Wyjścia:**

- `BLOCKED` → `alg2_c_result_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_route_blocked`.
- `CANCELLED_NO_COMMIT` → `alg2_c_result_cancelled_no_commit` (DecisionResult.CANCELLED_NO_COMMIT) przez `alg2_e_c_route_cancelled_no_commit`.
- `COMMITTED` → `alg2_c_result_committed` (DecisionResult.COMMITTED) przez `alg2_e_c_route_committed`.
- `CONFLICT_OPEN` → `alg2_c_result_conflict_open` (DecisionResult.CONFLICT_OPEN) przez `alg2_e_c_route_conflict_open`.
- `FAILED_NO_COMMIT` → `alg2_c_result_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_route_failed_no_commit`.
- `INDETERMINATE` → `alg2_c_result_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_route_indeterminate`.
- `PREVIEW_READY` → `alg2_c_result_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_route_preview_ready`.
- `REJECTED` → `alg2_c_result_rejected` (DecisionResult.REJECTED) przez `alg2_e_c_route_rejected`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EXACT DecisionResult ROUTER
COMMITTED | PREVIEW_READY | REJECTED | CANCELLED_NO_COMMIT
CONFLICT_OPEN | BLOCKED | FAILED_NO_COMMIT | INDETERMINATE
```

</details>

### HR-290 · `alg2_c_va000` — VA000 · DECISION REQUEST

- Rodzaj: **wejście, wynik lub checkpoint**
- Pozycja na canvasie: `x=27000, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_va000`

**Po ludzku:** Wejście C. Otrzymuje wyłącznie zamrożony CandidateSet.CANDIDATES oraz aktualne granty, heady i epochy.

**Wejścia:**

- `dispatch DecisionRequest` z `alg2_m_call_c` (CALL C) przez `alg2_e_m_call_c_entry`.
- `REVALIDATE_FULL_C` z `alg2_c_revalidation_request` (FULL C REVALIDATION REQUEST) przez `alg2_e_c_revalidate_full`.

**Wyjścia:**

- `validate immutable C input` → `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_entry_preflight`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA000 · DECISION REQUEST
FrozenCandidateSet.CANDIDATES · runGrant · intentRevision
policy/dependency/canonical heads · epochs · requester · autonomy
```

</details>

### HR-291 · `alg2_c_preflight` — VA010 · PREFLIGHT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=28200, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_preflight`

**Po ludzku:** Weryfikuje integralność i aktualność całego requestu C przed jakąkolwiek oceną lub approval.

**Wejścia:**

- `validate immutable C input` z `alg2_c_va000` (VA000 · DECISION REQUEST) przez `alg2_e_c_entry_preflight`.

**Wyjścia:**

- `CANCELLED` → `alg2_c_status_cancelled_no_commit` (DecisionResult.CANCELLED_NO_COMMIT) przez `alg2_e_c_preflight_cancelled`.
- `CANDIDATE_NOT_FROZEN` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_preflight_not_frozen`.
- `CURRENT` → `alg2_c_snapshot` (VA030 · FREEZE VALIDATION INPUT) przez `alg2_e_c_preflight_current`.
- `DEPENDENCY_CHANGED` → `alg2_m_call_a` (CALL A) przez `alg2_e_c_preflight_dependency`.
- `INTEGRITY_MISMATCH` → `alg2_c_status_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_preflight_integrity`.
- `STALE_OR_SUPERSEDED` → `alg2_c_status_conflict_open` (DecisionResult.CONFLICT_OPEN) przez `alg2_e_c_preflight_stale`.
- `UNAUTHORIZED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_preflight_unauthorized`.
- `UNSUPPORTED_SCHEMA` → `alg2_c_va021` (VA021 · MIGRATE_SCHEMA_IN_ISOLATION) przez `alg2_e_c_preflight_schema`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA010 · PREFLIGHT
frozen status/hash · grant/tenant/principal · intent/epochs
candidate/base/context/plan/patch hashes · exact sets · heads · provenance
```

</details>

### HR-292 · `alg2_c_snapshot` — VA030 · FREEZE VALIDATION INPUT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=29400, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_snapshot`

**Po ludzku:** Zamraża dokładny input walidacji. Późniejsza zmiana zależności unieważnia ten plan i dowody.

**Wejścia:**

- `CURRENT` z `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_preflight_current`.
- `MIGRATED` z `alg2_c_va021` (VA021 · MIGRATE_SCHEMA_IN_ISOLATION) przez `alg2_e_c_migration_migrated`.
- `NOT_NEEDED` z `alg2_c_va021` (VA021 · MIGRATE_SCHEMA_IN_ISOLATION) przez `alg2_e_c_migration_not_needed`.

**Wyjścia:**

- `frozen dependency/input snapshot` → `alg2_c_overlay` (VA040 · OFF-CANON OVERLAY) przez `alg2_e_c_snapshot_overlay`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA030 · FREEZE VALIDATION INPUT
immutable dependency/read/write/touched snapshot
later head change invalidates plan
```

</details>

### HR-293 · `alg2_c_overlay` — VA040 · OFF-CANON OVERLAY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=30600, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_overlay`

**Po ludzku:** Materializuje kandydata poza canonem i niezależnie przelicza faktyczny wpływ patcha.

**Wejścia:**

- `frozen dependency/input snapshot` z `alg2_c_snapshot` (VA030 · FREEZE VALIDATION INPUT) przez `alg2_e_c_snapshot_overlay`.

**Wyjścia:**

- `actual closure recomputed` → `alg2_c_impact` (VA050 · IMPACT INTEGRITY) przez `alg2_e_c_overlay_impact`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA040 · OFF-CANON OVERLAY
materialize copy · independently recompute
actual read/write/touched closure
```

</details>

### HR-294 · `alg2_c_impact` — VA050 · IMPACT INTEGRITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=31800, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_impact`

**Po ludzku:** Porównuje deklarowany i rzeczywisty zakres. Wyjście poza grant, divergence lub indeterminate nie może przejść do commitu.

**Wejścia:**

- `actual closure recomputed` z `alg2_c_overlay` (VA040 · OFF-CANON OVERLAY) przez `alg2_e_c_overlay_impact`.

**Wyjścia:**

- `INDETERMINATE` → `alg2_c_status_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_impact_indeterminate`.
- `MATCH` → `alg2_c_required_constructs` (VA100 · CLASSIFY REQUIRED CONSTRUCTS) przez `alg2_e_c_impact_match`.
- `OUTSIDE_GRANT` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_impact_outside`.
- `RESOLVER_DIVERGENCE` → `alg2_c_status_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_impact_divergence`.
- `WIDER_WITHIN_GRANT` → `alg2_c_required_constructs` (VA100 · CLASSIFY REQUIRED CONSTRUCTS) przez `alg2_e_c_impact_wider`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA050 · IMPACT INTEGRITY
MATCH | WIDER_WITHIN_GRANT | OUTSIDE_GRANT
RESOLVER_DIVERGENCE | INDETERMINATE
```

</details>

### HR-295 · `alg2_c_required_constructs` — VA100 · CLASSIFY REQUIRED CONSTRUCTS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=33000, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_required_constructs`

**Po ludzku:** Wylicza, jakie dokładnie testy są wymagane przez typ zadania, ryzyko, platformę, ownership, referencje i bridge mode.

**Wejścia:**

- `MATCH` z `alg2_c_impact` (VA050 · IMPACT INTEGRITY) przez `alg2_e_c_impact_match`.
- `WIDER_WITHIN_GRANT` z `alg2_c_impact` (VA050 · IMPACT INTEGRITY) przez `alg2_e_c_impact_wider`.

**Wyjścia:**

- `required constructs frozen` → `alg2_c_test_matrix` (VA110 · COMPLETE TEST MATRIX) przez `alg2_e_c_constructs_matrix`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA100 · CLASSIFY REQUIRED CONSTRUCTS
task · risk · platform · ownership · references · bridge mode
```

</details>

### HR-296 · `alg2_c_test_matrix` — VA110 · COMPLETE TEST MATRIX

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=34200, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_test_matrix`

**Po ludzku:** Rozwija testy na viewports, breakpoints, themes, states, locales, boundary content, RTL, font scale i modality.

**Wejścia:**

- `required constructs frozen` z `alg2_c_required_constructs` (VA100 · CLASSIFY REQUIRED CONSTRUCTS) przez `alg2_e_c_constructs_matrix`.

**Wyjścia:**

- `complete TestMatrix` → `alg2_c_evaluator_registry` (VA120 · EVALUATOR REGISTRY) przez `alg2_e_c_matrix_registry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA110 · COMPLETE TEST MATRIX
viewports · breakpoints · themes · modes · states · locales
boundary content · RTL · font scale · modality · preservation masks
```

</details>

### HR-297 · `alg2_c_evaluator_registry` — VA120 · EVALUATOR REGISTRY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=35400, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_evaluator_registry`

**Po ludzku:** Wiąże każdy wymagany test z konkretnym, wersjonowanym i skalibrowanym ewaluatorem; brak ewaluatora jest błędem.

**Wejścia:**

- `complete TestMatrix` z `alg2_c_test_matrix` (VA110 · COMPLETE TEST MATRIX) przez `alg2_e_c_matrix_registry`.

**Wyjścia:**

- `REQUIRED_MISSING` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_registry_missing`.
- `RESOLVED` → `alg2_c_validation_dag` (VA130 · IMMUTABLE VALIDATION DAG) przez `alg2_e_c_registry_resolved`.
- `UNCALIBRATED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_registry_uncalibrated`.
- `VERSION_MISMATCH` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_registry_version`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA120 · EVALUATOR REGISTRY
id/version/calibration/input/bias/role
missing required evaluator = ERROR/BLOCKED
```

</details>

### HR-298 · `alg2_c_validation_dag` — VA130 · IMMUTABLE VALIDATION DAG

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=36600, y=3300`
- Przyszłe ID komentarza: `alg2_hr_node_c_validation_dag`

**Po ludzku:** Zamraża zależności testów i wymagane check IDs. Test pominięty przez dependency ma status SKIPPED, nie PASS.

**Wejścia:**

- `RESOLVED` z `alg2_c_evaluator_registry` (VA120 · EVALUATOR REGISTRY) przez `alg2_e_c_registry_resolved`.
- `RETRY_ALLOWED` z `alg2_c_validator_retry_budget` (VA160 · VALIDATOR RETRY BUDGET) przez `alg2_e_c_validator_retry`.

**Wyjścia:**

- `schedule immutable required invocation 01` → `alg2_c_v_schema_type` (01 · SCHEMA / TYPE) przez `alg2_e_c_dag_first`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA130 · IMMUTABLE VALIDATION DAG
requiredCheckIds frozen · dependency skip = SKIPPED
terminal result: evidence/applicability/versions/hashes/diagnostics/retry
```

</details>

### HR-299 · `alg2_c_va021` — VA021 · MIGRATE_SCHEMA_IN_ISOLATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=28200, y=3800`
- Przyszłe ID komentarza: `alg2_hr_node_c_va021`

**Po ludzku:** Migruje schemaVersion wyłącznie w izolowanej kopii i raportuje loss; nigdy nie dotyka oryginalnego kandydata ani canonu.

**Wejścia:**

- `UNSUPPORTED_SCHEMA` z `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_preflight_schema`.

**Wyjścia:**

- `ERROR` → `alg2_c_status_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_migration_error`.
- `LOSSY_REQUIRES_REVIEW` → `alg2_c_status_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_migration_lossy`.
- `MIGRATED` → `alg2_c_snapshot` (VA030 · FREEZE VALIDATION INPUT) przez `alg2_e_c_migration_migrated`.
- `NOT_NEEDED` → `alg2_c_snapshot` (VA030 · FREEZE VALIDATION INPUT) przez `alg2_e_c_migration_not_needed`.
- `UNSUPPORTED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_migration_unsupported`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA021 · MIGRATE_SCHEMA_IN_ISOLATION
copy only · before/after hash · loss report · never canonical
```

</details>

### HR-300 · `alg2_c_v_schema_type` — 01 · SCHEMA / TYPE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=4000`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_schema_type`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 01 · SCHEMA / TYPE. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule immutable required invocation 01` z `alg2_c_validation_dag` (VA130 · IMMUTABLE VALIDATION DAG) przez `alg2_e_c_dag_first`.

**Wyjścia:**

- `schedule next required invocation 02` → `alg2_c_v_patch_operation` (02 · PATCH / OPERATION / PRECONDITION / IDEMPOTENCY) przez `alg2_e_c_validator_01_next`.
- `terminal CheckExecutionResult 01` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_01_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
01 · SCHEMA / TYPE
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-301 · `alg2_c_v_patch_operation` — 02 · PATCH / OPERATION / PRECONDITION / IDEMPOTENCY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=4430`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_patch_operation`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 02 · PATCH / OPERATION / PRECONDITION / IDEMPOTENCY. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 02` z `alg2_c_v_schema_type` (01 · SCHEMA / TYPE) przez `alg2_e_c_validator_01_next`.

**Wyjścia:**

- `schedule next required invocation 03` → `alg2_c_v_graph_identity` (03 · GRAPH / REFERENCE / IDENTITY) przez `alg2_e_c_validator_02_next`.
- `terminal CheckExecutionResult 02` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_02_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
02 · PATCH / OPERATION / PRECONDITION / IDEMPOTENCY
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-302 · `alg2_c_v_graph_identity` — 03 · GRAPH / REFERENCE / IDENTITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=4860`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_graph_identity`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 03 · GRAPH / REFERENCE / IDENTITY. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 03` z `alg2_c_v_patch_operation` (02 · PATCH / OPERATION / PRECONDITION / IDEMPOTENCY) przez `alg2_e_c_validator_02_next`.

**Wyjścia:**

- `schedule next required invocation 04` → `alg2_c_v_authority_policy` (04 · AUTHORITY / POLICY / PROVENANCE) przez `alg2_e_c_validator_03_next`.
- `terminal CheckExecutionResult 03` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_03_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
03 · GRAPH / REFERENCE / IDENTITY
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-303 · `alg2_c_v_authority_policy` — 04 · AUTHORITY / POLICY / PROVENANCE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=5290`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_authority_policy`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 04 · AUTHORITY / POLICY / PROVENANCE. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 04` z `alg2_c_v_graph_identity` (03 · GRAPH / REFERENCE / IDENTITY) przez `alg2_e_c_validator_03_next`.

**Wyjścia:**

- `schedule next required invocation 05` → `alg2_c_v_token_contracts` (05 · TOKEN CONTRACTS) przez `alg2_e_c_validator_04_next`.
- `terminal CheckExecutionResult 04` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_04_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
04 · AUTHORITY / POLICY / PROVENANCE
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-304 · `alg2_c_v_token_contracts` — 05 · TOKEN CONTRACTS

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=5720`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_token_contracts`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 05 · TOKEN CONTRACTS. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 05` z `alg2_c_v_authority_policy` (04 · AUTHORITY / POLICY / PROVENANCE) przez `alg2_e_c_validator_04_next`.

**Wyjścia:**

- `schedule next required invocation 06` → `alg2_c_v_component_contracts` (06 · COMPONENT / VARIANT / SLOT / STATE) przez `alg2_e_c_validator_05_next`.
- `terminal CheckExecutionResult 05` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_05_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
05 · TOKEN CONTRACTS
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-305 · `alg2_c_v_component_contracts` — 06 · COMPONENT / VARIANT / SLOT / STATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=6150`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_component_contracts`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 06 · COMPONENT / VARIANT / SLOT / STATE. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 06` z `alg2_c_v_token_contracts` (05 · TOKEN CONTRACTS) przez `alg2_e_c_validator_05_next`.

**Wyjścia:**

- `schedule next required invocation 07` → `alg2_c_v_flow_task` (07 · FLOW / STATE / CONTENT / TASK SUPPORT) przez `alg2_e_c_validator_06_next`.
- `terminal CheckExecutionResult 06` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_06_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
06 · COMPONENT / VARIANT / SLOT / STATE
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-306 · `alg2_c_v_flow_task` — 07 · FLOW / STATE / CONTENT / TASK SUPPORT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=6580`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_flow_task`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 07 · FLOW / STATE / CONTENT / TASK SUPPORT. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 07` z `alg2_c_v_component_contracts` (06 · COMPONENT / VARIANT / SLOT / STATE) przez `alg2_e_c_validator_06_next`.

**Wyjścia:**

- `schedule next required invocation 08` → `alg2_c_v_layout_solve` (08 · DETERMINISTIC LAYOUT SOLVE) przez `alg2_e_c_validator_07_next`.
- `terminal CheckExecutionResult 07` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_07_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
07 · FLOW / STATE / CONTENT / TASK SUPPORT
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-307 · `alg2_c_v_layout_solve` — 08 · DETERMINISTIC LAYOUT SOLVE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=7010`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_layout_solve`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 08 · DETERMINISTIC LAYOUT SOLVE. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 08` z `alg2_c_v_flow_task` (07 · FLOW / STATE / CONTENT / TASK SUPPORT) przez `alg2_e_c_validator_07_next`.

**Wyjścia:**

- `schedule next required invocation 09` → `alg2_c_v_geometry_preservation` (09 · LAYOUT / GEOMETRY / PRESERVATION) przez `alg2_e_c_validator_08_next`.
- `terminal CheckExecutionResult 08` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_08_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
08 · DETERMINISTIC LAYOUT SOLVE
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-308 · `alg2_c_v_geometry_preservation` — 09 · LAYOUT / GEOMETRY / PRESERVATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=7440`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_geometry_preservation`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 09 · LAYOUT / GEOMETRY / PRESERVATION. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 09` z `alg2_c_v_layout_solve` (08 · DETERMINISTIC LAYOUT SOLVE) przez `alg2_e_c_validator_08_next`.

**Wyjścia:**

- `schedule next required invocation 10` → `alg2_c_v_responsive_robustness` (10 · RESPONSIVE / CONTENT ROBUSTNESS) przez `alg2_e_c_validator_09_next`.
- `terminal CheckExecutionResult 09` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_09_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
09 · LAYOUT / GEOMETRY / PRESERVATION
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-309 · `alg2_c_v_responsive_robustness` — 10 · RESPONSIVE / CONTENT ROBUSTNESS

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=7870`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_responsive_robustness`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 10 · RESPONSIVE / CONTENT ROBUSTNESS. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 10` z `alg2_c_v_geometry_preservation` (09 · LAYOUT / GEOMETRY / PRESERVATION) przez `alg2_e_c_validator_09_next`.

**Wyjścia:**

- `schedule next required invocation 11` → `alg2_c_v_machine_a11y` (11 · MACHINE ACCESSIBILITY) przez `alg2_e_c_validator_10_next`.
- `terminal CheckExecutionResult 10` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_10_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
10 · RESPONSIVE / CONTENT ROBUSTNESS
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-310 · `alg2_c_v_machine_a11y` — 11 · MACHINE ACCESSIBILITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=8300`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_machine_a11y`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 11 · MACHINE ACCESSIBILITY. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 11` z `alg2_c_v_responsive_robustness` (10 · RESPONSIVE / CONTENT ROBUSTNESS) przez `alg2_e_c_validator_10_next`.

**Wyjścia:**

- `schedule next required invocation 12` → `alg2_c_v_manual_requirements` (12 · MANUAL-REVIEW REQUIREMENT CONSTRUCTION) przez `alg2_e_c_validator_11_next`.
- `terminal CheckExecutionResult 11` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_11_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
11 · MACHINE ACCESSIBILITY
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-311 · `alg2_c_v_manual_requirements` — 12 · MANUAL-REVIEW REQUIREMENT CONSTRUCTION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=8730`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_manual_requirements`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 12 · MANUAL-REVIEW REQUIREMENT CONSTRUCTION. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 12` z `alg2_c_v_machine_a11y` (11 · MACHINE ACCESSIBILITY) przez `alg2_e_c_validator_11_next`.

**Wyjścia:**

- `schedule next required invocation 13` → `alg2_c_v_regression_fidelity` (13 · REGRESSION / FIDELITY / COLLATERAL IMPACT) przez `alg2_e_c_validator_12_next`.
- `terminal CheckExecutionResult 12` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_12_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
12 · MANUAL-REVIEW REQUIREMENT CONSTRUCTION
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-312 · `alg2_c_v_regression_fidelity` — 13 · REGRESSION / FIDELITY / COLLATERAL IMPACT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=9160`
- Przyszłe ID komentarza: `alg2_hr_node_c_v_regression_fidelity`

**Po ludzku:** Jeden z trzynastu wymaganych walidatorów: 13 · REGRESSION / FIDELITY / COLLATERAL IMPACT. Zapisuje PASS/FAIL/SKIPPED/UNKNOWN/ERROR razem z dowodem, wersją ewaluatora i hashami; nie podejmuje sam decyzji o commicie.

**Wejścia:**

- `schedule next required invocation 13` z `alg2_c_v_manual_requirements` (12 · MANUAL-REVIEW REQUIREMENT CONSTRUCTION) przez `alg2_e_c_validator_12_next`.

**Wyjścia:**

- `terminal CheckExecutionResult 13` → `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_validator_13_barrier`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
13 · REGRESSION / FIDELITY / COLLATERAL IMPACT
PASS | FAIL | SKIPPED | UNKNOWN | ERROR
applicability · evidence · evaluator/invocation versions
input/output hashes · diagnostics · retryCount
```

</details>

### HR-313 · `alg2_c_validation_barrier` — VA140 · VALIDATION BARRIER

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=9200`
- Przyszłe ID komentarza: `alg2_hr_node_c_validation_barrier`

**Po ludzku:** Czeka na dokładnie 13 terminalnych CheckExecutionResult i nie pozwala zgubić lub zduplikować walidatora.

**Wejścia:**

- `terminal CheckExecutionResult 01` z `alg2_c_v_schema_type` (01 · SCHEMA / TYPE) przez `alg2_e_c_validator_01_barrier`.
- `terminal CheckExecutionResult 02` z `alg2_c_v_patch_operation` (02 · PATCH / OPERATION / PRECONDITION / IDEMPOTENCY) przez `alg2_e_c_validator_02_barrier`.
- `terminal CheckExecutionResult 03` z `alg2_c_v_graph_identity` (03 · GRAPH / REFERENCE / IDENTITY) przez `alg2_e_c_validator_03_barrier`.
- `terminal CheckExecutionResult 04` z `alg2_c_v_authority_policy` (04 · AUTHORITY / POLICY / PROVENANCE) przez `alg2_e_c_validator_04_barrier`.
- `terminal CheckExecutionResult 05` z `alg2_c_v_token_contracts` (05 · TOKEN CONTRACTS) przez `alg2_e_c_validator_05_barrier`.
- `terminal CheckExecutionResult 06` z `alg2_c_v_component_contracts` (06 · COMPONENT / VARIANT / SLOT / STATE) przez `alg2_e_c_validator_06_barrier`.
- `terminal CheckExecutionResult 07` z `alg2_c_v_flow_task` (07 · FLOW / STATE / CONTENT / TASK SUPPORT) przez `alg2_e_c_validator_07_barrier`.
- `terminal CheckExecutionResult 08` z `alg2_c_v_layout_solve` (08 · DETERMINISTIC LAYOUT SOLVE) przez `alg2_e_c_validator_08_barrier`.
- `terminal CheckExecutionResult 09` z `alg2_c_v_geometry_preservation` (09 · LAYOUT / GEOMETRY / PRESERVATION) przez `alg2_e_c_validator_09_barrier`.
- `terminal CheckExecutionResult 10` z `alg2_c_v_responsive_robustness` (10 · RESPONSIVE / CONTENT ROBUSTNESS) przez `alg2_e_c_validator_10_barrier`.
- `terminal CheckExecutionResult 11` z `alg2_c_v_machine_a11y` (11 · MACHINE ACCESSIBILITY) przez `alg2_e_c_validator_11_barrier`.
- `terminal CheckExecutionResult 12` z `alg2_c_v_manual_requirements` (12 · MANUAL-REVIEW REQUIREMENT CONSTRUCTION) przez `alg2_e_c_validator_12_barrier`.
- `terminal CheckExecutionResult 13` z `alg2_c_v_regression_fidelity` (13 · REGRESSION / FIDELITY / COLLATERAL IMPACT) przez `alg2_e_c_validator_13_barrier`.

**Wyjścia:**

- `all 13 required invocation IDs terminal` → `alg2_c_coverage` (VA150 · COVERAGE) przez `alg2_e_c_barrier_coverage`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA140 · VALIDATION BARRIER
wait until all immutable requiredCheckIds terminal
exact join = 13 CheckExecutionResult records
```

</details>

### HR-314 · `alg2_c_coverage` — VA150 · COVERAGE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=9700`
- Przyszłe ID komentarza: `alg2_hr_node_c_coverage`

**Po ludzku:** Przepuszcza dalej tylko COMPLETE. Każdy required fail, skipped, unknown, error, timeout lub missing ma osobną ścieżkę.

**Wejścia:**

- `all 13 required invocation IDs terminal` z `alg2_c_validation_barrier` (VA140 · VALIDATION BARRIER) przez `alg2_e_c_barrier_coverage`.

**Wyjścia:**

- `COMPLETE` → `alg2_c_ev010` (EV010 · IMMUTABLE EvaluationVector) przez `alg2_e_c_coverage_complete`.
- `REQUIRED_ERROR` → `alg2_c_validator_retry_budget` (VA160 · VALIDATOR RETRY BUDGET) przez `alg2_e_c_coverage_error`.
- `REQUIRED_FAIL` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_coverage_fail`.
- `REQUIRED_MISSING` → `alg2_c_validator_retry_budget` (VA160 · VALIDATOR RETRY BUDGET) przez `alg2_e_c_coverage_missing`.
- `REQUIRED_SKIPPED` → `alg2_c_validator_retry_budget` (VA160 · VALIDATOR RETRY BUDGET) przez `alg2_e_c_coverage_skipped`.
- `REQUIRED_TIMEOUT` → `alg2_c_validator_retry_budget` (VA160 · VALIDATOR RETRY BUDGET) przez `alg2_e_c_coverage_timeout`.
- `REQUIRED_UNKNOWN` → `alg2_c_validator_retry_budget` (VA160 · VALIDATOR RETRY BUDGET) przez `alg2_e_c_coverage_unknown`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA150 · COVERAGE
COMPLETE | REQUIRED_FAIL | REQUIRED_SKIPPED | REQUIRED_UNKNOWN
REQUIRED_ERROR | REQUIRED_TIMEOUT | REQUIRED_MISSING
```

</details>

### HR-315 · `alg2_c_validator_retry_budget` — VA160 · VALIDATOR RETRY BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=39800, y=9700`
- Przyszłe ID komentarza: `alg2_hr_node_c_validator_retry_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: RETRY_ALLOWED | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `REQUIRED_ERROR` z `alg2_c_coverage` (VA150 · COVERAGE) przez `alg2_e_c_coverage_error`.
- `REQUIRED_MISSING` z `alg2_c_coverage` (VA150 · COVERAGE) przez `alg2_e_c_coverage_missing`.
- `REQUIRED_SKIPPED` z `alg2_c_coverage` (VA150 · COVERAGE) przez `alg2_e_c_coverage_skipped`.
- `REQUIRED_TIMEOUT` z `alg2_c_coverage` (VA150 · COVERAGE) przez `alg2_e_c_coverage_timeout`.
- `REQUIRED_UNKNOWN` z `alg2_c_coverage` (VA150 · COVERAGE) przez `alg2_e_c_coverage_unknown`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_validator_exhausted`.
- `RETRY_ALLOWED` → `alg2_c_validation_dag` (VA130 · IMMUTABLE VALIDATION DAG) przez `alg2_e_c_validator_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VA160 · VALIDATOR RETRY BUDGET
RETRY_ALLOWED | EXHAUSTED
only typed retryable invocations; bounded
```

</details>

### HR-316 · `alg2_c_ev010` — EV010 · IMMUTABLE EvaluationVector

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=10200`
- Przyszłe ID komentarza: `alg2_hr_node_c_ev010`

**Po ludzku:** Buduje EvaluationVector po nazwanych cechach, zakresach i evaluatorach. Nie liczy jednego overallScore.

**Wejścia:**

- `COMPLETE` z `alg2_c_coverage` (VA150 · COVERAGE) przez `alg2_e_c_coverage_complete`.

**Wyjścia:**

- `immutable vector; no overallScore` → `alg2_c_ev020` (EV020 · ORACLE DECISION) przez `alg2_e_c_eval_oracle`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EV010 · IMMUTABLE EvaluationVector
named construct/scope/origin/evaluator version
hard · soft · unknown · uncertainty · population/rater
disagreement · NOT_MEASURED · no universal scalar
```

</details>

### HR-317 · `alg2_c_ev020` — EV020 · ORACLE DECISION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=10700`
- Przyszłe ID komentarza: `alg2_hr_node_c_ev020`

**Po ludzku:** Sprawdza niezależność i kalibrację oracle. Ten sam model nie może wygenerować, skrytykować, wybrać i ostatecznie potwierdzić własnej pracy.

**Wejścia:**

- `immutable vector; no overallScore` z `alg2_c_ev010` (EV010 · IMMUTABLE EvaluationVector) przez `alg2_e_c_eval_oracle`.

**Wyjścia:**

- `CIRCULAR` → `alg2_c_review_requirement` (EV025 · HumanReviewRequirement) przez `alg2_e_c_oracle_circular`.
- `CLEAR` → `alg2_c_review_requirement` (EV025 · HumanReviewRequirement) przez `alg2_e_c_oracle_clear`.
- `CONFLICTING` → `alg2_c_review_requirement` (EV025 · HumanReviewRequirement) przez `alg2_e_c_oracle_conflicting`.
- `NO_INDEPENDENT_ORACLE` → `alg2_c_review_requirement` (EV025 · HumanReviewRequirement) przez `alg2_e_c_oracle_no_oracle`.
- `UNCALIBRATED` → `alg2_c_review_requirement` (EV025 · HumanReviewRequirement) przez `alg2_e_c_oracle_uncalibrated`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EV020 · ORACLE DECISION
CLEAR | CIRCULAR | CONFLICTING | UNCALIBRATED | NO_INDEPENDENT_ORACLE
```

</details>

### HR-318 · `alg2_c_review_requirement` — EV025 · HumanReviewRequirement

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=11200`
- Przyszłe ID komentarza: `alg2_hr_node_c_review_requirement`

**Po ludzku:** Tworzy wersjonowane wymaganie manual review z rolą, zakresem, hashami, authority i expiry.

**Wejścia:**

- `CIRCULAR` z `alg2_c_ev020` (EV020 · ORACLE DECISION) przez `alg2_e_c_oracle_circular`.
- `CLEAR` z `alg2_c_ev020` (EV020 · ORACLE DECISION) przez `alg2_e_c_oracle_clear`.
- `CONFLICTING` z `alg2_c_ev020` (EV020 · ORACLE DECISION) przez `alg2_e_c_oracle_conflicting`.
- `NO_INDEPENDENT_ORACLE` z `alg2_c_ev020` (EV020 · ORACLE DECISION) przez `alg2_e_c_oracle_no_oracle`.
- `UNCALIBRATED` z `alg2_c_ev020` (EV020 · ORACLE DECISION) przez `alg2_e_c_oracle_uncalibrated`.

**Wyjścia:**

- `durable exact-hash review; NONE_REQUIRED synthesizes bound PASS` → `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_materialize`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EV025 · HumanReviewRequirement
role/population · task/construct · risk · candidateId · artifactHash
reviewMaterialHash · authority · expiry · binding
```

</details>

### HR-319 · `alg2_c_awaiting_manual_review` — AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=31800, y=11700`
- Przyszłe ID komentarza: `alg2_hr_node_c_awaiting_manual_review`

**Po ludzku:** Trwały checkpoint oczekiwania na wymagany osąd człowieka; nie jest wynikiem końcowym C.

**Wejścia:**

- `ABSTAIN` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_abstain`.
- `BLOCKING_REVIEW` z `alg2_c_ev030` (EV030 · HARD GATE) przez `alg2_e_c_hard_gate_review`.
- `EXPIRED` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_expired`.
- `MISSING` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_missing`.
- `STALE_HASH` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_stale`.
- `TAKE_OVER` z `alg2_c_preview_command` (PV010 · PREVIEW COMMAND) przez `alg2_e_c_preview_takeover`.
- `TIE` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_tie`.
- `TIMEOUT` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_timeout`.
- `TIMEOUT` z `alg2_c_manual_resume_command` (MANUAL REVIEW RESUME COMMAND) przez `alg2_e_c_manual_resume_timeout`.
- `UNAUTHORIZED` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_unauthorized`.
- `UNCERTAIN` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_uncertain`.

**Wyjścia:**

- `AWAITING_MANUAL_REVIEW` → `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_c_manual_checkpoint`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT
review requirement + candidate/artifact/review hashes · authority · expiry
linked resumable stage=C; never a DecisionResult
```

</details>

### HR-320 · `alg2_c_review_outcome` — EV026 · REVIEW OUTCOME

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=11700`
- Przyszłe ID komentarza: `alg2_hr_node_c_review_outcome`

**Po ludzku:** Zachowuje PASS, FAIL, TIE, UNCERTAIN, ABSTAIN i wszystkie błędy bindingu jako różne stany.

**Wejścia:**

- `durable exact-hash review; NONE_REQUIRED synthesizes bound PASS` z `alg2_c_review_requirement` (EV025 · HumanReviewRequirement) przez `alg2_e_c_review_materialize`.

**Wyjścia:**

- `ABSTAIN` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_review_abstain`.
- `CANCELLED` → `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_c_review_cancelled`.
- `EXPIRED` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_review_expired`.
- `FAIL` → `alg2_c_status_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_review_fail`.
- `MISSING` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_review_missing`.
- `PASS` → `alg2_c_review_binding` (EV027 · PASS BINDING CHECK) przez `alg2_e_c_review_pass`.
- `STALE_HASH` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_review_stale`.
- `TIE` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_review_tie`.
- `TIMEOUT` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_review_timeout`.
- `UNAUTHORIZED` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_review_unauthorized`.
- `UNCERTAIN` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_review_uncertain`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EV026 · REVIEW OUTCOME
PASS | FAIL | TIE | UNCERTAIN | ABSTAIN | MISSING
STALE_HASH | UNAUTHORIZED | EXPIRED | CANCELLED | TIMEOUT
```

</details>

### HR-321 · `alg2_c_manual_resume_command` — MANUAL REVIEW RESUME COMMAND

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=31800, y=12200`
- Przyszłe ID komentarza: `alg2_hr_node_c_manual_resume_command`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: DECIDE | REJECT | STEER | CANCEL | TIMEOUT | REAUTHORIZE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `RESUME_MANUAL_REVIEW` z `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_c_resume_manual_review`.

**Wyjścia:**

- `CANCEL` → `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_c_manual_resume_cancel`.
- `DECIDE` → `alg2_c_review_binding` (EV027 · PASS BINDING CHECK) przez `alg2_e_c_manual_resume_decide`.
- `REAUTHORIZE` → `alg2_c_review_binding` (EV027 · PASS BINDING CHECK) przez `alg2_e_c_manual_resume_reauthorize`.
- `REJECT` → `alg2_c_status_rejected` (DecisionResult.REJECTED) przez `alg2_e_c_manual_resume_reject`.
- `STEER` → `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_c_manual_resume_steer`.
- `TIMEOUT` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_manual_resume_timeout`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
MANUAL REVIEW RESUME COMMAND
DECIDE | REJECT | STEER | CANCEL | TIMEOUT | REAUTHORIZE
DECIDE/REAUTHORIZE must recheck exact hash + authority + expiry
```

</details>

### HR-322 · `alg2_c_review_binding` — EV027 · PASS BINDING CHECK

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=12200`
- Przyszłe ID komentarza: `alg2_hr_node_c_review_binding`

**Po ludzku:** Sprawdza, czy review dotyczy dokładnie aktualnego artefaktu, właściwego reviewer authority i niewygasłego requestu.

**Wejścia:**

- `DECIDE` z `alg2_c_manual_resume_command` (MANUAL REVIEW RESUME COMMAND) przez `alg2_e_c_manual_resume_decide`.
- `PASS` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_pass`.
- `REAUTHORIZE` z `alg2_c_manual_resume_command` (MANUAL REVIEW RESUME COMMAND) przez `alg2_e_c_manual_resume_reauthorize`.

**Wyjścia:**

- `EXPIRED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_review_binding_expired`.
- `STALE_HASH` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_review_binding_stale`.
- `UNAUTHORIZED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_review_binding_unauthorized`.
- `VALID` → `alg2_c_ev030` (EV030 · HARD GATE) przez `alg2_e_c_review_binding_valid`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EV027 · PASS BINDING CHECK
VALID | STALE_HASH | UNAUTHORIZED | EXPIRED
exact hash + authority + expiry dominate PASS
```

</details>

### HR-323 · `alg2_c_ev030` — EV030 · HARD GATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=12700`
- Przyszłe ID komentarza: `alg2_hr_node_c_ev030`

**Po ludzku:** Hard gate blokuje kandydatów z obowiązkowym defektem. Estetyka ani soft score nie mogą skompensować hard fail.

**Wejścia:**

- `VALID` z `alg2_c_review_binding` (EV027 · PASS BINDING CHECK) przez `alg2_e_c_review_binding_valid`.

**Wyjścia:**

- `BLOCKING_REVIEW` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_hard_gate_review`.
- `INELIGIBLE_HARD_FAIL` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_hard_gate_ineligible`.
- `PASS` → `alg2_c_post_gate_context` (EV031 · LINEAGE / POST-HARD-GATE ROUTER) przez `alg2_e_c_hard_gate_pass`.
- `REPAIRABLE_HARD_FAIL` → `alg2_c_post_gate_context` (EV031 · LINEAGE / POST-HARD-GATE ROUTER) przez `alg2_e_c_hard_gate_repairable`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EV030 · HARD GATE
PASS | REPAIRABLE_HARD_FAIL | INELIGIBLE_HARD_FAIL | BLOCKING_REVIEW
```

</details>

### HR-324 · `alg2_c_repair_eligibility` — RP000 · REPAIR ELIGIBILITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=34200, y=13200`
- Przyszłe ID komentarza: `alg2_hr_node_c_repair_eligibility`

**Po ludzku:** Pozwala automatycznie naprawiać tylko mierzalny, lokalny defekt w dozwolonym scope i risk tier.

**Wejścia:**

- `ORIGINAL_REPAIRABLE` z `alg2_c_post_gate_context` (EV031 · LINEAGE / POST-HARD-GATE ROUTER) przez `alg2_e_c_post_original_repairable`.

**Wyjścia:**

- `ELIGIBLE` → `alg2_c_repair_minimal` (RP010 · MINIMAL REPAIR SET) przez `alg2_e_c_repair_eligible`.
- `INELIGIBLE` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_repair_ineligible`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RP000 · REPAIR ELIGIBILITY
ELIGIBLE | INELIGIBLE
measurable · local · permission/risk approved only
```

</details>

### HR-325 · `alg2_c_post_gate_context` — EV031 · LINEAGE / POST-HARD-GATE ROUTER

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=13200`
- Przyszłe ID komentarza: `alg2_hr_node_c_post_gate_context`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: ORIGINAL_PASS | REPAIR_CHILD_PASS | ORIGINAL_REPAIRABLE | REPAIR_CHILD_REPAIRABLE. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `PASS` z `alg2_c_ev030` (EV030 · HARD GATE) przez `alg2_e_c_hard_gate_pass`.
- `REPAIRABLE_HARD_FAIL` z `alg2_c_ev030` (EV030 · HARD GATE) przez `alg2_e_c_hard_gate_repairable`.

**Wyjścia:**

- `ORIGINAL_PASS` → `alg2_c_eligibility` (SL000 · CANDIDATE ELIGIBILITY) przez `alg2_e_c_post_normal`.
- `ORIGINAL_REPAIRABLE` → `alg2_c_repair_eligibility` (RP000 · REPAIR ELIGIBILITY) przez `alg2_e_c_post_original_repairable`.
- `REPAIR_CHILD_PASS` → `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_post_repair`.
- `REPAIR_CHILD_REPAIRABLE` → `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_post_child_repairable`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
EV031 · LINEAGE / POST-HARD-GATE ROUTER
ORIGINAL_PASS | ORIGINAL_REPAIRABLE | REPAIR_CHILD_PASS | REPAIR_CHILD_REPAIRABLE
```

</details>

### HR-326 · `alg2_c_eligibility` — SL000 · CANDIDATE ELIGIBILITY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=13200`
- Przyszłe ID komentarza: `alg2_hr_node_c_eligibility`

**Po ludzku:** Sprawdza wszystkie hard gates, manual outcomes, scope, frozen hashes i jawne unknowns przed selekcją.

**Wejścia:**

- `ORIGINAL_PASS` z `alg2_c_post_gate_context` (EV031 · LINEAGE / POST-HARD-GATE ROUTER) przez `alg2_e_c_post_normal`.
- `STRICT_IMPROVEMENT_NO_REGRESSION` z `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_compare_strict`.

**Wyjścia:**

- `all hard/manual/scope/frozen-hash gates satisfied` → `alg2_c_cardinality` (SL010 · ELIGIBLE CARDINALITY) przez `alg2_e_c_eligibility_cardinality`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SL000 · CANDIDATE ELIGIBILITY
hard gates · manual outcomes · scope · frozen dependency hashes
known unknowns remain explicit
```

</details>

### HR-327 · `alg2_c_repair_minimal` — RP010 · MINIMAL REPAIR SET

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=34200, y=13700`
- Przyszłe ID komentarza: `alg2_hr_node_c_repair_minimal`

**Po ludzku:** Wykonuje krok „RP010 · MINIMAL REPAIR SET” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ELIGIBLE` z `alg2_c_repair_eligibility` (RP000 · REPAIR ELIGIBILITY) przez `alg2_e_c_repair_eligible`.

**Wyjścia:**

- `minimal dependency-closed set` → `alg2_c_rp050` (RP050 · FORBIDDEN REPAIR PATHS) przez `alg2_e_c_repair_minimal_child`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RP010 · MINIMAL REPAIR SET
smallest dependency-closed diagnostic set
```

</details>

### HR-328 · `alg2_c_cardinality` — SL010 · ELIGIBLE CARDINALITY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=13700`
- Przyszłe ID komentarza: `alg2_hr_node_c_cardinality`

**Po ludzku:** Rozróżnia zero, jednego i wielu kwalifikujących się kandydatów; zero nie wybiera arbitralnego zwycięzcy.

**Wejścia:**

- `all hard/manual/scope/frozen-hash gates satisfied` z `alg2_c_eligibility` (SL000 · CANDIDATE ELIGIBILITY) przez `alg2_e_c_eligibility_cardinality`.

**Wyjścia:**

- `MANY` → `alg2_c_pareto` (SL020 · TASK-SCOPED PARETO OUTCOME) przez `alg2_e_c_cardinality_many`.
- `ONE` → `alg2_c_selection_binding` (SL050 · FREEZE SELECTION) przez `alg2_e_c_cardinality_one`.
- `ZERO` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_cardinality_zero`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SL010 · ELIGIBLE CARDINALITY
ZERO | ONE | MANY
```

</details>

### HR-329 · `alg2_c_repair_child` — RP020 · NEW OFF-CANON CHILD

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=34200, y=14200`
- Przyszłe ID komentarza: `alg2_hr_node_c_repair_child`

**Po ludzku:** Tworzy nowego off-canon childa z parentem, diagnostyką i provenance; nie edytuje oryginalnego frozen candidate.

**Wejścia:**

- `WITHIN_BUDGET` z `alg2_c_repair_budget` (RP030 · REPAIR BUDGET) przez `alg2_e_c_repair_budget_within`.

**Wyjścia:**

- `new child + parent/evidence/provenance` → `alg2_c_revalidation_request` (FULL C REVALIDATION REQUEST) przez `alg2_e_c_repair_child_revalidate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RP020 · NEW OFF-CANON CHILD
parent candidate · diagnostic · provenance
never edit canonical or frozen original
```

</details>

### HR-330 · `alg2_c_pareto` — SL020 · TASK-SCOPED PARETO OUTCOME

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=14200`
- Przyszłe ID komentarza: `alg2_hr_node_c_pareto`

**Po ludzku:** Zostawia kandydatów niedominowanych dla nazwanych cech zadania. Nie sprowadza jakości do jednej liczby.

**Wejścia:**

- `MANY` z `alg2_c_cardinality` (SL010 · ELIGIBLE CARDINALITY) przez `alg2_e_c_cardinality_many`.

**Wyjścia:**

- `MANY_NONDOMINATED` → `alg2_c_pairwise` (SL030 · PAIRWISE RESULT) przez `alg2_e_c_pareto_pairwise`.
- `NEED_VALUE_POLICY` → `alg2_c_value_policy_request` (AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST) przez `alg2_e_c_pareto_value`.
- `ONE_NONDOMINATED` → `alg2_c_selection_binding` (SL050 · FREEZE SELECTION) przez `alg2_e_c_pareto_one`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SL020 · TASK-SCOPED PARETO OUTCOME
ONE_NONDOMINATED | MANY_NONDOMINATED | NEED_VALUE_POLICY
named constructs · no universal scalar
```

</details>

### HR-331 · `alg2_c_value_policy_request` — AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=31800, y=14700`
- Przyszłe ID komentarza: `alg2_hr_node_c_value_policy_request`

**Po ludzku:** Wykonuje krok „AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `ABSTAIN` z `alg2_c_pairwise` (SL030 · PAIRWISE RESULT) przez `alg2_e_c_pairwise_abstain`.
- `NEED_VALUE_POLICY` z `alg2_c_pairwise` (SL030 · PAIRWISE RESULT) przez `alg2_e_c_pairwise_need`.
- `NEED_VALUE_POLICY` z `alg2_c_pareto` (SL020 · TASK-SCOPED PARETO OUTCOME) przez `alg2_e_c_pareto_value`.
- `TIE` z `alg2_c_pairwise` (SL030 · PAIRWISE RESULT) przez `alg2_e_c_pairwise_tie`.
- `TIMEOUT` z `alg2_c_value_policy` (SL040 · DURABLE VALUE-POLICY COMMAND) przez `alg2_e_c_value_timeout`.
- `UNCERTAIN` z `alg2_c_pairwise` (SL030 · PAIRWISE RESULT) przez `alg2_e_c_pairwise_uncertain`.

**Wyjścia:**

- `AWAITING_SELECTION` → `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_c_value_request_checkpoint`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST
exact candidate/artifact/validation hashes · authority · expiry
resume supports select/steer/reject/cancel/timeout/reauthorize
```

</details>

### HR-332 · `alg2_c_rp050` — RP050 · FORBIDDEN REPAIR PATHS

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=34200, y=14700`
- Przyszłe ID komentarza: `alg2_hr_node_c_rp050`

**Po ludzku:** Blokuje self-polish bez nowego dowodu, scalar compensation, usuwanie funkcji dla wyniku, identity laundering, scope growth i risk widening.

**Wejścia:**

- `minimal dependency-closed set` z `alg2_c_repair_minimal` (RP010 · MINIMAL REPAIR SET) przez `alg2_e_c_repair_minimal_child`.

**Wyjścia:**

- `ALLOWED` → `alg2_c_repair_budget` (RP030 · REPAIR BUDGET) przez `alg2_e_c_forbidden_allowed`.
- `CONTENT_FUNCTION_REMOVAL` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_forbidden_removal`.
- `HIDDEN_SCALAR_COMPENSATION` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_forbidden_scalar`.
- `IDENTITY_LAUNDERING` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_forbidden_identity`.
- `OUT_OF_GRANT_GROWTH` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_forbidden_grant`.
- `RISK_WIDENING` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_forbidden_risk`.
- `SAME_MODEL_SELF_POLISH` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_forbidden_self`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RP050 · FORBIDDEN REPAIR PATHS
ALLOWED | SAME_MODEL_SELF_POLISH | HIDDEN_SCALAR_COMPENSATION
CONTENT_FUNCTION_REMOVAL | IDENTITY_LAUNDERING
OUT_OF_GRANT_GROWTH | RISK_WIDENING
```

</details>

### HR-333 · `alg2_c_pairwise` — SL030 · PAIRWISE RESULT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=14700`
- Przyszłe ID komentarza: `alg2_hr_node_c_pairwise`

**Po ludzku:** Dla dozwolonych subiektywnych wymiarów wykonuje skalibrowane porównanie pairwise i zachowuje tie/uncertainty/abstention.

**Wejścia:**

- `MANY_NONDOMINATED` z `alg2_c_pareto` (SL020 · TASK-SCOPED PARETO OUTCOME) przez `alg2_e_c_pareto_pairwise`.

**Wyjścia:**

- `ABSTAIN` → `alg2_c_value_policy_request` (AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST) przez `alg2_e_c_pairwise_abstain`.
- `NEED_VALUE_POLICY` → `alg2_c_value_policy_request` (AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST) przez `alg2_e_c_pairwise_need`.
- `SELECTED` → `alg2_c_selection_binding` (SL050 · FREEZE SELECTION) przez `alg2_e_c_pairwise_selected`.
- `TIE` → `alg2_c_value_policy_request` (AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST) przez `alg2_e_c_pairwise_tie`.
- `UNCERTAIN` → `alg2_c_value_policy_request` (AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST) przez `alg2_e_c_pairwise_uncertain`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SL030 · PAIRWISE RESULT
SELECTED | TIE | UNCERTAIN | ABSTAIN | NEED_VALUE_POLICY
calibrated population/rater · randomized/order-swapped · disagreement
```

</details>

### HR-334 · `alg2_c_repair_budget` — RP030 · REPAIR BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=34200, y=15200`
- Przyszłe ID komentarza: `alg2_hr_node_c_repair_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: WITHIN_BUDGET | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `ALLOWED` z `alg2_c_rp050` (RP050 · FORBIDDEN REPAIR PATHS) przez `alg2_e_c_forbidden_allowed`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_repair_budget_exhausted`.
- `WITHIN_BUDGET` → `alg2_c_repair_child` (RP020 · NEW OFF-CANON CHILD) przez `alg2_e_c_repair_budget_within`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RP030 · REPAIR BUDGET
WITHIN_BUDGET | EXHAUSTED
attempts · wall time · token/cost · touched growth · risk tier · no-gain
```

</details>

### HR-335 · `alg2_c_value_policy` — SL040 · DURABLE VALUE-POLICY COMMAND

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=15200`
- Przyszłe ID komentarza: `alg2_hr_node_c_value_policy`

**Po ludzku:** Trwała decyzja użytkownika lub polityki: select, steer, reject, cancel, timeout albo reauthorize.

**Wejścia:**

- `REAUTHORIZED` z `alg2_c_value_reauth_budget` (SL041 · REAUTHORIZE BUDGET) przez `alg2_e_c_value_reauthorized`.
- `RESUME_VALUE_POLICY` z `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_c_resume_value_policy`.

**Wyjścia:**

- `CANCEL` → `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_c_value_cancel`.
- `REAUTHORIZE` → `alg2_c_value_reauth_budget` (SL041 · REAUTHORIZE BUDGET) przez `alg2_e_c_value_reauthorize`.
- `REJECT` → `alg2_c_status_rejected` (DecisionResult.REJECTED) przez `alg2_e_c_value_reject`.
- `SELECT` → `alg2_c_selection_binding` (SL050 · FREEZE SELECTION) przez `alg2_e_c_value_select`.
- `STEER` → `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_c_value_steer`.
- `TIMEOUT` → `alg2_c_value_policy_request` (AWAITING_SELECTION · RESUMABLE VALUE-POLICY REQUEST) przez `alg2_e_c_value_timeout`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SL040 · DURABLE VALUE-POLICY COMMAND
SELECT | STEER | REJECT | CANCEL | TIMEOUT | REAUTHORIZE
```

</details>

### HR-336 · `alg2_c_value_reauth_budget` — SL041 · REAUTHORIZE BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=39800, y=15200`
- Przyszłe ID komentarza: `alg2_hr_node_c_value_reauth_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: REAUTHORIZED | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `REAUTHORIZE` z `alg2_c_value_policy` (SL040 · DURABLE VALUE-POLICY COMMAND) przez `alg2_e_c_value_reauthorize`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_value_reauth_exhausted`.
- `REAUTHORIZED` → `alg2_c_value_policy` (SL040 · DURABLE VALUE-POLICY COMMAND) przez `alg2_e_c_value_reauthorized`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SL041 · REAUTHORIZE BUDGET
REAUTHORIZED | EXHAUSTED
```

</details>

### HR-337 · `alg2_c_repair_compare` — RP040 · PER-CONSTRUCT COMPARISON

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=34200, y=15700`
- Przyszłe ID komentarza: `alg2_hr_node_c_repair_compare`

**Po ludzku:** Kontynuuje tylko przy ścisłej poprawie bez regresji; no gain, oscillation, scope growth i aesthetic-only critique zatrzymują pętlę.

**Wejścia:**

- `REPAIR_CHILD_PASS` z `alg2_c_post_gate_context` (EV031 · LINEAGE / POST-HARD-GATE ROUTER) przez `alg2_e_c_post_repair`.
- `REPAIR_CHILD_REPAIRABLE` z `alg2_c_post_gate_context` (EV031 · LINEAGE / POST-HARD-GATE ROUTER) przez `alg2_e_c_post_child_repairable`.

**Wyjścia:**

- `AESTHETIC_ONLY_CRITIQUE` → `alg2_c_status_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_compare_aesthetic`.
- `BUDGET_EXHAUSTED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_compare_budget`.
- `NO_GAIN` → `alg2_c_status_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_compare_no_gain`.
- `OSCILLATION` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_compare_oscillation`.
- `REGRESSION` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_compare_regression`.
- `RISK_INCREASE` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_compare_risk`.
- `SCOPE_GROWTH` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_compare_scope`.
- `STRICT_IMPROVEMENT_NO_REGRESSION` → `alg2_c_eligibility` (SL000 · CANDIDATE ELIGIBILITY) przez `alg2_e_c_compare_strict`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
RP040 · PER-CONSTRUCT COMPARISON
STRICT_IMPROVEMENT_NO_REGRESSION | NO_GAIN | REGRESSION | OSCILLATION
SCOPE_GROWTH | BUDGET_EXHAUSTED | RISK_INCREASE | AESTHETIC_ONLY_CRITIQUE
```

</details>

### HR-338 · `alg2_c_selection_binding` — SL050 · FREEZE SELECTION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=15700`
- Przyszłe ID komentarza: `alg2_hr_node_c_selection_binding`

**Po ludzku:** Zamraża wybór z dokładnymi candidate/artifact/validation hashes; zmiana któregokolwiek unieważnia wybór.

**Wejścia:**

- `ONE` z `alg2_c_cardinality` (SL010 · ELIGIBLE CARDINALITY) przez `alg2_e_c_cardinality_one`.
- `ONE_NONDOMINATED` z `alg2_c_pareto` (SL020 · TASK-SCOPED PARETO OUTCOME) przez `alg2_e_c_pareto_one`.
- `SELECT` z `alg2_c_value_policy` (SL040 · DURABLE VALUE-POLICY COMMAND) przez `alg2_e_c_value_select`.
- `SELECTED` z `alg2_c_pairwise` (SL030 · PAIRWISE RESULT) przez `alg2_e_c_pairwise_selected`.

**Wyjścia:**

- `exact selection binding current` → `alg2_c_preview_payload` (PV000 · DURABLE PREVIEW) przez `alg2_e_c_selection_preview`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
SL050 · FREEZE SELECTION
exact candidate/artifact/validation hashes
stale selection invalid
```

</details>

### HR-339 · `alg2_c_preview_payload` — PV000 · DURABLE PREVIEW

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=16200`
- Przyszłe ID komentarza: `alg2_hr_node_c_preview_payload`

**Po ludzku:** Buduje zrozumiały preview: semantic diff, impact, evidence, unknowns, ryzyko, alternatywy, koszt i rollback.

**Wejścia:**

- `exact selection binding current` z `alg2_c_selection_binding` (SL050 · FREEZE SELECTION) przez `alg2_e_c_selection_preview`.

**Wyjścia:**

- `durable DRAFT preview package` → `alg2_c_preview_command` (PV010 · PREVIEW COMMAND) przez `alg2_e_c_preview_payload_command`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PV000 · DURABLE PREVIEW
semantic diff · actual impact · provenance/references · coverage
hard/soft/unknowns · manual evidence · risks/loss · alternatives · cost · rollback
```

</details>

### HR-340 · `alg2_c_preview_command` — PV010 · PREVIEW COMMAND

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=16700`
- Przyszłe ID komentarza: `alg2_hr_node_c_preview_command`

**Po ludzku:** Obsługuje accept all/partial, reject, steer, cancel i take over jako jawne, trwałe komendy.

**Wejścia:**

- `durable DRAFT preview package` z `alg2_c_preview_payload` (PV000 · DURABLE PREVIEW) przez `alg2_e_c_preview_payload_command`.

**Wyjścia:**

- `ACCEPT_ALL` → `alg2_c_approval_requirements` (AP000 · POLICY-DERIVED APPROVAL) przez `alg2_e_c_preview_all`.
- `ACCEPT_PARTIAL` → `alg2_c_partial_closure` (PV020 · PARTIAL DEPENDENCY CLOSURE) przez `alg2_e_c_preview_partial`.
- `CANCEL` → `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_c_preview_cancel`.
- `REJECT` → `alg2_c_status_rejected` (DecisionResult.REJECTED) przez `alg2_e_c_preview_reject`.
- `STEER` → `alg2_m_intent` (NORMALIZE INTENT) przez `alg2_e_c_preview_steer`.
- `TAKE_OVER` → `alg2_c_awaiting_manual_review` (AWAITING_MANUAL_REVIEW · DURABLE C CHECKPOINT) przez `alg2_e_c_preview_takeover`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PV010 · PREVIEW COMMAND
ACCEPT_ALL | ACCEPT_PARTIAL | REJECT | STEER | CANCEL | TAKE_OVER
```

</details>

### HR-341 · `alg2_c_partial_closure` — PV020 · PARTIAL DEPENDENCY CLOSURE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=39800, y=16700`
- Przyszłe ID komentarza: `alg2_hr_node_c_partial_closure`

**Po ludzku:** Sprawdza dependency closure częściowego wyboru. Partial tworzy nowego kandydata i wraca przez pełne C.

**Wejścia:**

- `ACCEPT_PARTIAL` z `alg2_c_preview_command` (PV010 · PREVIEW COMMAND) przez `alg2_e_c_preview_partial`.

**Wyjścia:**

- `DEPENDENCY_CLOSED` → `alg2_c_partial_candidate` (PV021 · NEW PARTIAL TRANSACTION/CANDIDATE) przez `alg2_e_c_partial_closed`.
- `EMPTY` → `alg2_c_status_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_partial_empty`.
- `IMPACT_CHANGED` → `alg2_c_status_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_partial_impact`.
- `NOT_CLOSED` → `alg2_c_status_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_partial_not_closed`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PV020 · PARTIAL DEPENDENCY CLOSURE
DEPENDENCY_CLOSED | NOT_CLOSED | IMPACT_CHANGED | EMPTY
```

</details>

### HR-342 · `alg2_c_approval_requirements` — AP000 · POLICY-DERIVED APPROVAL

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=17200`
- Przyszłe ID komentarza: `alg2_hr_node_c_approval_requirements`

**Po ludzku:** Wylicza z polityki, czy approval nie jest potrzebny, jest wymagany czy wręcz zabroniony dla tej operacji.

**Wejścia:**

- `ACCEPT_ALL` z `alg2_c_preview_command` (PV010 · PREVIEW COMMAND) przez `alg2_e_c_preview_all`.

**Wyjścia:**

- `FORBIDDEN` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_approval_forbidden`.
- `NOT_REQUIRED` → `alg2_c_ap_gate` (AP030 · DECISION-TIME REAUTHORIZE) przez `alg2_e_c_approval_not_required`.
- `REQUIRED` → `alg2_c_approval_request` (AP010 · IMMUTABLE APPROVAL REQUEST) przez `alg2_e_c_approval_required`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AP000 · POLICY-DERIVED APPROVAL
NOT_REQUIRED | REQUIRED | FORBIDDEN
```

</details>

### HR-343 · `alg2_c_partial_candidate` — PV021 · NEW PARTIAL TRANSACTION/CANDIDATE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=39800, y=17200`
- Przyszłe ID komentarza: `alg2_hr_node_c_partial_candidate`

**Po ludzku:** Wykonuje krok „PV021 · NEW PARTIAL TRANSACTION/CANDIDATE” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `DEPENDENCY_CLOSED` z `alg2_c_partial_closure` (PV020 · PARTIAL DEPENDENCY CLOSURE) przez `alg2_e_c_partial_closed`.

**Wyjścia:**

- `new partial hash; full C flow` → `alg2_c_revalidation_request` (FULL C REVALIDATION REQUEST) przez `alg2_e_c_partial_revalidate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
PV021 · NEW PARTIAL TRANSACTION/CANDIDATE
new hash + impact; never direct approval/commit
```

</details>

### HR-344 · `alg2_c_approval_request` — AP010 · IMMUTABLE APPROVAL REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=17700`
- Przyszłe ID komentarza: `alg2_hr_node_c_approval_request`

**Po ludzku:** Wiąże prośbę o approval z konkretnym transaction/candidate/artifact/validation/impact i headami.

**Wejścia:**

- `REQUIRED` z `alg2_c_approval_requirements` (AP000 · POLICY-DERIVED APPROVAL) przez `alg2_e_c_approval_required`.

**Wyjścia:**

- `AWAITING_APPROVAL` → `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_c_approval_wait`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AP010 · IMMUTABLE APPROVAL REQUEST
transaction/candidate/artifact/validation/impact/policy/dependency hashes
scope/limits · approver authority · expiry
```

</details>

### HR-345 · `alg2_c_approval_command` — AP020 · APPROVAL COMMAND

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=18200`
- Przyszłe ID komentarza: `alg2_hr_node_c_approval_command`

**Po ludzku:** Obsługuje approve, reject, limits, expiry, revoke i cancel po ponownej autoryzacji approvera.

**Wejścia:**

- `RESUME_APPROVAL` z `alg2_m_resumable_c` (C CHECKPOINT) przez `alg2_e_c_resume_approval`.

**Wyjścia:**

- `APPROVE` → `alg2_c_ap_gate` (AP030 · DECISION-TIME REAUTHORIZE) przez `alg2_e_c_approval_command_approve`.
- `APPROVE_WITH_LIMITS` → `alg2_c_limited_transaction` (AP021 · LIMITS CHANGE SCOPE + TRANSACTION HASH) przez `alg2_e_c_approval_command_limits`.
- `CANCEL` → `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_c_approval_command_cancel`.
- `EXPIRE` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_approval_command_expire`.
- `REJECT` → `alg2_c_status_rejected` (DecisionResult.REJECTED) przez `alg2_e_c_approval_command_reject`.
- `REVOKE` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_approval_command_revoke`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AP020 · APPROVAL COMMAND
APPROVE | REJECT | APPROVE_WITH_LIMITS | EXPIRE | REVOKE | CANCEL
```

</details>

### HR-346 · `alg2_c_limited_transaction` — AP021 · LIMITS CHANGE SCOPE + TRANSACTION HASH

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=39800, y=18200`
- Przyszłe ID komentarza: `alg2_hr_node_c_limited_transaction`

**Po ludzku:** Wykonuje krok „AP021 · LIMITS CHANGE SCOPE + TRANSACTION HASH” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `APPROVE_WITH_LIMITS` z `alg2_c_approval_command` (AP020 · APPROVAL COMMAND) przez `alg2_e_c_approval_command_limits`.

**Wyjścia:**

- `new scope/tx hash; full validation+preview+approval` → `alg2_c_revalidation_request` (FULL C REVALIDATION REQUEST) przez `alg2_e_c_limits_revalidate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AP021 · LIMITS CHANGE SCOPE + TRANSACTION HASH
full validation + preview + newly bound approval
```

</details>

### HR-347 · `alg2_c_ap_gate` — AP030 · DECISION-TIME REAUTHORIZE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=18700`
- Przyszłe ID komentarza: `alg2_hr_node_c_ap_gate`

**Po ludzku:** Tuż przed dalszym krokiem sprawdza aktualność, authority, expiry i revoke approval.

**Wejścia:**

- `APPROVE` z `alg2_c_approval_command` (AP020 · APPROVAL COMMAND) przez `alg2_e_c_approval_command_approve`.
- `NOT_REQUIRED` z `alg2_c_approval_requirements` (AP000 · POLICY-DERIVED APPROVAL) przez `alg2_e_c_approval_not_required`.

**Wyjścia:**

- `CURRENT_VALID` → `alg2_c_cm020` (CM020 · RELOAD AUTHORITATIVE HEADS) przez `alg2_e_c_ap_gate_current`.
- `EXPIRED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_ap_gate_expired`.
- `REVOKED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_ap_gate_revoked`.
- `STALE` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_ap_gate_stale`.
- `UNAUTHORIZED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_ap_gate_unauthorized`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
AP030 · DECISION-TIME REAUTHORIZE
CURRENT_VALID | STALE | UNAUTHORIZED | EXPIRED | REVOKED
```

</details>

### HR-348 · `alg2_c_cm020` — CM020 · RELOAD AUTHORITATIVE HEADS

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=19200`
- Przyszłe ID komentarza: `alg2_hr_node_c_cm020`

**Po ludzku:** Ponownie czyta authoritative canonical, policy i dependency heads bezpośrednio przed przygotowaniem commitu.

**Wejścia:**

- `CURRENT_VALID` z `alg2_c_ap_gate` (AP030 · DECISION-TIME REAUTHORIZE) przez `alg2_e_c_ap_gate_current`.
- `RETRY_ALLOWED` z `alg2_c_cas_reload_budget` (CAS RELOAD BUDGET) przez `alg2_e_c_cas_retry`.

**Wyjścia:**

- `authoritative heads reloaded immediately before preparation` → `alg2_c_cm040` (CM040 · CONCURRENCY CLASS) przez `alg2_e_c_heads_concurrency`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM020 · RELOAD AUTHORITATIVE HEADS
canonical · policy · dependencies immediately before commit preparation
```

</details>

### HR-349 · `alg2_c_cm040` — CM040 · CONCURRENCY CLASS

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=19700`
- Przyszłe ID komentarza: `alg2_hr_node_c_cm040`

**Po ludzku:** Klasyfikuje concurrency i rozdziela unchanged, bezpieczny disjoint rebase, overlap conflict, policy change i uncertainty.

**Wejścia:**

- `authoritative heads reloaded immediately before preparation` z `alg2_c_cm020` (CM020 · RELOAD AUTHORITATIVE HEADS) przez `alg2_e_c_heads_concurrency`.

**Wyjścia:**

- `AUTHORITY_OR_POLICY_CHANGED` → `alg2_m_call_a` (CALL A) przez `alg2_e_c_concurrency_authority`.
- `DISJOINT_SAFE` → `alg2_c_safe_rebase` (CM200 · SAFE REBASE OFF-CANON) przez `alg2_e_c_concurrency_disjoint`.
- `INDETERMINATE` → `alg2_c_status_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_concurrency_indeterminate`.
- `NONNORMATIVE_ALLOWED` → `alg2_c_cm000` (CM000 · IDEMPOTENCY) przez `alg2_e_c_concurrency_nonnormative`.
- `OVERLAP_UNSAFE` → `alg2_c_conflict_workspace` (CF000 · CONFLICT WORKSPACE) przez `alg2_e_c_concurrency_overlap`.
- `SEMANTIC_UNCERTAINTY` → `alg2_c_conflict_workspace` (CF000 · CONFLICT WORKSPACE) przez `alg2_e_c_concurrency_semantic`.
- `UNCHANGED` → `alg2_c_cm000` (CM000 · IDEMPOTENCY) przez `alg2_e_c_concurrency_unchanged`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM040 · CONCURRENCY CLASS
UNCHANGED | NONNORMATIVE_ALLOWED | DISJOINT_SAFE | OVERLAP_UNSAFE
AUTHORITY_OR_POLICY_CHANGED | SEMANTIC_UNCERTAINTY | INDETERMINATE
```

</details>

### HR-350 · `alg2_c_safe_rebase` — CM200 · SAFE REBASE OFF-CANON

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=39800, y=19700`
- Przyszłe ID komentarza: `alg2_hr_node_c_safe_rebase`

**Po ludzku:** Tworzy nowego off-canon kandydata na nowej bazie; jedynym następnym krokiem jest pełna rewalidacja i nowe approval.

**Wejścia:**

- `DISJOINT_SAFE` z `alg2_c_cm040` (CM040 · CONCURRENCY CLASS) przez `alg2_e_c_concurrency_disjoint`.

**Wyjścia:**

- `new base/hash; only full C successor` → `alg2_c_revalidation_request` (FULL C REVALIDATION REQUEST) przez `alg2_e_c_safe_rebase_revalidate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM200 · SAFE REBASE OFF-CANON
new base/hash; only successor = full preflight/validation/preview/approval
```

</details>

### HR-351 · `alg2_c_cm000` — CM000 · IDEMPOTENCY

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=20200`
- Przyszłe ID komentarza: `alg2_hr_node_c_cm000`

**Po ludzku:** Sprawdza exact idempotency key. HIT zwraca poprzedni wynik, IN_FLIGHT obserwuje istniejącą transakcję, tylko MISS idzie do fences.

**Wejścia:**

- `NONNORMATIVE_ALLOWED` z `alg2_c_cm040` (CM040 · CONCURRENCY CLASS) przez `alg2_e_c_concurrency_nonnormative`.
- `UNCHANGED` z `alg2_c_cm040` (CM040 · CONCURRENCY CLASS) przez `alg2_e_c_concurrency_unchanged`.

**Wyjścia:**

- `HIT` → `alg2_c_prior_result_verify` (VERIFY PRIOR AUTHORITATIVE RESULT) przez `alg2_e_c_idempotency_hit`.
- `IN_FLIGHT` → `alg2_c_inflight_observe` (OBSERVE / RECONCILE EXISTING TRANSACTION) przez `alg2_e_c_idempotency_inflight`.
- `MISS` → `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_idempotency_miss`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM000 · IDEMPOTENCY
HIT | IN_FLIGHT | MISS
exact key: run/candidate/base/patch/approval/policy/dependency/intent hashes
```

</details>

### HR-352 · `alg2_c_conflict_workspace` — CF000 · CONFLICT WORKSPACE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=39800, y=20200`
- Przyszłe ID komentarza: `alg2_hr_node_c_conflict_workspace`

**Po ludzku:** Zapisuje konflikt, strony i legalne opcje rozwiązania. Konflikt nie może sam wejść do safe rebase lub commitu.

**Wejścia:**

- `OVERLAP_UNSAFE` z `alg2_c_cm040` (CM040 · CONCURRENCY CLASS) przez `alg2_e_c_concurrency_overlap`.
- `SEMANTIC_UNCERTAINTY` z `alg2_c_cm040` (CM040 · CONCURRENCY CLASS) przez `alg2_e_c_concurrency_semantic`.

**Wyjścia:**

- `CONFLICT_OPEN` → `alg2_c_status_conflict_open` (DecisionResult.CONFLICT_OPEN) przez `alg2_e_c_conflict_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CF000 · CONFLICT WORKSPACE
no safe-rebase ingress; durable conflictId + legal resolution options
```

</details>

### HR-353 · `alg2_c_cm030` — CM030 · FINAL FENCES

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=20700`
- Przyszłe ID komentarza: `alg2_hr_node_c_cm030`

**Po ludzku:** Ostatnie fences sprawdzają cancel, supersession, grant, policy, approval, hashes, readSet i expiry tuż przed permitem.

**Wejścia:**

- `MISS` z `alg2_c_cm000` (CM000 · IDEMPOTENCY) przez `alg2_e_c_idempotency_miss`.

**Wyjścia:**

- `APPROVAL_INVALID` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_fence_approval`.
- `CANCELLED` → `alg2_async_cancel` (CANCEL · AUTHORITATIVE PERSISTENCE-BOUNDARY ROUTER) przez `alg2_e_c_fence_cancelled`.
- `CURRENT` → `alg2_c_cm090` (CM090 · COMMIT PERMIT / CAS LINEARIZATION) przez `alg2_e_c_fence_current`.
- `EXPIRED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_fence_expired`.
- `GRANT_REVOKED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_fence_grant`.
- `HASH_CHANGED` → `alg2_c_status_conflict_open` (DecisionResult.CONFLICT_OPEN) przez `alg2_e_c_fence_hash`.
- `INDETERMINATE` → `alg2_c_status_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_fence_indeterminate`.
- `POLICY_CHANGED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_fence_policy`.
- `READSET_CHANGED` → `alg2_c_status_conflict_open` (DecisionResult.CONFLICT_OPEN) przez `alg2_e_c_fence_readset`.
- `SUPERSEDED` → `alg2_c_status_conflict_open` (DecisionResult.CONFLICT_OPEN) przez `alg2_e_c_fence_superseded`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM030 · FINAL FENCES
CURRENT | CANCELLED | SUPERSEDED | GRANT_REVOKED | POLICY_CHANGED
APPROVAL_INVALID | HASH_CHANGED | READSET_CHANGED | EXPIRED | INDETERMINATE
```

</details>

### HR-354 · `alg2_c_prior_result_verify` — VERIFY PRIOR AUTHORITATIVE RESULT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=39800, y=20700`
- Przyszłe ID komentarza: `alg2_hr_node_c_prior_result_verify`

**Po ludzku:** Wykonuje krok „VERIFY PRIOR AUTHORITATIVE RESULT” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `HIT` z `alg2_c_cm000` (CM000 · IDEMPOTENCY) przez `alg2_e_c_idempotency_hit`.

**Wyjścia:**

- `verified prior authoritative DecisionResult` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_prior_frozen`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
VERIFY PRIOR AUTHORITATIVE RESULT
HIT never calls CM100
```

</details>

### HR-355 · `alg2_c_cm090` — CM090 · COMMIT PERMIT / CAS LINEARIZATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=21200`
- Przyszłe ID komentarza: `alg2_hr_node_c_cm090`

**Po ludzku:** Punkt linearyzacji CAS. Tylko PERMIT_ACQUIRED daje wyłączne prawo wejścia do CM100.

**Wejścia:**

- `CURRENT` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_current`.
- `PERMIT_ACQUIRED_RECHECK` z `alg2_c_permit_lookup` (CM091 · RECONCILE PERMIT STATE) przez `alg2_e_c_permit_lookup_acquired`.
- `RETRY_SAME_PERMIT_KEY` z `alg2_c_persist_retry_budget` (CM131 · SAME-KEY PERSIST RETRY BUDGET) przez `alg2_e_c_persist_retry`.

**Wyjścia:**

- `CAS_MISMATCH` → `alg2_c_cas_reload_budget` (CAS RELOAD BUDGET) przez `alg2_e_c_permit_cas`.
- `DENIED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_permit_denied`.
- `PERMIT_ACQUIRED` → `alg2_c_cm100` (CM100 · SOLE CANONICAL MUTATION) przez `alg2_e_c_permit_acquired`.
- `UNKNOWN` → `alg2_c_permit_lookup` (CM091 · RECONCILE PERMIT STATE) przez `alg2_e_c_permit_unknown`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM090 · COMMIT PERMIT / CAS LINEARIZATION
PERMIT_ACQUIRED | CAS_MISMATCH | DENIED | UNKNOWN
```

</details>

### HR-356 · `alg2_c_inflight_observe` — OBSERVE / RECONCILE EXISTING TRANSACTION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=39800, y=21200`
- Przyszłe ID komentarza: `alg2_hr_node_c_inflight_observe`

**Po ludzku:** Wykonuje krok „OBSERVE / RECONCILE EXISTING TRANSACTION” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `IN_FLIGHT` z `alg2_c_cm000` (CM000 · IDEMPOTENCY) przez `alg2_e_c_idempotency_inflight`.

**Wyjścia:**

- `existing transaction observed; no second commit` → `alg2_c_status_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_inflight_observe_result`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
OBSERVE / RECONCILE EXISTING TRANSACTION
IN_FLIGHT never starts second commit
```

</details>

### HR-357 · `alg2_c_cas_reload_budget` — CAS RELOAD BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=36600, y=21700`
- Przyszłe ID komentarza: `alg2_hr_node_c_cas_reload_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: RETRY_ALLOWED | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `CAS_MISMATCH` z `alg2_c_cm090` (CM090 · COMMIT PERMIT / CAS LINEARIZATION) przez `alg2_e_c_permit_cas`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_c_status_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_cas_exhausted`.
- `RETRY_ALLOWED` → `alg2_c_cm020` (CM020 · RELOAD AUTHORITATIVE HEADS) przez `alg2_e_c_cas_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CAS RELOAD BUDGET
RETRY_ALLOWED | EXHAUSTED
casReloadCount/maxCommitHeadReloads/deadline · canonical-head churn backoff
```

</details>

### HR-358 · `alg2_c_cm100` — CM100 · SOLE CANONICAL MUTATION

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=38200, y=21700`
- Przyszłe ID komentarza: `alg2_hr_node_c_cm100`

**Po ludzku:** Jedyne miejsce zmieniające canonical design. Atomowo zapisuje wersję, idempotency, audit i outbox, ale nie emituje RunOutcome.

**Wejścia:**

- `PERMIT_ACQUIRED` z `alg2_c_cm090` (CM090 · COMMIT PERMIT / CAS LINEARIZATION) przez `alg2_e_c_permit_acquired`.

**Wyjścia:**

- `atomic datastore outcome` → `alg2_c_persistence` (CM110 · PERSISTENCE RESULT) przez `alg2_e_c_cm100_persistence`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM100 · SOLE CANONICAL MUTATION
ONE ATOMIC DATASTORE TRANSACTION writes:
canonical design version/head + transaction/idempotency record
+ CANONICAL_COMMIT_PERSISTED audit/event + idempotent outbox
(memory/bridge/notifications); NEVER emits M RunOutcome
```

</details>

### HR-359 · `alg2_c_permit_lookup` — CM091 · RECONCILE PERMIT STATE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=39800, y=21700`
- Przyszłe ID komentarza: `alg2_hr_node_c_permit_lookup`

**Po ludzku:** Po niepewnym wyniku permitu sprawdza jego authoritative stan zamiast ponawiać próbę na ślepo.

**Wejścia:**

- `UNKNOWN` z `alg2_c_cm090` (CM090 · COMMIT PERMIT / CAS LINEARIZATION) przez `alg2_e_c_permit_unknown`.

**Wyjścia:**

- `FOUND_NOT_ACQUIRED` → `alg2_c_status_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_permit_lookup_absent`.
- `PERMIT_ACQUIRED_RECHECK` → `alg2_c_cm090` (CM090 · COMMIT PERMIT / CAS LINEARIZATION) przez `alg2_e_c_permit_lookup_acquired`.
- `STILL_INDETERMINATE` → `alg2_c_status_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_permit_lookup_indeterminate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM091 · RECONCILE PERMIT STATE
PERMIT_ACQUIRED | FOUND_NOT_ACQUIRED | STILL_INDETERMINATE
```

</details>

### HR-360 · `alg2_c_cancel_after_permit_reconcile` — COMMITTING / RECONCILING · RESUMABLE C

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=27000, y=22000`
- Przyszłe ID komentarza: `alg2_hr_node_c_cancel_after_permit_reconcile`

**Po ludzku:** Po cancel po uzyskaniu permitu najpierw ustala rzeczywisty stan zapisu. Nigdy nie obiecuje CANCELLED_NO_COMMIT bez dowodu.

**Wejścia:**

- `COMMITTING_RECONCILING_RESUME` z `alg2_async_cancel_during` (COMMITTING / RECONCILING · resumable C) przez `alg2_e_cancel_during_c`.

**Wyjścia:**

- `EXACT_TRANSACTION_IDEMPOTENCY_LOOKUP` → `alg2_c_transaction_lookup` (CM121 · EXACT TRANSACTION / IDEMPOTENCY LOOKUP) przez `alg2_e_c_cancel_after_permit_lookup`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
COMMITTING / RECONCILING · RESUMABLE C
permit acquired; persistence unresolved
cancel fences new work; exact transaction/idempotency lookup
FOUND_COMMITTED→verified COMMITTED; FOUND_NOT_COMMITTED→same permit/key finish or typed failure
STILL_INDETERMINATE→bounded lookup; INDETERMINATE only after exhaustion; never CANCELLED_NO_COMMIT
```

</details>

### HR-361 · `alg2_c_persistence` — CM110 · PERSISTENCE RESULT

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=22300`
- Przyszłe ID komentarza: `alg2_hr_node_c_persistence`

**Po ludzku:** Rozróżnia persisted, already persisted, definitely not persisted i unknown; każdy stan ma inną legalną ścieżkę.

**Wejścia:**

- `atomic datastore outcome` z `alg2_c_cm100` (CM100 · SOLE CANONICAL MUTATION) przez `alg2_e_c_cm100_persistence`.

**Wyjścia:**

- `ALREADY_PERSISTED` → `alg2_c_read_after_write` (CM120 · READ AFTER WRITE) przez `alg2_e_c_persistence_already`.
- `DEFINITELY_NOT_PERSISTED` → `alg2_c_persist_retry_budget` (CM131 · SAME-KEY PERSIST RETRY BUDGET) przez `alg2_e_c_persistence_not`.
- `PERSISTED` → `alg2_c_read_after_write` (CM120 · READ AFTER WRITE) przez `alg2_e_c_persistence_persisted`.
- `UNKNOWN` → `alg2_c_transaction_lookup` (CM121 · EXACT TRANSACTION / IDEMPOTENCY LOOKUP) przez `alg2_e_c_persistence_unknown`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM110 · PERSISTENCE RESULT
PERSISTED | ALREADY_PERSISTED | DEFINITELY_NOT_PERSISTED | UNKNOWN
```

</details>

### HR-362 · `alg2_c_transaction_lookup` — CM121 · EXACT TRANSACTION / IDEMPOTENCY LOOKUP

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=39800, y=22300`
- Przyszłe ID komentarza: `alg2_hr_node_c_transaction_lookup`

**Po ludzku:** Wyszukuje dokładny transaction/idempotency record po niepewnym zapisie; blind retry jest zakazany.

**Wejścia:**

- `EXACT_TRANSACTION_IDEMPOTENCY_LOOKUP` z `alg2_c_cancel_after_permit_reconcile` (COMMITTING / RECONCILING · RESUMABLE C) przez `alg2_e_c_cancel_after_permit_lookup`.
- `RETRY_AUTHORITATIVE_LOOKUP` z `alg2_c_reconcile_retry_budget` (CM132 · AUTHORITATIVE RECONCILIATION LOOKUP BUDGET) przez `alg2_e_c_reconcile_retry`.
- `UNKNOWN` z `alg2_c_persistence` (CM110 · PERSISTENCE RESULT) przez `alg2_e_c_persistence_unknown`.

**Wyjścia:**

- `exact transaction/idempotency lookup result` → `alg2_c_reconciliation` (CM130 · AUTHORITATIVE RECONCILIATION) przez `alg2_e_c_lookup_reconcile`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM121 · EXACT TRANSACTION / IDEMPOTENCY LOOKUP
UNKNOWN persistence; never blind retry
```

</details>

### HR-363 · `alg2_c_read_after_write` — CM120 · READ AFTER WRITE

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=22800`
- Przyszłe ID komentarza: `alg2_hr_node_c_read_after_write`

**Po ludzku:** Czyta zapisany head i rekord transakcji, aby potwierdzić, że trwały stan odpowiada oczekiwanemu wynikowi.

**Wejścia:**

- `ALREADY_PERSISTED` z `alg2_c_persistence` (CM110 · PERSISTENCE RESULT) przez `alg2_e_c_persistence_already`.
- `PERSISTED` z `alg2_c_persistence` (CM110 · PERSISTENCE RESULT) przez `alg2_e_c_persistence_persisted`.

**Wyjścia:**

- `MATCH` → `alg2_c_status_committed` (DecisionResult.COMMITTED) przez `alg2_e_c_read_match`.
- `MISMATCH` → `alg2_c_reconciliation` (CM130 · AUTHORITATIVE RECONCILIATION) przez `alg2_e_c_read_mismatch`.
- `UNAVAILABLE` → `alg2_c_reconciliation` (CM130 · AUTHORITATIVE RECONCILIATION) przez `alg2_e_c_read_unavailable`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM120 · READ AFTER WRITE
MATCH | MISMATCH | UNAVAILABLE
```

</details>

### HR-364 · `alg2_c_reconciliation` — CM130 · AUTHORITATIVE RECONCILIATION

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=38200, y=23300`
- Przyszłe ID komentarza: `alg2_hr_node_c_reconciliation`

**Po ludzku:** Rozstrzyga found committed, found not committed i still indeterminate bez zmiany klucza transakcji.

**Wejścia:**

- `exact transaction/idempotency lookup result` z `alg2_c_transaction_lookup` (CM121 · EXACT TRANSACTION / IDEMPOTENCY LOOKUP) przez `alg2_e_c_lookup_reconcile`.
- `MISMATCH` z `alg2_c_read_after_write` (CM120 · READ AFTER WRITE) przez `alg2_e_c_read_mismatch`.
- `UNAVAILABLE` z `alg2_c_read_after_write` (CM120 · READ AFTER WRITE) przez `alg2_e_c_read_unavailable`.

**Wyjścia:**

- `FOUND_COMMITTED` → `alg2_c_status_committed` (DecisionResult.COMMITTED) przez `alg2_e_c_reconcile_committed`.
- `FOUND_NOT_COMMITTED` → `alg2_c_status_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_reconcile_not`.
- `STILL_INDETERMINATE` → `alg2_c_reconcile_retry_budget` (CM132 · AUTHORITATIVE RECONCILIATION LOOKUP BUDGET) przez `alg2_e_c_reconcile_indeterminate`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM130 · AUTHORITATIVE RECONCILIATION
FOUND_COMMITTED → verified COMMITTED
FOUND_NOT_COMMITTED → typed FAILED_NO_COMMIT; same transaction/key, never a new key
STILL_INDETERMINATE → bounded authoritative lookup
```

</details>

### HR-365 · `alg2_c_persist_retry_budget` — CM131 · SAME-KEY PERSIST RETRY BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=39800, y=23300`
- Przyszłe ID komentarza: `alg2_hr_node_c_persist_retry_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: RETRY_SAME_PERMIT_KEY | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `DEFINITELY_NOT_PERSISTED` z `alg2_c_persistence` (CM110 · PERSISTENCE RESULT) przez `alg2_e_c_persistence_not`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_c_status_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_persist_exhausted`.
- `RETRY_SAME_PERMIT_KEY` → `alg2_c_cm090` (CM090 · COMMIT PERMIT / CAS LINEARIZATION) przez `alg2_e_c_persist_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM131 · SAME-KEY PERSIST RETRY BUDGET
RETRY_SAME_PERMIT_KEY | EXHAUSTED
```

</details>

### HR-366 · `alg2_c_reconcile_retry_budget` — CM132 · AUTHORITATIVE RECONCILIATION LOOKUP BUDGET

- Rodzaj: **bramka decyzyjna**
- Pozycja na canvasie: `x=44500, y=23300`
- Przyszłe ID komentarza: `alg2_hr_node_c_reconcile_retry_budget`

**Po ludzku:** To rozgałęzienie wybiera dokładnie jeden wynik na podstawie aktualnych danych. Dozwolone wyjścia: RETRY_AUTHORITATIVE_LOOKUP | EXHAUSTED. Dodatkowa lub zduplikowana krawędź zmieniałaby algorytm.

**Wejścia:**

- `STILL_INDETERMINATE` z `alg2_c_reconciliation` (CM130 · AUTHORITATIVE RECONCILIATION) przez `alg2_e_c_reconcile_indeterminate`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_c_status_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_reconcile_exhausted`.
- `RETRY_AUTHORITATIVE_LOOKUP` → `alg2_c_transaction_lookup` (CM121 · EXACT TRANSACTION / IDEMPOTENCY LOOKUP) przez `alg2_e_c_reconcile_retry`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
CM132 · AUTHORITATIVE RECONCILIATION LOOKUP BUDGET
indeterminateReconciliationLookupCount / maxIndeterminateReconciliationLookups
commit reconciliation deadline + backoff
RETRY_AUTHORITATIVE_LOOKUP | EXHAUSTED
```

</details>

### HR-367 · `alg2_c_status_committed` — DecisionResult.COMMITTED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=41400, y=24400`
- Przyszłe ID komentarza: `alg2_hr_node_c_status_committed`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `AUTHORITATIVE_COMMITTED_ROLLBACK_OFFERED` z `alg2_async_cancel_after` (AUTHORITATIVE COMMITTED + ROLLBACK OFFERED) przez `alg2_e_cancel_after_c`.
- `FOUND_COMMITTED` z `alg2_c_reconciliation` (CM130 · AUTHORITATIVE RECONCILIATION) przez `alg2_e_c_reconcile_committed`.
- `MATCH` z `alg2_c_read_after_write` (CM120 · READ AFTER WRITE) przez `alg2_e_c_read_match`.

**Wyjścia:**

- `COMMITTED` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_status_committed_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.COMMITTED
canonicalVersionChanged=true
```

</details>

### HR-368 · `alg2_c_status_blocked` — DecisionResult.BLOCKED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=30000, y=24500`
- Przyszłe ID komentarza: `alg2_hr_node_c_status_blocked`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `APPROVAL_INVALID` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_approval`.
- `BUDGET_EXHAUSTED` z `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_compare_budget`.
- `CANDIDATE_NOT_FROZEN` z `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_preflight_not_frozen`.
- `CONTENT_FUNCTION_REMOVAL` z `alg2_c_rp050` (RP050 · FORBIDDEN REPAIR PATHS) przez `alg2_e_c_forbidden_removal`.
- `DENIED` z `alg2_c_cm090` (CM090 · COMMIT PERMIT / CAS LINEARIZATION) przez `alg2_e_c_permit_denied`.
- `EXHAUSTED` z `alg2_c_validator_retry_budget` (VA160 · VALIDATOR RETRY BUDGET) przez `alg2_e_c_validator_exhausted`.
- `EXHAUSTED` z `alg2_c_repair_budget` (RP030 · REPAIR BUDGET) przez `alg2_e_c_repair_budget_exhausted`.
- `EXHAUSTED` z `alg2_c_revalidation_request` (FULL C REVALIDATION REQUEST) przez `alg2_e_c_revalidate_exhausted`.
- `EXHAUSTED` z `alg2_c_value_reauth_budget` (SL041 · REAUTHORIZE BUDGET) przez `alg2_e_c_value_reauth_exhausted`.
- `EXPIRE` z `alg2_c_approval_command` (AP020 · APPROVAL COMMAND) przez `alg2_e_c_approval_command_expire`.
- `EXPIRED` z `alg2_c_review_binding` (EV027 · PASS BINDING CHECK) przez `alg2_e_c_review_binding_expired`.
- `EXPIRED` z `alg2_c_ap_gate` (AP030 · DECISION-TIME REAUTHORIZE) przez `alg2_e_c_ap_gate_expired`.
- `EXPIRED` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_expired`.
- `FORBIDDEN` z `alg2_c_approval_requirements` (AP000 · POLICY-DERIVED APPROVAL) przez `alg2_e_c_approval_forbidden`.
- `GRANT_REVOKED` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_grant`.
- `HIDDEN_SCALAR_COMPENSATION` z `alg2_c_rp050` (RP050 · FORBIDDEN REPAIR PATHS) przez `alg2_e_c_forbidden_scalar`.
- `IDENTITY_LAUNDERING` z `alg2_c_rp050` (RP050 · FORBIDDEN REPAIR PATHS) przez `alg2_e_c_forbidden_identity`.
- `INELIGIBLE` z `alg2_c_repair_eligibility` (RP000 · REPAIR ELIGIBILITY) przez `alg2_e_c_repair_ineligible`.
- `INELIGIBLE_HARD_FAIL` z `alg2_c_ev030` (EV030 · HARD GATE) przez `alg2_e_c_hard_gate_ineligible`.
- `OSCILLATION` z `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_compare_oscillation`.
- `OUT_OF_GRANT_GROWTH` z `alg2_c_rp050` (RP050 · FORBIDDEN REPAIR PATHS) przez `alg2_e_c_forbidden_grant`.
- `OUTSIDE_GRANT` z `alg2_c_impact` (VA050 · IMPACT INTEGRITY) przez `alg2_e_c_impact_outside`.
- `POLICY_CHANGED` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_policy`.
- `REGRESSION` z `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_compare_regression`.
- `REQUIRED_FAIL` z `alg2_c_coverage` (VA150 · COVERAGE) przez `alg2_e_c_coverage_fail`.
- `REQUIRED_MISSING` z `alg2_c_evaluator_registry` (VA120 · EVALUATOR REGISTRY) przez `alg2_e_c_registry_missing`.
- `REVOKE` z `alg2_c_approval_command` (AP020 · APPROVAL COMMAND) przez `alg2_e_c_approval_command_revoke`.
- `REVOKED` z `alg2_c_ap_gate` (AP030 · DECISION-TIME REAUTHORIZE) przez `alg2_e_c_ap_gate_revoked`.
- `RISK_INCREASE` z `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_compare_risk`.
- `RISK_WIDENING` z `alg2_c_rp050` (RP050 · FORBIDDEN REPAIR PATHS) przez `alg2_e_c_forbidden_risk`.
- `SAME_MODEL_SELF_POLISH` z `alg2_c_rp050` (RP050 · FORBIDDEN REPAIR PATHS) przez `alg2_e_c_forbidden_self`.
- `SCOPE_GROWTH` z `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_compare_scope`.
- `STALE` z `alg2_c_ap_gate` (AP030 · DECISION-TIME REAUTHORIZE) przez `alg2_e_c_ap_gate_stale`.
- `STALE_HASH` z `alg2_c_review_binding` (EV027 · PASS BINDING CHECK) przez `alg2_e_c_review_binding_stale`.
- `UNAUTHORIZED` z `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_preflight_unauthorized`.
- `UNAUTHORIZED` z `alg2_c_review_binding` (EV027 · PASS BINDING CHECK) przez `alg2_e_c_review_binding_unauthorized`.
- `UNAUTHORIZED` z `alg2_c_ap_gate` (AP030 · DECISION-TIME REAUTHORIZE) przez `alg2_e_c_ap_gate_unauthorized`.
- `UNCALIBRATED` z `alg2_c_evaluator_registry` (VA120 · EVALUATOR REGISTRY) przez `alg2_e_c_registry_uncalibrated`.
- `UNSUPPORTED` z `alg2_c_va021` (VA021 · MIGRATE_SCHEMA_IN_ISOLATION) przez `alg2_e_c_migration_unsupported`.
- `VERSION_MISMATCH` z `alg2_c_evaluator_registry` (VA120 · EVALUATOR REGISTRY) przez `alg2_e_c_registry_version`.
- `ZERO` z `alg2_c_cardinality` (SL010 · ELIGIBLE CARDINALITY) przez `alg2_e_c_cardinality_zero`.

**Wyjścia:**

- `BLOCKED` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_status_blocked_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.BLOCKED
canonicalVersionChanged=false
```

</details>

### HR-369 · `alg2_c_status_preview_ready` — DecisionResult.PREVIEW_READY

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=41400, y=24820`
- Przyszłe ID komentarza: `alg2_hr_node_c_status_preview_ready`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `AESTHETIC_ONLY_CRITIQUE` z `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_compare_aesthetic`.
- `EMPTY` z `alg2_c_partial_closure` (PV020 · PARTIAL DEPENDENCY CLOSURE) przez `alg2_e_c_partial_empty`.
- `IMPACT_CHANGED` z `alg2_c_partial_closure` (PV020 · PARTIAL DEPENDENCY CLOSURE) przez `alg2_e_c_partial_impact`.
- `LOSSY_REQUIRES_REVIEW` z `alg2_c_va021` (VA021 · MIGRATE_SCHEMA_IN_ISOLATION) przez `alg2_e_c_migration_lossy`.
- `NO_GAIN` z `alg2_c_repair_compare` (RP040 · PER-CONSTRUCT COMPARISON) przez `alg2_e_c_compare_no_gain`.
- `NOT_CLOSED` z `alg2_c_partial_closure` (PV020 · PARTIAL DEPENDENCY CLOSURE) przez `alg2_e_c_partial_not_closed`.

**Wyjścia:**

- `PREVIEW_READY` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_status_preview_ready_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.PREVIEW_READY
canonicalVersionChanged=false
```

</details>

### HR-370 · `alg2_c_status_rejected` — DecisionResult.REJECTED

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=41400, y=25240`
- Przyszłe ID komentarza: `alg2_hr_node_c_status_rejected`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `REJECT` z `alg2_c_value_policy` (SL040 · DURABLE VALUE-POLICY COMMAND) przez `alg2_e_c_value_reject`.
- `REJECT` z `alg2_c_preview_command` (PV010 · PREVIEW COMMAND) przez `alg2_e_c_preview_reject`.
- `REJECT` z `alg2_c_approval_command` (AP020 · APPROVAL COMMAND) przez `alg2_e_c_approval_command_reject`.
- `REJECT` z `alg2_c_manual_resume_command` (MANUAL REVIEW RESUME COMMAND) przez `alg2_e_c_manual_resume_reject`.

**Wyjścia:**

- `REJECTED` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_status_rejected_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.REJECTED
canonicalVersionChanged=false
```

</details>

### HR-371 · `alg2_c_status_cancelled_no_commit` — DecisionResult.CANCELLED_NO_COMMIT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=41400, y=25660`
- Przyszłe ID komentarza: `alg2_hr_node_c_status_cancelled_no_commit`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `AUTHORITATIVE_CANCELLED_NO_COMMIT` z `alg2_async_cancel_before` (CANCELLED_NO_COMMIT) przez `alg2_e_cancel_before_c`.
- `CANCELLED` z `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_preflight_cancelled`.

**Wyjścia:**

- `CANCELLED_NO_COMMIT` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_status_cancelled_no_commit_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.CANCELLED_NO_COMMIT
canonicalVersionChanged=false
```

</details>

### HR-372 · `alg2_c_result_freeze` — FREEZE DecisionResult

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=43000, y=25800`
- Przyszłe ID komentarza: `alg2_hr_node_c_result_freeze`

**Po ludzku:** Zamraża jeden DecisionResult z hashami, evidence IDs, authoritative status i recovery options.

**Wejścia:**

- `BLOCKED` z `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_status_blocked_freeze`.
- `CANCELLED_NO_COMMIT` z `alg2_c_status_cancelled_no_commit` (DecisionResult.CANCELLED_NO_COMMIT) przez `alg2_e_c_status_cancelled_no_commit_freeze`.
- `COMMITTED` z `alg2_c_status_committed` (DecisionResult.COMMITTED) przez `alg2_e_c_status_committed_freeze`.
- `CONFLICT_OPEN` z `alg2_c_status_conflict_open` (DecisionResult.CONFLICT_OPEN) przez `alg2_e_c_status_conflict_open_freeze`.
- `FAILED_NO_COMMIT` z `alg2_c_status_failed_no_commit` (DecisionResult.FAILED_NO_COMMIT) przez `alg2_e_c_status_failed_no_commit_freeze`.
- `INDETERMINATE` z `alg2_c_status_indeterminate` (DecisionResult.INDETERMINATE) przez `alg2_e_c_status_indeterminate_freeze`.
- `PREVIEW_READY` z `alg2_c_status_preview_ready` (DecisionResult.PREVIEW_READY) przez `alg2_e_c_status_preview_ready_freeze`.
- `REJECTED` z `alg2_c_status_rejected` (DecisionResult.REJECTED) przez `alg2_e_c_status_rejected_freeze`.
- `verified prior authoritative DecisionResult` z `alg2_c_prior_result_verify` (VERIFY PRIOR AUTHORITATIVE RESULT) przez `alg2_e_c_prior_frozen`.

**Wyjścia:**

- `frozen authoritative DecisionResult` → `alg2_c_result_router` (EXACT DecisionResult ROUTER) przez `alg2_e_c_freeze_router`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FREEZE DecisionResult
canonical/transaction/candidate IDs · validation/approval/conflict/diagnostic/review IDs
audit/outbox IDs · recovery options · authoritative status
```

</details>

### HR-373 · `alg2_c_status_conflict_open` — DecisionResult.CONFLICT_OPEN

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=41400, y=26080`
- Przyszłe ID komentarza: `alg2_hr_node_c_status_conflict_open`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `CONFLICT_OPEN` z `alg2_c_conflict_workspace` (CF000 · CONFLICT WORKSPACE) przez `alg2_e_c_conflict_result`.
- `HASH_CHANGED` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_hash`.
- `READSET_CHANGED` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_readset`.
- `STALE_OR_SUPERSEDED` z `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_preflight_stale`.
- `SUPERSEDED` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_superseded`.

**Wyjścia:**

- `CONFLICT_OPEN` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_status_conflict_open_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.CONFLICT_OPEN
canonicalVersionChanged=false
```

</details>

### HR-374 · `alg2_c_status_failed_no_commit` — DecisionResult.FAILED_NO_COMMIT

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=41400, y=26920`
- Przyszłe ID komentarza: `alg2_hr_node_c_status_failed_no_commit`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `ERROR` z `alg2_c_va021` (VA021 · MIGRATE_SCHEMA_IN_ISOLATION) przez `alg2_e_c_migration_error`.
- `EXHAUSTED` z `alg2_c_persist_retry_budget` (CM131 · SAME-KEY PERSIST RETRY BUDGET) przez `alg2_e_c_persist_exhausted`.
- `FAIL` z `alg2_c_review_outcome` (EV026 · REVIEW OUTCOME) przez `alg2_e_c_review_fail`.
- `FOUND_NOT_ACQUIRED` z `alg2_c_permit_lookup` (CM091 · RECONCILE PERMIT STATE) przez `alg2_e_c_permit_lookup_absent`.
- `FOUND_NOT_COMMITTED` z `alg2_c_reconciliation` (CM130 · AUTHORITATIVE RECONCILIATION) przez `alg2_e_c_reconcile_not`.
- `INTEGRITY_MISMATCH` z `alg2_c_preflight` (VA010 · PREFLIGHT) przez `alg2_e_c_preflight_integrity`.
- `RESOLVER_DIVERGENCE` z `alg2_c_impact` (VA050 · IMPACT INTEGRITY) przez `alg2_e_c_impact_divergence`.

**Wyjścia:**

- `FAILED_NO_COMMIT` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_status_failed_no_commit_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.FAILED_NO_COMMIT
canonicalVersionChanged=false
```

</details>

### HR-375 · `alg2_c_status_indeterminate` — DecisionResult.INDETERMINATE

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=41400, y=27340`
- Przyszłe ID komentarza: `alg2_hr_node_c_status_indeterminate`

**Po ludzku:** Buduje jawny status/wynik wraz z przyczyną, diagnostyką i informacją o zmianie canonical version. Nie wolno zamienić go na inny wynik bez przejścia przez router.

**Wejścia:**

- `EXHAUSTED` z `alg2_c_cas_reload_budget` (CAS RELOAD BUDGET) przez `alg2_e_c_cas_exhausted`.
- `EXHAUSTED` z `alg2_c_reconcile_retry_budget` (CM132 · AUTHORITATIVE RECONCILIATION LOOKUP BUDGET) przez `alg2_e_c_reconcile_exhausted`.
- `existing transaction observed; no second commit` z `alg2_c_inflight_observe` (OBSERVE / RECONCILE EXISTING TRANSACTION) przez `alg2_e_c_inflight_observe_result`.
- `INDETERMINATE` z `alg2_c_impact` (VA050 · IMPACT INTEGRITY) przez `alg2_e_c_impact_indeterminate`.
- `INDETERMINATE` z `alg2_c_cm040` (CM040 · CONCURRENCY CLASS) przez `alg2_e_c_concurrency_indeterminate`.
- `INDETERMINATE` z `alg2_c_cm030` (CM030 · FINAL FENCES) przez `alg2_e_c_fence_indeterminate`.
- `STILL_INDETERMINATE` z `alg2_c_permit_lookup` (CM091 · RECONCILE PERMIT STATE) przez `alg2_e_c_permit_lookup_indeterminate`.

**Wyjścia:**

- `INDETERMINATE` → `alg2_c_result_freeze` (FREEZE DecisionResult) przez `alg2_e_c_status_indeterminate_freeze`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
DecisionResult.INDETERMINATE
canonicalVersionChanged=unknown
```

</details>

### HR-376 · `alg2_c_revalidation_request` — FULL C REVALIDATION REQUEST

- Rodzaj: **krok wykonawczy albo blok kontraktu**
- Pozycja na canvasie: `x=27000, y=29200`
- Przyszłe ID komentarza: `alg2_hr_node_c_revalidation_request`

**Po ludzku:** Wykonuje krok „FULL C REVALIDATION REQUEST” na danych z opisanych wejść. Rezultat może przejść wyłącznie przez nazwane krawędzie wyjściowe; błąd, brak lub niepewność zachowują własny typ.

**Wejścia:**

- `new base/hash; only full C successor` z `alg2_c_safe_rebase` (CM200 · SAFE REBASE OFF-CANON) przez `alg2_e_c_safe_rebase_revalidate`.
- `new child + parent/evidence/provenance` z `alg2_c_repair_child` (RP020 · NEW OFF-CANON CHILD) przez `alg2_e_c_repair_child_revalidate`.
- `new partial hash; full C flow` z `alg2_c_partial_candidate` (PV021 · NEW PARTIAL TRANSACTION/CANDIDATE) przez `alg2_e_c_partial_revalidate`.
- `new scope/tx hash; full validation+preview+approval` z `alg2_c_limited_transaction` (AP021 · LIMITS CHANGE SCOPE + TRANSACTION HASH) przez `alg2_e_c_limits_revalidate`.

**Wyjścia:**

- `EXHAUSTED` → `alg2_c_status_blocked` (DecisionResult.BLOCKED) przez `alg2_e_c_revalidate_exhausted`.
- `REVALIDATE_FULL_C` → `alg2_c_va000` (VA000 · DECISION REQUEST) przez `alg2_e_c_revalidate_full`.

<details><summary>Oryginalny tekst techniczny z canvasa</summary>

```text
FULL C REVALIDATION REQUEST
new candidate/base/hash; invalidate old evidence/approval
return through VA000 preflight + 13-way barrier + preview
```

</details>

## Kontrola kompletności

- Bloki udokumentowane: 376/376.
- Strzałki uwzględnione: 775/775.
- Każda strzałka występuje w katalogu przy źródle jako wyjście i przy celu jako wejście, o ile oba końce są wykonywalnymi blokami.
- Po każdej zmianie finalnego canvasa należy ponownie uruchomić generator i przejrzeć diff opisów kuratorskich.

