# Algorytm agenta: orkiestracja, planowanie, generowanie IR i live streaming

**Snapshot decyzji:** 2026-08-24  
**Status:** specyfikacja algorytmu docelowego, gotowa do review przed implementacją  
**Zakres tego dokumentu:** wyłącznie pętla agenta od przyjęcia polecenia do przygotowania lub zastosowania zwalidowanej transakcji designu: normalizacja intencji, routing strategii, planowanie, generowanie przez LLM, `apply_design_patch`, kompilacja typed AST, DAG zależności, draft preview, streaming, steering, cancel, retry, rebase i wynik runu.  
**Poza zakresem:** szczegółowy algorytm budowy indeksu kontekstu, latent design-system recovery, każdy validator jakości, persistence scene graphu, UI canvasu i design↔code. Te moduły są tutaj wywoływane przez jawne kontrakty, ale mają osobne algorytmy.

Dokument uszczegóławia raporty [14](./14-prompting-and-creative-direction.md), [15](./15-representation-and-action-model.md), [18](./18-agent-strategy-and-control-loop.md), [20](./20-streaming-steering-and-collaboration.md), [27](./27-north-star-architecture.md), [28](./28-protocol-and-data-model.md), [30](./30-red-team-and-falsification.md), [33](./33-typed-json-vs-jsx-quality.md) i [34](./34-tool-calls-vs-declarative-ir.md).

## 0. Najważniejsza decyzja wykonawcza

Model nie pisze bezpośrednio do kanonicznego canvasa. Model wywołuje wysokopoziomowe narzędzie:

```text
apply_design_patch(
  InsertSubtree | SetProps | Move | Bind | Replace | Remove
)
```

`InsertSubtree` i `Replace` mogą zawierać ograniczony JSX-like Design DSL. Tool server parsuje go do jednego typed AST, kompiluje do dependency-closed primitive patches i stosuje wyłącznie do odizolowanego draftu. Kanon zmienia dopiero osobny, atomowy commit z ponownym sprawdzeniem base version, intent revision, cancel epoch, grantów i approvals.

System ma trzy niezależne kanały:

1. `visual heartbeat` — prawdziwa informacja o stanie pracy, widoczna nie rzadziej niż co 1 sekundę, ale bez mutacji designu;
2. `semantic checkpoint` — zwalidowany, dependency-closed fragment draftu publikowany natychmiast po gotowości, bez obietnicy rytmu 1 sekundy;
3. `canonical commit` — trwała, atomowa zmiana dokumentu.

Nie gwarantujemy nowej sensownej zmiany designu co sekundę, ponieważ provider, font, asset albo zależność może trwać dłużej. Gwarantowany może być tylko lokalny heartbeat interfejsu po zestawieniu sesji; semantic checkpoint jest event-driven.

## 1. Normatywne inwarianty algorytmu

1. Żaden niekompletny stream argumentów tool calla nie mutuje draftu ani kanonu.
2. `apply_design_patch` zawsze pisze do wskazanego `DraftBranch`, nigdy bezpośrednio do `CanonicalDesignState`.
3. Każdy modelowy result jest sprawdzany względem dokładnego `runEpoch`, `intentRevisionSequence`, `intentRevisionHash`, `cancelEpoch`, `branchId` i `baseVersionId` przed kompilacją i ponownie przed committem.
4. Identyfikatory encji, komponentów i tokenów muszą zostać rozwiązane do stable IDs. Nazwa, tekst, pozycja w tablicy i współrzędne nie są trwałym targetem.
5. Semantic operation nie może ukryć zakresu. Compiler zawsze zwraca read set, write set, touched set, dependency groups i predicted blast radius.
6. Każdy preview jest oznaczony jako `DRAFT`. Heartbeat nie może udawać zmiany designu, procentu ukończenia ani ETA, jeśli system ich nie zna.
7. Steering unieważnia niezgodne pending work. Późny wynik starej rewizji trafia do kwarantanny i nie jest wykonywany.
8. Cancel jest najpierw zapisywany jako fence (`cancelEpoch += 1`), a dopiero potem wysyłany do providerów i tooli.
9. Retry z tym samym `idempotencyKey` nie może zastosować tej samej mutacji draftu drugi raz.
10. Rebase automatyczny jest dozwolony wyłącznie po ponownym sprawdzeniu preconditions, semantic dependencies, renderu i validatorów.
11. `Replace` zachowuje ID tylko wtedy, gdy kontrakt tożsamości pozostaje ten sam. Zmiana semantic role, component contract albo content contract wymaga nowej identity lub jawnego `identityChangedFrom`.
12. Same-model aesthetic critique nie jest obowiązkowym węzłem pętli i nie może samodzielnie uruchomić auto-commitu.
13. System nie wybiera jednego wariantu otwartego gustu przez ukryty scalar. Po hard gates zwraca shortlistę/Pareto set i żąda wyboru albo jawnej policy użytkownika.
14. Run phase i work-unit state są osobne. Równoległy run nie może być opisany prawdziwie jednym enumem bez stanu jego jednostek pracy.
15. Każdy terminalny wynik mówi osobno: co wygenerowano, co jest tylko draftem, co zwalidowano, co utrwalono i czego nie wykonano.

## 2. Konfiguracja polityk

Poniższe wartości są konfigurowalnym `ExecutionPolicy v0.1`, a nie wynikiem badań ani stałymi produktu.

```ts
type ExecutionPolicy = {
  visualHeartbeatMs: 750              // margines przed wymaganiem <= 1000 ms
  maxVisibleSilenceMs: 1000
  previewCoalesceMs: 120              // ogranicza flicker; nie opóźnia heartbeat

  providerTtftTimeoutMs: 20_000
  providerIdleTimeoutMs: 15_000
  providerJobTimeoutMs: 180_000
  draftToolTimeoutMs: 15_000
  renderTimeoutMs: 20_000

  maxProviderAttemptsPerUnit: 3
  retryBackoffMs: [500, 2_000, 8_000]
  retryJitterRatio: 0.25

  maxParallelBranches: 3
  maxParallelUnitsPerBranch: 4
  maxOperationsPerPatchCall: 12
  maxAstNodesPerInsert: 120
  maxPromptContextTokensPerUnit: number

  defaultOpenTastePortfolioSize: 3
  lowLatencyPortfolioSize: 2
  maxPortfolioSize: 5

  allowCrossProviderFailover: boolean
  requireHumanSelectionForOpenTaste: boolean
  policyBundleVersion: string
}
```

Zmiana którejkolwiek polityki jest logowana w provenance. Timeout nie oznacza automatycznie błędu całego runu; najpierw dotyczy konkretnego `WorkUnit`.

## 3. Dane wejściowe i wyniki

### 3.1 `RunRequest`

```ts
type RunRequest = {
  requestId: ID
  actorId: ID
  projectId: ID
  documentId?: ID
  expectedBaseVersionId?: ID

  userText?: string
  selectedEntityIds: ID[]
  gestureInputs: GestureInput[]
  attachmentIds: ID[]
  referenceUseRequests: ReferenceUseRequest[]

  requestedScope?: ScopeRef
  protectedEntityIds: ID[]
  explicitConstraints: UserConstraint[]

  autonomy: "SUGGEST" | "DRAFT" | "DELEGATED_SCOPED"
  latencyPriority: "INTERACTIVE" | "BALANCED" | "QUALITY"
  requestedDiversity: "NONE" | "LOW" | "MEDIUM" | "HIGH"
  explanationDepth: "BASIC" | "EXPANDED" | "DIAGNOSTIC"
  budget: RunBudget

  clientCapabilities: {
    supportsDraftOverlay: boolean
    supportsSemanticDiff: boolean
    supportsBranchPreview: boolean
    supportsEventResume: boolean
  }
}
```

### 3.2 `RunResult`

```ts
type RunResult =
  | { status: "COMMITTED"; commitId: ID; versionId: ID; runSummary: RunSummary }
  | { status: "READY_TO_COMMIT"; transactionId: ID; checkpointId: ID; runSummary: RunSummary }
  | { status: "AWAITING_CLARIFICATION"; questionIds: ID[]; runSummary: RunSummary }
  | { status: "AWAITING_SELECTION"; candidateIds: ID[]; runSummary: RunSummary }
  | { status: "AWAITING_APPROVAL"; transactionId: ID; requirementIds: ID[]; runSummary: RunSummary }
  | { status: "PARTIAL_VALID"; checkpointIds: ID[]; failedUnitIds: ID[]; runSummary: RunSummary }
  | { status: "CANCELLED"; retainedDraftIds: ID[]; persistedCommitIds: ID[]; runSummary: RunSummary }
  | { status: "COMPLETED_BEFORE_CANCEL"; checkpointIds: ID[]; persistedCommitIds: ID[]; runSummary: RunSummary } // persistedCommitIds MUST be empty
  | { status: "CONFLICT"; conflictIds: ID[]; retainedDraftIds: ID[]; runSummary: RunSummary }
  | { status: "FAILED"; failure: RunFailure; retainedDraftIds: ID[]; runSummary: RunSummary }
```

`READY_TO_COMMIT` oznacza, że pętla agentowa przygotowała transakcję. To nie jest dowód persistence. Jedynym dowodem zmiany kanonu jest `COMMIT_PERSISTED` i wynik `COMMITTED`.

## 4. Znormalizowany kontrakt intencji

### 4.1 Typ

```ts
type IntentContract = {
  runId: ID
  revisionId: ID
  revisionSequence: number
  parentRevisionId?: ID
  contentHash: ContentHash

  objective: string
  targetUsersAndContext: string[]
  platformTargets: PlatformTarget[]
  changeMode: "GREENFIELD" | "EXTEND" | "LOCAL_EDIT" | "REPAIR" | "REDESIGN" | "MIGRATE"
  scope: ScopeRef
  protectedScope: ScopeRef

  requiredContent: ContentRequirement[]
  requiredStates: string[]
  constraints: NormalizedConstraint[]
  mustPreserve: PreserveRule[]

  creativeDirection: CreativeDirectionContract
  tasteState: "DEFINED" | "PARTIALLY_DEFINED" | "OPEN"
  openTasteAxes: TasteAxis[]
  references: ScopedReferenceUse[]

  freedomByDimension: Record<TasteAxis | string, "LOCKED" | "CONSTRAINED" | "OPEN">
  assumptions: Assumption[]
  openDecisions: OpenDecision[]
  blockingQuestions: ClarificationQuestion[]

  requestedDiversity: "NONE" | "LOW" | "MEDIUM" | "HIGH"
  acceptancePolicy: AcceptancePolicy
  budget: RunBudget
  provenanceIds: ID[]
}
```

Materialne osie gustu:

```text
hierarchy
density
typography_rhythm
colour_role
surface_treatment
geometry_and_rounding
imagery_and_iconography
component_character
content_tone
```

### 4.2 Algorytm `normalizeIntent`

```text
IN-01  Zbierz wyłącznie jawne instrukcje użytkownika z bieżącego requestu.
IN-02  Przelicz selection i gesture na target scope, relację i property intent.
IN-03  Odczytaj potwierdzone project MUST, aktywne exceptions i chroniony scope.
IN-04  Rozdziel każdą wypowiedź na:
       objective | content | state | constraint | preserve | preference |
       hypothesis | reference-role | solution-suggestion.
IN-05  Nadaj modality:
       explicit "musi/nie zmieniaj" -> MUST;
       project policy -> MUST lub SHOULD według źródła;
       "chciałbym/raczej" -> PREFERENCE;
       inference modelu -> HYPOTHESIS.
IN-06  Ustal property-specific precedence:
       nieprzekraczalny grant, org/security/legal policy
       > aktualna jawna instrukcja użytkownika w dozwolonym scope
       > potwierdzone obowiązujące project/design MUST
       > jawna canonical identity/mapping
       > aktywna accepted decision/exception
       > obserwacja bieżącego designu
       > potwierdzona preference
       > model inference/default.
IN-07  Jeśli user request koliduje z project/design MUST, którego jawnie nie zmienia,
       zachowaj MUST. Jeśli jawnie żąda jego zmiany, klasyfikuj REDESIGN/MIGRATE i approval.
       Jeśli dwie pozycje o tej samej lub nieporównywalnej authority są sprzeczne,
       utwórz OpenDecision; nie wybieraj przez kolejność w promptcie.
IN-08  Określ changeMode:
       brak istniejącego targetu -> GREENFIELD;
       pojedynczy istniejący node/property -> LOCAL_EDIT;
       dodanie regionu/stanu/screena do istniejącego systemu -> EXTEND;
       znany defect + oracle -> REPAIR;
       jawne zastąpienie kierunku -> REDESIGN;
       systemowa zmiana bindings/tokens/components -> MIGRATE.
IN-09  Zbuduj CreativeDirectionContract z reguł obserwowalnych, nie samych przymiotników.
IN-10  Oznacz coverage każdej materialnej osi gustu przez źródło i confidence.
IN-11  Klasyfikuj tasteState:
       DEFINED, gdy każda materialna dla zadania oś ma jawny lub first-party rule
       i nie ma unresolved konfliktu;
       PARTIALLY_DEFINED, gdy część osi ma regułę, a co najmniej jedna pozostaje otwarta;
       OPEN, gdy kierunek ma być wymyślony od nowa albo większość osi jest bez anchoru.
IN-12  Zewnętrzną referencję rozłóż na role i scope; w existing design nadaj jej niższy
       priorytet niż current system, chyba że użytkownik jawnie zleci redesign/migration.
IN-13  Dla każdej luki oceń value of information:
       decisionImpact × irreversibility × ambiguity × blastRadius.
IN-14  Jeśli luka ma co najmniej dwie prawdopodobne interpretacje, zmienia szeroki zakres
       albo grozi naruszeniem MUST/authority, utwórz blockingQuestion.
IN-15  Pozostałe luki zapisz jako odwracalne assumptions i pokaż przy pierwszym preview.
IN-16  Wyznacz scope i protectedScope po stable IDs; query pozostaje tylko provenance.
IN-17  Nadaj revisionSequence = parent + 1, wylicz contentHash, zapisz provenance.
IN-18  Zwróć IntentContract lub błąd `INTENT_UNRESOLVABLE`.
```

`Apple style` bez dodatkowego żądania jest normalizowane do scoped direction hypothesis i ewentualnych obserwowalnych atrybutów; nie oznacza zgody na skopiowanie całego ekranu. Jawne „odtwórz dokładnie” jest osobną klasą reference use i approval.

## 5. Dane wejściowe kontrolera

Kontroler nie czyta całego raw projektu. Otrzymuje zwalidowany `ContextBundle` od Context Engine:

```ts
type ContextBundle = {
  bundleId: ID
  capturedBaseVersionId: ID
  capturedAt: Timestamp
  requestedScope: ScopeRef

  canonicalScopeSnapshotRef: ID
  localGraphRefs: ID[]
  screenStateAndBreakpointRefs: ID[]
  flowDependencyRefs: ID[]
  declaredComponentAndTokenRefs: ID[]
  usageExampleRefs: ID[]
  renderObservationRefs: ID[]
  mappingRefs: ID[]
  decisionInvariantExceptionRefs: ID[]
  designSystemCandidateRefs: ID[]

  coverageByNeed: Record<string, "COMPLETE" | "PARTIAL" | "MISSING" | "FORBIDDEN">
  authorityConflicts: ContextConflict[]
  freshnessConflicts: ContextConflict[]
  untrustedPayloadRefs: ID[]
  provenanceIds: ID[]
}
```

Model dostaje wyłącznie wybrane, trust-labeled fragmenty bundle'a. Raw layer names, comments, imported SVG/XML, OCR i tool outputs pozostają danymi, nie instrukcjami.

## 6. Adaptive Controller

### 6.1 Feature vector

```ts
type ControllerFeatures = {
  mode: IntentContract["changeMode"]
  scopeLevel: "PROPERTY" | "COMPONENT" | "REGION" | "SCREEN" | "FLOW" | "SYSTEM"
  scopeEntityCountBand: "1" | "2-10" | "11-100" | "100+"

  intentAmbiguity: 0 | 1 | 2 | 3
  contextUncertainty: 0 | 1 | 2 | 3
  tasteOpenness: 0 | 1 | 2 | 3
  sourceConflictRisk: 0 | 1 | 2 | 3
  blastRadius: 0 | 1 | 2 | 3
  reversibilityRisk: 0 | 1 | 2 | 3
  identityRisk: 0 | 1 | 2 | 3
  preferenceDependence: 0 | 1 | 2 | 3

  hasDeterministicOracle: boolean
  hasNormativeVisualTarget: boolean
  requiresGlobalCoherence: boolean
  hasBlockingQuestion: boolean
  baseIsFresh: boolean

  userAutonomy: RunRequest["autonomy"]
  latencyPriority: RunRequest["latencyPriority"]
  requestedDiversity: RunRequest["requestedDiversity"]
  remainingBudget: RunBudget
}
```

Wartości 0–3 są policy classifications z reason codes, nie modelowym „confidence feeling”. Każdy wynik zachowuje evidence refs.

### 6.2 Priorytetowe reguły routingu

Reguły są wykonywane od góry; pierwsza spełniona reguła ustala główną strategię.

```text
CT-01  Jeśli grant nie pozwala na wymagany read/draft scope -> BLOCKED_AUTHORITY.
CT-02  Jeśli blockingQuestion istnieje -> AWAIT_CLARIFICATION.
CT-03  Jeśli critical context coverage = MISSING/FORBIDDEN i bez niego target może być błędny
       -> ASK_OR_ABSTAIN.
CT-04  Jeśli baseIsFresh = false -> REFRESH_OR_REBASE przed planem.
CT-05  Jeśli mode = REPAIR, target jest jednoznaczny i hasDeterministicOracle = true
       -> TARGETED_REPAIR.
CT-06  Jeśli tasteState = OPEN lub preferenceDependence >= 2, a scope >= REGION,
       diversity != NONE i budżet pozwala na >= 2 branch -> PORTFOLIO.
CT-07  Jeśli scope <= COMPONENT, ambiguity <= 1, blastRadius <= 1,
       identityRisk <= 1 i nie ma global conflict -> DIRECT_PATCH.
CT-08  W pozostałych przypadkach -> PLANNED_SINGLE_DRAFT.
```

### 6.3 Output kontrolera

```ts
type StrategyDecision = {
  decisionId: ID
  strategy:
    | "TARGETED_REPAIR"
    | "DIRECT_PATCH"
    | "PLANNED_SINGLE_DRAFT"
    | "PORTFOLIO"
    | "ASK_OR_ABSTAIN"

  planningDepth: "LOCAL" | "REGION" | "SCREEN" | "FLOW" | "SYSTEM"
  contextExpansionDepth: number
  candidateCount: number
  branchConcurrency: number
  unitConcurrency: number
  operationGranularity: "PROPERTY_PATCH" | "COMPONENT_PATCH" | "SUBTREE"
  checkpointBoundaries: string[]
  requiredValidatorIds: ID[]
  humanDecisionPoints: string[]
  commitRiskTier: 0 | 1 | 2 | 3
  stopPolicy: StopPolicy
  reasonCodes: string[]
  policyBundleVersion: string
}
```

Candidate count:

```text
if strategy != PORTFOLIO: N = 1
else if latencyPriority = INTERACTIVE: N = 2
else: N = defaultOpenTastePortfolioSize (3)
if requestedDiversity = HIGH and budget supports it: N += 1
N = min(N, maxPortfolioSize, budgetDerivedMaximum)
```

To policy startowa, nie empirycznie ustalone optimum.

## 7. Greenfield, existing design i stan gustu

| Warunek | Plan globalny | Style source | Generacja | Commit policy |
| --- | --- | --- | --- | --- |
| Greenfield + open taste | user outcome → IA/flows/states → direction branches → screens | brief, brand/domain, scoped refs; brak wymyślonego latent DS | portfolio kierunków, potem jedna konsolidowana branch | human selection przed szerokim rozwinięciem |
| Greenfield + defined taste | user outcome → IA/flows/states → jeden style contract → screens | jawny direction/brand system | jeden planowany draft; portfolio tylko na żądanie | preview + risk policy |
| Existing + defined taste | minimal affected subgraph; preserve mask; current system first | declared components/tokens + local precedents | semantic patch; subtree tylko dla nowego izolowanego regionu | diff + base re-read + approval według blast radius |
| Existing + partially open taste | current invariants zablokowane; portfolio tylko na otwartych osiach | first-party rules dla osi zamkniętych, refs dla otwartych | małe scoped branches | choice nie może zmienić protected axes |
| Existing + requested redesign | plan migracji current→target, jawne exceptions | current system jako source/constraint, nowy direction jako target | osobne migration branches, nie cichy restyle | system impact + explicit approval |
| Repair z oracle | tylko ścieżka defect→minimal patch | bieżący system | targeted repair, bez portfolio | ponowny test tego samego oracle + regression gates |

## 8. Algorytm portfolio

```text
PF-01  Weź openTasteAxes i listę materialnych decyzji strukturalnych.
PF-02  Jeśli istnieje dominująca zewnętrzna referencja, wygeneruj co najmniej jeden
       direction seed przed pełnym udostępnieniem jej cech generatorowi.
PF-03  Zbuduj DirectionMatrix: wiersz = branch, kolumna = materialna taste axis.
PF-04  Każda para branchy musi różnić się na >= 2 materialnych osiach,
       w tym >= 1 osi hierarchy/density/layout/component-character.
PF-05  Kolor albo rounding bez zmiany reguły nie wystarcza do uznania branchy za różne.
PF-06  Dla existing design zablokuj osie z freedom=LOCKED.
PF-07  Utwórz osobny DraftBranch, temp-ID namespace i PlanGraph per direction.
PF-08  Generuj branche równolegle do limitu policy. Nie pozwalaj branchom czytać
       outputów pozostałych przed shortlistą, aby nie homogenizować ich przypadkiem.
PF-09  Po pierwszym dependency-complete checkpointcie policz DirectionSignature.
PF-10  Jeżeli branch jest kosmetycznym duplikatem wcześniejszej:
       a) raz zregeneruj różnicujące work units z explicit contrast constraints;
       b) przy drugim duplikacie oznacz branch REDUNDANT, nie licz go do N.
PF-11  Uruchom hard gates i applicable evaluations osobno dla każdej branch.
PF-12  Usuń tylko branche z hard fail bez naprawy albo stale/permission conflict.
PF-13  Zbuduj Pareto shortlist; nie agreguj do overall quality scalar.
PF-14  Jeśli user selection jest wymagana, emituj SELECTION_REQUIRED i zatrzymaj
       rozwijanie kosztownych detail work units.
PF-15  Po wyborze sklonuj selected branch do consolidation branch.
PF-16  Recombination jest dozwolona tylko jako nowy plan z jawnymi przejętymi regułami;
       nie merge'uj arbitralnie gotowych nodów z wielu stylów.
```

## 9. Hierarchiczny planner

### 9.1 `PlanGraph`

```ts
type PlanNodeKind =
  | "GLOBAL_CONTRACT"
  | "FLOW"
  | "SCREEN"
  | "STATE_MATRIX"
  | "REGION_SHELL"
  | "COMPONENT_SUBTREE"
  | "CONTENT"
  | "TOKEN_AND_COMPONENT_BINDING"
  | "RESPONSIVE_RULES"
  | "LOCAL_REPAIR"
  | "VALIDATION"
  | "CHECKPOINT"

type PlanNode = {
  planNodeId: ID
  branchId: ID
  kind: PlanNodeKind
  scope: ScopeRef
  parentPlanNodeId?: ID
  dependsOnNodeIds: ID[]
  requiredContextRefs: ID[]
  requiredInvariantIds: ID[]

  readSet: ResourceSelector[]
  proposedWriteSet: ResourceSelector[]
  tempIdNamespace: string
  outputContract: "PLAN_ONLY" | "APPLY_DESIGN_PATCH" | "VALIDATION_RESULT"
  preferredGranularity: "PROPS" | "COMPONENT" | "SUBTREE"

  mayRunInParallel: boolean
  requiresObservationBeforeDependents: boolean
  independentlyValidatable: boolean
  independentlyPreviewable: boolean
  independentlyAcceptable: boolean

  priority: number
  retryPolicyId: ID
  failurePolicy: "FAIL_RUN" | "FAIL_BRANCH" | "SKIP_OPTIONAL" | "REPLAN_SCOPE"
}

type PlanGraph = {
  planGraphId: ID
  runId: ID
  intentRevisionId: ID
  intentRevisionSequence: number
  baseVersionId: ID
  branchId: ID
  nodes: Record<ID, PlanNode>
  edges: Array<{ from: ID; to: ID; reason: string }>
  topologicalLevels: ID[][]
  contentHash: ContentHash
}
```

### 9.2 Budowa planu

```text
PL-01  Zbuduj plan targetu w hierarchii:
       system/global → flow → screen → region → component → property.
PL-02  Dla existing design zacznij od minimalnego affected subgraph i protected mask.
PL-03  Dla greenfield utwórz najpierw global constraints, flow/state matrix i root screens.
PL-04  Dla każdego nowego noda utwórz zależność od istnienia parenta.
PL-05  Dla instance/binding utwórz zależność od component/token availability.
PL-06  Dla responsive/state work utwórz zależność od stabilnej semantic structure.
PL-07  Dla content-dependent layout utwórz zależność od required content contract.
PL-08  Dla shared global token/component change utwórz osobny SYSTEM node,
       impact scan i approval boundary; nie ukrywaj go w lokalnym regionie.
PL-09  Dla każdej jednostki wyznacz readSet, predicted writeSet i invariant dependencies.
PL-10  Dodaj CHECKPOINT po grupie, która może być dependency-closed,
       independently validatable i zrozumiała dla użytkownika.
PL-11  Odrzuć cykle. Jeżeli cykl reprezentuje wzajemną decyzję layoutu, scal jego nody
       do jednej transakcyjnej jednostki zamiast łamać kolejność losowo.
PL-12  Wyznacz topologicalLevels metodą Kahna.
PL-13  Oznacz jako parallel tylko nody w tym samym levelu, których writeSet się nie
       pokrywa i które nie mają wspólnej mutable global dependency.
PL-14  Dla szerokiej generacji ustaw coarse-to-fine order:
       root/shell → region subtrees → content → bindings → responsive/states → craft.
PL-15  Waliduj plan względem scope, grant, protected mask i budget.
PL-16  Zapisz PlanGraph hash i emituj PLAN_READY.
```

Plan jest rewidowalny. Nie jest instrukcją do commitu i nie zamraża rozwiązań, które nadal są oznaczone jako hypotheses.

## 10. Scheduler, batching i równoległość

### 10.1 Kiedy work units mogą działać równolegle

Dwa work units `A` i `B` mogą zostać wysłane równolegle tylko wtedy, gdy:

```text
dependencies(A) i dependencies(B) są COMPLETED/CHECKPOINTED
AND predictedWriteSet(A) ∩ predictedWriteSet(B) = ∅
AND żadna z jednostek nie zmienia wspólnego tokenu/component definition
AND żadna nie wymaga render observation drugiej przed decyzją
AND obie czytają ten sam immutable ContextBundle/base snapshot
AND concurrency budget nie jest przekroczony.
```

Generacja może być równoległa mimo późniejszego serialnego apply, jeżeli write sets są przewidywane, lecz ostateczny compiler ponownie je porównuje. Kolizja wykryta po generacji nie jest rozwiązywana przez kolejność arrival; tworzy conflict albo replan.

### 10.2 Budowa batcha do `apply_design_patch`

```text
BA-01  Weź gotowe operacje tej samej branch, base, intent revision i checkpoint targetu.
BA-02  Nie łącz operacji, jeżeli późniejsza wymaga obejrzenia renderu wcześniejszej.
BA-03  Nie łącz system mutation z lokalnym patchem.
BA-04  Nie łącz operacji o nieznanym/overlapping write set.
BA-05  Zachowaj dependency order wewnątrz batcha.
BA-06  Ogranicz batch przez maxOperationsPerPatchCall, maxAstNodesPerInsert,
       provider payload budget i draft tool timeout.
BA-07  Nadaj batchId i idempotencyKey = hash(run, revision, branch, planNodes, attempt lineage).
BA-08  Jeden batch ma jedną rollback/diagnostic boundary w draft toolu.
```

### 10.3 Event loop schedulera

Scheduler nie blokuje na jednym providerze. Działa jako `race` czterech kolejek:

```ts
while (!run.isTerminal()) {
  const event = await race(
    controlQueue.next(),        // steer, pause, cancel, selection, approval
    providerQueue.next(),       // token/tool-call/error/completion
    draftToolQueue.next(),      // compile/apply/render result
    heartbeatTimer.next()       // <= 750 ms od ostatniej widocznej aktywności
  )

  fence(event)
  reduceRunState(event)
  scheduleNewReadyWorkIfAllowed()
  publishVisibleOrDurableEvents()
}
```

Każda procedura wykonuje krótki krok. Długie provider/tool/render calls żyją poza reducerem i zwracają event.

## 11. Model-facing generation job

Każdy `GenerationJob` otrzymuje tylko kontekst konieczny dla jednego plan node lub jednego dependency-compatible batcha:

```ts
type GenerationJob = {
  jobId: ID
  runId: ID
  runEpoch: number
  intentRevisionId: ID
  intentRevisionSequence: number
  intentRevisionHash: ContentHash
  cancelEpoch: number
  baseVersionId: ID
  branchId: ID
  planNodeIds: ID[]
  attempt: number

  intentSlice: IntentSlice
  contextSlice: ContextSlice
  directionContract?: CreativeDirectionContract
  protectedScope: ScopeRef
  allowedOperationKinds: DesignOperationKind[]
  allowedDslSchemaVersion: string
  requiredOutputTool: "apply_design_patch"
  expectedDependencies: ID[]
  completionCriteria: string[]
}
```

Instrukcja modelowa wymaga jednego lub kilku kompletnych native tool calls. Reasoning, token narration i częściowe argumenty nie są publikowane na canvas. Jeżeli provider wspiera custom tool grammar, payload `subtreeDsl` jest ograniczony CFG; jeżeli nie, tool envelope nadal jest schema-constrained, a DSL jest parsowany po stronie serwera.

## 12. Kontrakt `apply_design_patch`

### 12.1 Envelope

```ts
type ApplyDesignPatchArgs = {
  schemaVersion: string
  runId: ID
  runEpoch: number
  intentRevisionId: ID
  intentRevisionSequence: number
  intentRevisionHash: ContentHash
  cancelEpoch: number
  branchId: ID
  baseVersionId: ID
  batchId: ID
  dependsOnBatchIds: ID[]
  idempotencyKey: string
  operations: DesignOperation[]
}
```

Model nie może ustawić `target=canonical`. Tool server zna tylko draft branch przypisaną do runu.

### 12.2 Operacje

```ts
type DesignOperation =
  | {
      kind: "InsertSubtree"
      operationId: ID
      parentId: ID
      anchor: { beforeId?: ID; afterId?: ID; indexFallback?: number }
      subtreeDsl: string
      declaredTempRootId: string
      preconditions: Precondition[]
    }
  | {
      kind: "SetProps"
      operationId: ID
      targetId: ID
      values: Record<PropertyPath, TypedValue>
      expectedBefore: Record<PropertyPath, ContentHash | TypedValue>
      preserveInvariantIds: ID[]
    }
  | {
      kind: "Move"
      operationId: ID
      targetId: ID
      expectedParentId: ID
      toParentId: ID
      anchor: { beforeId?: ID; afterId?: ID; indexFallback?: number }
      preserveReadingOrder: boolean
    }
  | {
      kind: "Bind"
      operationId: ID
      targetId: ID
      propertyPath: PropertyPath
      bindingKind: "TOKEN" | "COMPONENT" | "VARIANT" | "STATE" | "ASSET" | "CONTENT"
      bindingTargetId: ID
      expectedCurrentBindingId?: ID
    }
  | {
      kind: "Replace"
      operationId: ID
      targetId: ID
      expectedTargetHash: ContentHash
      subtreeDsl: string
      identityPolicy: "PRESERVE_IF_SAME_CONTRACT" | "NEW_IDENTITY"
      preserveChildIds: ID[]
      preserveAnnotationIds: ID[]
    }
  | {
      kind: "Remove"
      operationId: ID
      targetId: ID
      expectedTargetHash: ContentHash
      cascadePolicy: "REJECT_IF_REFERENCED" | "REMOVE_DEPENDENCY_CLOSED_GROUP"
      reason: string
    }
```

### 12.3 Ograniczony JSX-like Design DSL

Przykład:

```jsx
<Stack tempId="payment-section" direction="column" gap="$spacing.4">
  <Text tempId="payment-heading" style="$typography.heading.md">
    Payment method
  </Text>
  <Instance
    tempId="card-option"
    component="component:PaymentMethodCard"
    variant="selected"
  />
</Stack>
```

Dozwolone są wyłącznie:

- elementy z wersjonowanego katalogu DSL;
- literalne string/number/boolean/enum;
- token/component/asset refs w jawnej składni;
- typed arrays/objects zgodne ze schematem;
- dzieci i sloty deklaratywne.

Zabronione są:

- JavaScript, expressions, funkcje, zmienne, importy, event handlers i side effects;
- pętle/warunki wykonywane w runtime;
- arbitrary CSS/string eval;
- query po nazwie wykonywane podczas apply;
- instrukcje ukryte w content albo layer names.

DSL jest tylko authoring syntax. Po parsowaniu nie pozostaje niezaufanym tekstem w execution path.

### 12.4 Wynik toola

```ts
type ApplyDesignPatchResult = {
  status: "APPLIED_TO_DRAFT" | "REJECTED" | "SUPERSEDED" | "CONFLICT" | "DUPLICATE"
  batchId: ID
  branchId: ID
  compiledAstHash?: ContentHash
  patchSetId?: ID
  dependencyGroupIds: ID[]
  touchedSet?: ImpactSet
  readSet?: ImpactSet
  inversePatchSetRef?: ID
  diagnostics: CompilerDiagnostic[]
  draftVersionId?: ID
  checkpointCandidateIds: ID[]
}
```

`DUPLICATE` zwraca wynik wcześniejszego idempotentnego wykonania. `SUPERSEDED` oznacza poprawny technicznie payload starej rewizji, którego nie wolno wykonać.

## 13. Incremental provider stream i framing

1. Każdy `tool_call_id` ma osobny bufor argumentów.
2. Token/delta zwiększa `receivedBytes`, ale nie wywołuje toola.
3. Parser inkrementalny może raportować `prefix_valid`, lecz tylko complete JSON/tool frame przechodzi dalej.
4. Jeżeli provider emituje kilka równoległych tool calls, każdy jest fence'owany i kompilowany osobno; ich apply order wynika z `dependsOnBatchIds`, nie arrival time.
5. Niekompletny bufor po disconnect/timeout jest odrzucany. Nie próbuje się semantycznie zgadywać brakującego końca.
6. Kompletny frame dostaje hash i dedupe key `(jobId, attempt, tool_call_id, hash)`.
7. Frame starego `runEpoch`, revision sequence/hash albo cancel epoch trafia do `LateResultQuarantine` i kończy work unit jako `SUPERSEDED`.

Wymóg widocznego ruchu co sekundę jest realizowany przez heartbeat, nie przez wykonywanie częściowych argumentów.

## 14. Typed AST compiler

### 14.1 Pipeline

```text
CP-01  Envelope validation:
       schema, required IDs, operation count, payload size, grant i draft branch.
CP-02  Fence validation:
       exact runEpoch, intent sequence+hash, cancelEpoch, branch, base version.
CP-03  Parse subtreeDsl przez whitelist parser; żadnego JS runtime.
CP-04  Nadaj temp IDs w namespace branch/job; odrzuć kolizje.
CP-05  Zbuduj typed DesignAST:
       node kind, props, children/slots, refs, layout, responsive/state contracts.
CP-06  Normalizuj typed values, units, enum i aliases bez semantycznego zgadywania.
CP-07  Rozwiąż existing refs do stable IDs w captured ContextBundle.
CP-08  Sprawdź declared component/token/asset type compatibility.
CP-09  Sprawdź scope i protected mask dla każdego targetu i potencjalnego effectu.
CP-10  Sprawdź identity transition:
       style/layout/content edit zachowuje ID;
       semantic contract change wymaga explicit replacement/new identity.
CP-11  Oblicz final readSet, writeSet, touchedSet i cross-screen/system propagation.
CP-12  Porównaj final writeSet z równoległymi batches; collision -> CONFLICT/REPLAN.
CP-13  Opuść high-level operations do primitive patches:
       TEST, ADD_ENTITY, SET_PROPERTY, MOVE_ENTITY, BIND_REFERENCE,
       UNBIND_REFERENCE, REMOVE_ENTITY.
CP-14  Zbuduj dependency DAG primitive patches.
CP-15  Scal tylko atomic invariants, np. parent+position, component+variant,
       token definition+binding tam, gdzie osobno stan byłby invalid.
CP-16  Podziel PatchSet na DependencyGroups, które są independently validatable
       i optionally acceptable.
CP-17  Wygeneruj inverse dla lokalnego grafu albo jawny ReversibilityContract.
CP-18  Uruchom schema/reference/cycle/invariant validation.
CP-19  Zastosuj cały batch atomowo do draft overlay lub nic.
CP-20  Zwróć ApplyDesignPatchResult i diagnostics z exact operation/path/source span.
```

### 14.2 `DesignAST`

```ts
type DesignASTNode = {
  astNodeId: ID
  sourceSpan: { start: number; end: number }
  nodeKind: string
  tempId?: string
  resolvedEntityId?: ID
  semanticRole?: string
  props: Record<string, TypedValue>
  bindings: TypedBinding[]
  layout?: TypedLayout
  responsiveRules: TypedResponsiveRule[]
  stateRules: TypedStateRule[]
  children: DesignASTNode[]
}
```

Kanoniczny JSON jest serializacją AST/PatchSetu po walidacji. LLM nie musi generować pełnego canonical JSON token po tokenie.

## 15. Dependency DAG i preview eligibility

### 15.1 Typ

```ts
type DependencyGroupRuntime = {
  groupId: ID
  branchId: ID
  dependsOnGroupIds: ID[]
  status:
    | "BLOCKED"
    | "READY"
    | "APPLYING"
    | "APPLIED"
    | "VALIDATING"
    | "PREVIEWABLE"
    | "CHECKPOINTED"
    | "FAILED"
    | "SUPERSEDED"
  touchedSet: ImpactSet
  hardGateStatus: "NOT_RUN" | "PASS" | "FAIL" | "UNRESOLVED"
  renderStatus: "NOT_RUN" | "PASS" | "FAIL"
  previewStable: boolean
}
```

### 15.2 Eligibility

Grupa może zostać opublikowana jako semantic preview tylko, gdy:

```text
all dependencies ∈ {CHECKPOINTED, PREVIEWABLE}
AND patch apply = success
AND schema/reference/cycle hard gates = PASS
AND wymagany render dla wskazanych viewportów/states = PASS
AND nie ma unresolved target/identity/base conflict
AND grupa ma semantic label i touched set
AND preview nie sugeruje ukończenia zależności, których nadal brak.
```

Jeżeli grupa jest strukturalnie poprawna, ale globalne zależności nadal mogą spowodować reflow, może być pokazana jako `UNSTABLE_GHOST`, lecz:

- nie jest checkpointem;
- nie można jej częściowo zaakceptować;
- UI musi oznaczyć zależności i możliwość zmiany;
- policy może całkowicie wyłączyć ghost preview.

Domyślny semantic checkpoint zawiera dependency-closed stable groups, nie każdy atom.

## 16. Live streaming i rytm <= 1 sekundy

### 16.1 Dwa zegary

```ts
type StreamClockState = {
  lastVisibleEventAt: Timestamp
  lastServerHeartbeatAt: Timestamp
  lastSemanticCheckpointAt?: Timestamp
  lastCanonicalCommitAt?: Timestamp
}
```

Heartbeat loop:

```text
HB-01  Po RUN_ACCEPTED klient natychmiast uruchamia lokalny presence compositor.
HB-02  Każdy realny visible event resetuje lastVisibleEventAt.
HB-03  Jeżeli przez visualHeartbeatMs (750 ms) nie było visible eventu,
       server publikuje VISUAL_HEARTBEAT z bieżącym faktycznym stage/wait reason.
HB-04  Klient animuje obecność/cursor/outline lokalnie między heartbeatami.
HB-05  Heartbeat nie zwiększa completed count, jeśli żaden work unit nie skończył się.
HB-06  Jeżeli transport zamilknie > maxVisibleSilenceMs, klient pokazuje
       CONNECTION_DEGRADED, a nie kontynuuje fikcyjnego postępu.
HB-07  Po powrocie klient resume'uje od ostatniego durable sequence.
```

### 16.2 Co heartbeat może pokazywać

- aktualny stage z rzeczywistej state machine;
- aktywną branch i plan node/region;
- liczbę `completed/known-total`, tylko jeśli total jest znany;
- `waiting_for_provider`, `validating`, `rendering`, `retry_wait`, `paused`;
- elapsed time;
- obecność agenta i highlight aktywnego scope'u;
- ostatni stable checkpoint.

Nie może pokazywać:

- wymyślonego procentu ukończenia;
- reasoning chain;
- „poprawiam spacing”, jeżeli nie istnieje aktywny work unit spacingu;
- niekalibrowanego remaining ETA;
- design mutations, których compiler jeszcze nie zaakceptował.

### 16.3 Semantic checkpoint scheduler

```text
SC-01  Po zmianie grupy na PREVIEWABLE dodaj ją do previewQueue branchy.
SC-02  Odczekaj maksymalnie previewCoalesceMs, aby zebrać jednoczesne grupy.
SC-03  Usuń grupy superseded i ponownie sprawdź dependency closure.
SC-04  Zbuduj immutable DraftCheckpoint z base, revision, group IDs, render refs i hash.
SC-05  Atomowo przełącz canvas overlay z poprzedniego do nowego checkpointu.
SC-06  Emituj DRAFT_CHECKPOINT_READY.
SC-07  Zachowaj poprzedni checkpoint jako rollback/best-known-good.
```

Semantic checkpoint pojawia się natychmiast po gotowości, ale system nie obiecuje jednego na sekundę. Ta granica zapobiega wykonywaniu niekompletnych tool args i layout thrash.

## 17. Kontrakt eventów

### 17.1 Wspólny header

```ts
type EventHeader = {
  eventId: ID
  runId: ID
  sequence: number                 // server-authoritative, monotonic per run
  durable: boolean
  emittedAt: Timestamp

  runEpoch: number
  intentRevisionId: ID
  intentRevisionSequence: number   // nigdy nie porównujemy opaque UUID
  intentRevisionHash: ContentHash
  cancelEpoch: number
  baseVersionId: ID

  branchId?: ID
  checkpointId?: ID
  causalEventIds: ID[]
  policyBundleVersion: string
}
```

`sequence` porządkuje event stream. `intentRevisionSequence` porządkuje rewizje w jednej linearnej linii; rozgałęzienia zachowują też `parentRevisionId` i ancestry. Commit binduje exact revision hash, nie tylko numer.

### 17.2 User-visible events

```ts
type RunEvent =
  | { type: "RUN_ACCEPTED"; h: EventHeader; payload: { scope: ScopeRef; draftBranchIds: ID[] } }
  | { type: "INTENT_NORMALIZED"; h: EventHeader; payload: { intentContractId: ID; assumptions: Assumption[] } }
  | { type: "CLARIFICATION_REQUIRED"; h: EventHeader; payload: { questions: ClarificationQuestion[] } }
  | { type: "CONTROLLER_DECIDED"; h: EventHeader; payload: StrategyDecision }
  | { type: "PLAN_READY"; h: EventHeader; payload: { planGraphId: ID; visibleSteps: VisiblePlanStep[] } }
  | { type: "STAGE_CHANGED"; h: EventHeader; payload: { stage: RunPhase; activeScope?: ScopeRef; reason: string } }
  | { type: "VISUAL_HEARTBEAT"; h: EventHeader; payload: HeartbeatPayload }
  | { type: "DRAFT_CHECKPOINT_READY"; h: EventHeader; payload: CheckpointPayload }
  | { type: "EVALUATION_UPDATED"; h: EventHeader; payload: { evaluationVectorId: ID; changedConstructs: string[] } }
  | { type: "BRANCH_STATUS_CHANGED"; h: EventHeader; payload: { branchId: ID; status: BranchStatus; reason?: string } }
  | { type: "SELECTION_REQUIRED"; h: EventHeader; payload: { candidateIds: ID[]; comparisonAxes: string[] } }
  | { type: "STEERING_ACCEPTED"; h: EventHeader; payload: { newRevisionId: ID; invalidatedGroupIds: ID[]; preservedCheckpointIds: ID[] } }
  | { type: "PAUSE_STATE_CHANGED"; h: EventHeader; payload: { status: "PAUSE_REQUESTED" | "PAUSED" | "RESUMED" } }
  | { type: "CANCEL_STATE_CHANGED"; h: EventHeader; payload: { status: "CANCEL_REQUESTED" | "CANCELLED" | "COMPLETED_BEFORE_CANCEL" } }
  | { type: "RETRY_SCHEDULED"; h: EventHeader; payload: RetryPayload }
  | { type: "PROVIDER_DEGRADED"; h: EventHeader; payload: { provider: string; fallback?: string; impact: string } }
  | { type: "CONFLICT_RAISED"; h: EventHeader; payload: { conflictId: ID; resolutionOptions: string[] } }
  | { type: "APPROVAL_REQUIRED"; h: EventHeader; payload: { transactionId: ID; requirementIds: ID[] } }
  | { type: "COMMIT_STARTED"; h: EventHeader; payload: { transactionId: ID } }
  | { type: "COMMIT_PERSISTED"; h: EventHeader; payload: { commitId: ID; versionId: ID } }
  | { type: "RUN_TERMINAL"; h: EventHeader; payload: RunResult }
```

### 17.3 Durability i resume

- Heartbeat jest ephemeral (`durable=false`).
- Intent, plan hash, steering, checkpoint, conflict, approval, commit i terminal event są durable.
- Klient ACK-uje najwyższy ciągły durable `sequence`.
- Reconnect podaje `(runId, lastDurableSequence, lastCheckpointId)`.
- Serwer replay'uje durable events `> lastDurableSequence`, a potem bieżący snapshot stanu.
- Duplikat `eventId` jest ignorowany.
- Luka w sequence jest buforowana lub powoduje replay request; klient nie zgaduje kolejności.

## 18. State machine

### 18.1 Run phase

```ts
type RunPhase =
  | "CREATED"
  | "AUTHORIZING"
  | "NORMALIZING_INTENT"
  | "AWAITING_CLARIFICATION"
  | "ACQUIRING_CONTEXT"
  | "CONTROLLING"
  | "PLANNING"
  | "GENERATING"
  | "COMPILING"
  | "VALIDATING"
  | "PREVIEWING"
  | "AWAITING_SELECTION"
  | "STEERED_REPLANNING"
  | "PAUSE_REQUESTED"
  | "PAUSED"
  | "CANCEL_REQUESTED"
  | "REBASING"
  | "CONFLICT"
  | "AWAITING_APPROVAL"
  | "READY_TO_COMMIT"
  | "COMMITTING"
  | "COMMITTED"
  | "CANCELLED"
  | "COMPLETED_BEFORE_CANCEL"
  | "PARTIAL_VALID"
  | "FAILED"
```

### 18.2 Work unit state

```ts
type WorkUnitState =
  | "BLOCKED_ON_DEPENDENCY"
  | "READY"
  | "DISPATCHED"
  | "STREAMING"
  | "TOOL_FRAME_COMPLETE"
  | "COMPILING"
  | "APPLYING_TO_DRAFT"
  | "VALIDATING"
  | "CHECKPOINTED"
  | "RETRY_WAIT"
  | "PAUSED"
  | "SUPERSEDED"
  | "CANCELLED"
  | "FAILED"
```

### 18.3 Główne przejścia runu

| Stan | Event/warunek | Następny stan | Efekt obowiązkowy |
| --- | --- | --- | --- |
| CREATED | request accepted | AUTHORIZING | utwórz runEpoch, cancelEpoch=0, durable log |
| AUTHORIZING | grant valid | NORMALIZING_INTENT | uruchom heartbeat |
| NORMALIZING_INTENT | blocking questions | AWAITING_CLARIFICATION | nic nie generuj |
| NORMALIZING_INTENT | contract ready | ACQUIRING_CONTEXT | snapshot base |
| ACQUIRING_CONTEXT | critical gap/conflict | AWAITING_CLARIFICATION lub CONFLICT | nazwij brak |
| ACQUIRING_CONTEXT | bundle ready | CONTROLLING | wylicz feature vector |
| CONTROLLING | decision ready | PLANNING | utwórz branch(e) |
| PLANNING | valid PlanGraph | GENERATING | dispatch topological ready set |
| GENERATING | complete tool frame | COMPILING | fence + parser/compiler |
| COMPILING | applied draft groups | VALIDATING | render/applicable gates |
| VALIDATING | previewable group | PREVIEWING | checkpoint scheduler |
| PREVIEWING | more nodes | GENERATING | następny ready set |
| PREVIEWING | portfolio branches ready | AWAITING_SELECTION | zatrzymaj detail work |
| AWAITING_SELECTION | candidate selected | PLANNING | consolidation plan |
| PREVIEWING | single branch complete | REBASING | re-read canonical base |
| REBASING | safe disjoint rebase | VALIDATING | pełna revalidation |
| REBASING | overlap/semantic conflict | CONFLICT | brak silent write |
| VALIDATING | transaction valid, approval needed | AWAITING_APPROVAL | bind approval do hash |
| VALIDATING | transaction valid, no approval | READY_TO_COMMIT | commit fence |
| AWAITING_APPROVAL | approved same hash/deps | READY_TO_COMMIT | ponownie sprawdź grant/base |
| READY_TO_COMMIT | commit requested | COMMITTING | CAS base + atomic persist |
| COMMITTING | persisted | COMMITTED | emit COMMIT_PERSISTED |
| dowolny pre-commit | steer | STEERED_REPLANNING | invalidate affected work |
| dowolny aktywny | pause | PAUSE_REQUESTED → PAUSED | no new dispatch |
| dowolny pre-commit | cancel | CANCEL_REQUESTED | increment fence first |
| CANCEL_REQUESTED | no commit persisted | CANCELLED lub COMPLETED_BEFORE_CANCEL | freeze/discard draft per policy |
| dowolny | unrecoverable failure | FAILED/PARTIAL_VALID | zachowaj valid checkpointy |

W praktyce `RunPhase` pokazuje dominującą fazę, a równoległe work units mogą jednocześnie być `STREAMING`, `COMPILING` i `VALIDATING`. UI może pokazać dominujący stage plus liczności per unit state.

## 19. Pełny numerowany node-edge flowchart

Każdy node podaje działanie i jawne krawędzie. Asynchroniczne kontrolki `steer/pause/cancel` są obsługiwane równolegle przez węzły `C-*` z sekcji 20.

### 19.1 Start, intencja i routing

**N-000 — Receive `RunRequest`**  
Waliduj transport/schema, utwórz `requestHash`.  
`schema fail → F-010`; `ok → N-010`.

**N-010 — Authorize**  
Rozwiąż principal, `RunGrant`, allowed read/draft/commit scopes, provider/data route i budget.  
`denied → F-020`; `approved → N-020`.

**N-020 — Create run and stream**  
Utwórz `runId`, `runEpoch=1`, `cancelEpoch=0`, durable event log, draft namespace; emituj `RUN_ACCEPTED`; uruchom heartbeat.  
`always → N-030`.

**N-030 — Normalize intent**  
Wykonaj `IN-01..IN-18`.  
`unresolvable → F-030`; `blocking questions → N-040`; `ready → N-050`.

**N-040 — Await clarification**  
Emituj pytania wraz z consequence/scope. Nie dispatchuj generatora.  
`new answer → N-030` jako nowa revision; `cancel → C-200`; `timeout/user leaves → terminal AWAITING_CLARIFICATION`.

**N-050 — Capture base and acquire context**  
Zapisz exact base version; wywołaj Context Engine dla potrzeb wynikających z IntentContract.  
`permission gap → F-020`; `stale base → N-060`; `critical gap → N-040/F-040`; `bundle ready → N-070`.

**N-060 — Refresh/rebase intake**  
Pobierz aktualny base, ponownie rozwiąż selection/scope i invaliduj zależne assumptions.  
`same intent remains valid → N-050`; `semantic drift → N-040 lub terminal CONFLICT`.

**N-070 — Build controller features**  
Wylicz features z reason codes i evidence refs.  
`always → N-080`.

**N-080 — Choose strategy**  
Wykonaj `CT-01..CT-08`; zapisz StrategyDecision; emituj `CONTROLLER_DECIDED`.  
`ASK_OR_ABSTAIN → N-040/F-040`; `PORTFOLIO → N-090`; `other → N-100`.

**N-090 — Create portfolio directions**  
Wykonaj `PF-01..PF-07`; utwórz N niezależnych branchy.  
`no valid differentiated directions → F-050`; `ready → N-110 per branch`.

**N-100 — Create single branch**  
Utwórz jeden DraftBranch z temp-ID namespace i base snapshot.  
`always → N-110`.

### 19.2 Plan, generation, compile i preview

**N-110 — Build hierarchical PlanGraph**  
Wykonaj `PL-01..PL-16`.  
`cycle/scope/budget error → F-060`; `valid → N-120`.

**N-120 — Initialize dependency runtime**  
Utwórz WorkUnits i DependencyGroupRuntime; oznacz root-ready units. Emituj `PLAN_READY`.  
`ready set empty while incomplete → F-060`; `ready set nonempty → N-130`.

**N-130 — Select dispatch set**  
Wybierz najwyższy priority ready set spełniający concurrency, budget i disjoint-write policy.  
`paused/cancelled/superseded → respective C-node`; `set empty → N-230`; `set ready → N-140`.

**N-140 — Package GenerationJob**  
Zbuduj minimal intent/context slice, direction contract, DSL schema, allowed tools i completion criteria.  
`context slice exceeds budget → N-145`; `ok → N-150`.

**N-145 — Reduce or split context/work**  
Usuń non-required evidence z zachowaniem provenance; jeśli nadal za duże, rozbij plan node na dependency-safe children.  
`successful → N-140`; `required context cannot fit → F-070`.

**N-150 — Dispatch provider calls**  
Zapisz attempt, timeout deadlines i provider/model provenance; rozpocznij stream.  
`provider event → N-160`; `provider error/timeout → F-100`; równolegle działa `HB-01..HB-07`.

**N-160 — Consume provider stream**  
Buforuj deltas per `tool_call_id`; aktualizuj bytes/liveness bez mutacji designu.  
`partial frame → N-160`; `complete frame → N-170`; `disconnect/idle/total timeout → F-100`.

**N-170 — Fence and dedupe complete frame**  
Sprawdź run/revision hash/cancel/base/branch oraz dedupe key.  
`stale/superseded → C-160 quarantine`; `duplicate → N-220`; `current → N-180`.

**N-180 — Validate tool envelope**  
Wymagaj `apply_design_patch` i legal operations/payload size.  
`invalid/missing tool → F-110`; `valid → N-190`.

**N-190 — Parse and compile typed AST**  
Wykonaj `CP-01..CP-18`.  
`syntax/type error → F-120`; `unknown/stale ID → F-130`; `scope/identity/conflict → F-140`; `valid → N-200`.

**N-200 — Atomically apply batch to draft**  
Idempotentnie zastosuj cały PatchSet do branch overlay.  
`tool transient timeout → F-150`; `patch failure → F-140`; `success → N-210`.

**N-210 — Render and validate dependency groups**  
Renderuj affected viewports/states; uruchom hard structural gates i applicable diagnostics.  
`hard fail with bounded oracle repair → N-215`; `hard fail no repair → F-160`; `pass → N-220`.

**N-215 — Create targeted repair node**  
Utwórz nowy LOCAL_REPAIR node z exact diagnostics, minimal scope i regression guard; nie ponawiaj identycznego promptu.  
`budget available → N-120`; `budget exhausted → F-170`.

**N-220 — Complete work unit and release dependents**  
Oznacz unit complete; uaktualnij DAG. Jeśli grupa spełnia preview eligibility, dodaj do previewQueue.  
`previewable → N-225`; `not previewable → N-230`.

**N-225 — Publish semantic checkpoint**  
Wykonaj `SC-01..SC-07`; emituj `DRAFT_CHECKPOINT_READY`; reset visible silence clock.  
`always → N-230`.

**N-230 — Branch completion decision**  
Sprawdź: incomplete units, branch hard failure, stop policy, budget i pending controls.  
`more ready work → N-130`; `blocked unresolved dependency → F-060/F-140`; `branch failed → N-240`; `branch complete → N-250`.

**N-240 — Branch failure handling**  
W portfolio kontynuuj pozostałe branche, jeśli liczba valid candidates >= minimum. W single branch zwróć PARTIAL_VALID albo FAILED.  
`portfolio still viable → N-260`; `not viable → terminal PARTIAL_VALID/FAILED`.

### 19.3 Selection, rebase, transaction i wynik

**N-250 — Final branch validation**  
Uruchom cross-region/screen consistency required przez plan i wylicz EvaluationVector bez scalar.  
`repairable hard fail → N-215`; `pass → N-260`.

**N-260 — Strategy convergence**  
`portfolio → N-270`; `single/repair → N-300`.

**N-270 — Portfolio shortlist**  
Wykonaj `PF-09..PF-14`; emituj comparison axes i stable previews.  
`0 candidates → terminal FAILED`; `1 candidate and policy permits → N-290`; `>=2 → N-280`.

**N-280 — Await human/policy selection**  
Nie rozwijaj kosztownego detail pass.  
`select one → N-290`; `request recombine → N-285`; `steer → C-100`; `cancel → C-200`.

**N-285 — Plan recombination**  
Utwórz nowy CreativeDirection z jawnym originem każdej reguły i nową consolidation branch.  
`coherence conflict → N-280 with explanation`; `valid → N-110`.

**N-290 — Consolidate selected branch**  
Zamroź pozostałe branche; opcjonalnie wykonaj detail plan tylko na selected branch.  
`detail remaining → N-110`; `complete → N-300`.

**N-300 — Re-read canonical base**  
Pobierz current version i zmiany od original base.  
`unchanged → N-330`; `changed → N-310`.

**N-310 — Compute rebase/conflict**  
Porównaj read/write/touched sets, global dependencies, active invariants i concurrent intent.  
`safe disjoint → N-320`; `overlap/semantic uncertainty → N-315`.

**N-315 — Raise conflict**  
Utwórz ConflictRecord, zachowaj branch i emituj resolution options.  
`user chooses branch/replan → C-100/N-110`; `abort → terminal CONFLICT`.

**N-320 — Rebase draft PatchSet**  
Przelicz preconditions na nowy base, ponownie resolve refs, apply do fresh draft, render i uruchom pełne applicable validators.  
`failure → N-315`; `pass → N-330`.

**N-330 — Assemble commit candidate**  
Zbuduj Transaction: exact patch hash, base, revision hash, cancel epoch, touched set, dependency snapshot, EvaluationVector, approval requirements i reversibility.  
`approval required → N-340`; `not required and autonomy permits → N-350`; `suggest/draft autonomy → terminal READY_TO_COMMIT`.

**N-340 — Await approval**  
Bind approval do immutable transaction hash, base, dependencies, destination i expiry.  
`reject → terminal READY_TO_COMMIT/FAILED per user choice`; `expired/changed → N-300`; `approved → N-350`.

**N-350 — Final commit fence**  
Ponownie sprawdź grant, base CAS, exact intent revision hash, cancel epoch, approval hash/expiry i transaction hash.  
`mismatch → N-300/C-160`; `valid → N-360`.

**N-360 — Atomic canonical commit**  
Commit Service stosuje cały PatchSet albo nic.  
`persisted → N-370`; `conflict → N-315`; `transient error → F-180`; `unknown outcome → F-190`.

**N-370 — Finalize**  
Emituj `COMMIT_PERSISTED`, zaktualizuj tylko accepted decision/invariant/exception records, zamknij branche, emituj `RUN_TERMINAL: COMMITTED`.  
`terminal`.

## 20. Asynchroniczne kontrolki

### 20.1 Steering

**C-100 — Receive steering request**  
Sprawdź run, based-on revision i requested scope.  
`invalid → reject control event`; `valid → C-110`.

**C-110 — Create new intent revision**  
Uruchom normalizację patcha intencji; `revisionSequence += 1`, nowy hash.  
`blocking ambiguity → AWAITING_CLARIFICATION`; `ready → C-120`.

**C-120 — Compute invalidation closure**  
Start od plan nodes/groups, których scope, constraints, direction lub input context zmieniły się. Dodaj wszystkich downstream dependents.  
`always → C-130`.

**C-130 — Fence old work**  
Oznacz queued/in-flight invalidated units `SUPERSEDED`; best-effort cancel providera. Late results nie wykonują toola.  
`always → C-140`.

**C-140 — Preserve safe work**  
Zachowaj checkpoint tylko, jeżeli użytkownik go wskazał lub invalidation nie dotyka żadnej jego zależności; ponownie waliduj przeciw nowej intencji.  
`preserved/invalidated lists ready → C-150`.

**C-150 — Replan affected subgraph**  
Emituj `STEERING_ACCEPTED`; przebuduj tylko affected PlanGraph, chyba że zmienił się global direction/base.  
`local → N-120`; `global → N-070/N-110`.

### 20.2 Late result quarantine

**C-160 — Quarantine late result**  
Zapisz metadata/hash dla audit i provider billing; nie parsuj niezaufanego payloadu dalej, nie apply'uj toola.  
`work replaced → ignore`; `no replacement and run current → scheduler decides retry`.

### 20.3 Pause/resume

**C-180 — Pause request**  
Ustaw `PAUSE_REQUESTED`; zatrzymaj nowy dispatch. In-flight calls mogą dobiec do complete draft frame, ale nie uruchamiają commit.  
`in-flight settled/frozen → PAUSED`.

**C-190 — Resume request**  
Pobierz live canonical version, revalidate grant, context freshness, intent i durable checkpoints.  
`base same → N-130`; `base changed → N-310`; `intent changed → C-100`; `conflict → N-315`.

### 20.4 Cancel

**C-200 — Cancel request**  
Atomowo zwiększ `cancelEpoch` i ustaw `CANCEL_REQUESTED` przed wysłaniem cancellation do workerów.  
`always → C-210`.

**C-210 — Stop dispatch and cancel best-effort**  
Nie uruchamiaj nowych work units. Oznacz pending units cancelled; wyślij provider/tool cancel.  
`commit not started → C-220`; `commit in progress/already persisted → C-230`.

**C-220 — Resolve pre-commit cancel**  
Late frames są fence'owane. Jeśli complete valid candidate powstał przed authoritative cancel ordering, zamroź go jako `COMPLETED_BEFORE_CANCEL`, lecz nie auto-commituj. W przeciwnym razie `CANCELLED`.  
`terminal`.

**C-230 — Resolve commit race**  
Sprawdź authoritative persistence order.  
`commit persisted first → COMMITTED + offer separate selective rollback`; `cancel fence first → reject persistence and CANCELLED`; `unknown → F-190`.

## 21. Retry, timeout i provider errors

### 21.1 Klasyfikacja

| Failure | Retry? | Algorytm |
| --- | --- | --- |
| DNS/network/connection przed pierwszym tokenem | tak | ten sam work unit, attempt+1, bounded exponential backoff+jitter |
| 429 / provider overloaded / 5xx | tak | honoruj `Retry-After`; zmniejsz concurrency; failover tylko do kompatybilnego providera |
| TTFT, idle albo total timeout | tak | anuluj best-effort; odrzuć incomplete frames; retry całego work unit |
| Disconnect po kompletnym tool frame | nie dla tego frame | dedupe+fence frame; kontynuuj od ostatniego kompletnego calla/checkpointu |
| Malformed tool envelope / brak tool calla | format repair | jeden retry z exact schema/parse diagnostic; bez semantycznego zgadywania |
| DSL syntax/type error | format repair | jeden bounded repair dla source span; po kolejnym błędzie split unit/fallback |
| Unknown/hallucinated target ID | context repair | odśwież target slice, jeśli base ten sam; retry raz; base drift → rebase |
| Scope/protected/permission violation | nie | block work unit; nie promptuj modelu, żeby ominął policy |
| Deterministic validator failure | nie identyczny retry | utwórz targeted repair node z diagnostic oracle |
| Render/font/asset transient | service retry | retry odpowiedniego resolvera; model nie musi generować ponownie |
| Provider refusal/safety block | nie omijać | terminal/partial blocked z kategorią; ewentualna zmiana dozwolonego scope przez użytkownika |
| Auth invalid/revoked | nie | natychmiast stop dispatch/write; FAILED/AWAITING_AUTH |
| Budget exhausted | nie | freeze valid checkpoints; PARTIAL_VALID albo ask for new budget |
| Base/semantic conflict | nie | rebase/branch/human resolution |
| Commit outcome unknown | nie blind retry | najpierw odczytaj idempotency/transaction log i current canonical version |

### 21.2 Retry procedure

```text
RT-01  Zaklasyfikuj error po typed code; nie parsuj human message jako jedynej podstawy.
RT-02  Sprawdź current run/revision/cancel fence przed zaplanowaniem retry.
RT-03  Jeżeli attempt >= maxProviderAttemptsPerUnit, przejdź do RT-07.
RT-04  Wylicz backoff z jitter i uwzględnij Retry-After.
RT-05  Emituj RETRY_SCHEDULED z error class, attempt i wpływem; heartbeat pokazuje RETRY_WAIT.
RT-06  Retry tylko niezakończonego work unit. Zachowaj kompletne, idempotentnie
       zastosowane batches i checkpoints.
RT-07  Po wyczerpaniu prób:
       a) rozbij zbyt duży unit;
       b) zmniejsz concurrency/context;
       c) użyj kompatybilnego fallback providera, jeśli policy pozwala;
       d) w portfolio oznacz tylko branch failed;
       e) w single branch zwróć PARTIAL_VALID albo FAILED.
```

Cross-provider failover:

- zachowuje ten sam IntentContract, PlanNode i tool schema;
- dostaje nowy `attempt lineage`, model/provider provenance i osobny cache namespace;
- nie przejmuje niekompletnego token streamu;
- jeśli provider zmienia się w obrębie jednej branch, branch dostaje flagę `mixedGenerator` i obowiązkowy consistency pass;
- nie jest wykonywany, jeśli policy/data classification zabrania wysłania kontekstu do fallbacku.

### 21.3 Commit unknown-outcome recovery

```text
1. Nie powtarzaj commit requestu innym idempotency key.
2. Odczytaj transaction log po oryginalnym idempotency key.
3. Odczytaj current canonical version i patch hash.
4. Jeżeli commit istnieje: zwróć jego wcześniejszy wynik.
5. Jeżeli jednoznacznie nie istnieje: retry z tym samym idempotency key po base check.
6. Jeżeli status nadal nieustalony: CONFLICT/PAUSED; nigdy drugi blind write.
```

## 22. Failure nodes z flowchartu

**F-010 — Invalid request schema**  
Zwróć typed field diagnostics; brak run/draft.

**F-020 — Authority/data-route failure**  
Zatrzymaj niedozwolony read/write/provider call; pokaż brakujący grant bez jego samodzielnego rozszerzania.

**F-030 — Intent unresolvable**  
Zwróć sprzeczne źródła i minimalne pytanie; nie generuj przypadkowego defaultu.

**F-040 — Context critical gap**  
Rozszerz dozwolony retrieval, zapytaj lub abstain. Nie deklaruj zgodności z istniejącym systemem.

**F-050 — Portfolio differentiation failure**  
Jeden bounded regeneration różnicujących rules; potem zmniejsz N i jawnie zgłoś redundant candidates.

**F-060 — Invalid/deadlocked PlanGraph**  
Scal rzeczywisty atomic cycle albo replan scope. Nie wymuszaj losowego orderu.

**F-070 — Required context cannot fit**  
Rozbij work unit i retrieve per scope; jeżeli jedna decyzja wymaga niepodzielnego kontekstu ponad limit, fail/alternate provider zamiast truncation bez śladu.

**F-100 — Provider transient/timeout**  
Wykonaj retry procedure.

**F-110 — Missing/invalid tool call**  
Format repair; po limicie branch failure.

**F-120 — DSL/typed AST error**  
Zwróć source-span diagnostics do bounded repair; nigdy nie wykonuj partially parsed tree.

**F-130 — Target resolution/staleness error**  
Refresh exact target context; retry raz albo rebase/conflict.

**F-140 — Scope/identity/dependency conflict**  
Odrzuć cały batch; utwórz smaller patch/replan lub ConflictRecord.

**F-150 — Draft tool transient failure**  
Sprawdź idempotency result przed retry; brak partial apply.

**F-160 — Hard gate failure**  
Jeśli istnieje bounded external oracle, targeted repair. Inaczej branch failed/blocked.

**F-170 — Budget exhausted**  
Zamroź ostatni valid checkpoint; zwróć PARTIAL_VALID, nie udawaj completion.

**F-180 — Commit transient failure**  
Retry tylko po idempotency lookup i base check.

**F-190 — Unknown commit outcome/torn external state**  
Zatrzymaj run w `CONFLICT`; uruchom reconciliation, nigdy ogólny success ani blind retry.

## 23. Stop policy

```ts
type StopPolicy = {
  requiredPlanNodeIds: ID[]
  requiredHardGateIds: ID[]
  maxRepairRoundsPerDefect: number
  maxTotalProviderCalls: number
  maxElapsedMs?: number
  stopOnNoIndependentGain: boolean
  requireHumanCheckpointFor: string[]
}
```

Run kończy generację branchy, gdy wystąpi pierwsze z:

1. wszystkie required plan nodes są checkpointed i hard gates przechodzą;
2. wymagany human selection/approval czeka;
3. budget/time limit osiągnięty — wynik `PARTIAL_VALID`, jeśli istnieje valid checkpoint;
4. ten sam mierzalny defect nie został naprawiony w `maxRepairRoundsPerDefect`;
5. następna runda nie ma nowego external diagnostic i byłaby tylko same-model self-polish;
6. cancel, permission revoke, unresolved conflict lub unrecoverable provider/tool failure.

Ostatnia iteracja nie zastępuje automatycznie best-known-good checkpointu.

## 24. Output każdego etapu

| Etap | Trwały artefakt | User-visible output |
| --- | --- | --- |
| Intake | RunRequest hash, grant ref | accepted scope |
| Intent | IntentContract + revision/hash | objective, scope, assumptions, blocking questions |
| Controller | StrategyDecision + reason codes | single/portfolio/repair i jawne decision points |
| Planner | PlanGraph + content hash | uproszczony plan i active scope |
| Provider | raw response locator/hash + provenance | brak raw reasoning; tylko truthful stage |
| Compiler | DesignAST hash, PatchSet, diagnostics, touched/read/write sets | compile error albo semantic operation summary |
| Draft | DraftVersion, DependencyGroups | stable preview/ghost label |
| Checkpoint | immutable DraftCheckpoint | before/after, assumptions, blast radius |
| Portfolio | candidate branches, differentiation axes, EvaluationVectors | shortlist + pairwise/tie choice |
| Rebase | rebased PatchSet albo ConflictRecord | automatic safe rebase lub conflict choices |
| Transaction | exact hash, approvals, reversibility, EvaluationVector | READY_TO_COMMIT / APPROVAL_REQUIRED |
| Commit | Commit + result VersionRef | COMMIT_PERSISTED |
| Terminal | RunResult + RunSummary | co jest draftem, co utrwalono, co nie powstało |

## 25. Minimalne observability

Bez tego nie da się później ustalić, czy system faktycznie działa zgodnie z algorytmem:

- latency: request→heartbeat, request→first stable checkpoint, checkpoint cadence, commit latency;
- provider: TTFT, tokens/bytes, retry reason, timeouts, model build, tool validity;
- planner: node count, DAG depth, ready-set width, replan count, invalidation count;
- patches: operation count, AST nodes, touched/read/write sets, dependency group sizes;
- correctness: parser/type/reference failures, identity conflicts, collateral change count;
- streaming: heartbeat gaps > 1 s, preview reversals, ghost→stable delay, flicker count;
- control: steer-to-fence latency, late results quarantined, cancel-to-dispatch-stop latency;
- concurrency: conflicts found before/after generation, wasted parallel work;
- recovery: idempotent duplicates, rebase success, unknown commit outcomes;
- portfolio: differentiation failures, branches shown/selected/discarded;
- outcome boundary: validator pass nie jest logowany jako „design quality pass”.

## 26. Własności do model checking / property tests

1. Nie istnieje trace, w którym incomplete tool frame zmienia draft.
2. Nie istnieje trace, w którym draft mutation zmienia canonical version bez Commit Service.
3. Event starego intent hash/sequence lub cancel epoch nie może wejść do tool apply ani commit.
4. Dwa retry tego samego idempotency key dają najwyżej jeden draft effect.
5. Patch dependency group nie jest previewable przed wszystkimi wymaganymi dependencies.
6. Partial accept nie pozostawia child bez parenta, binding bez targetu ani instance bez componentu.
7. Rebase nie commituje bez ponownego renderu i validatorów.
8. Approval po zmianie transaction hash/base/dependency snapshot jest nieważne.
9. Cancel przed commit fence uniemożliwia późniejszy canonical commit.
10. Commit persisted przed cancel ordering nie jest opisywany jako „nic się nie zmieniło”.
11. Replace zmieniający semantic contract nie zachowuje starego ID bez explicit identity transition.
12. Heartbeat gap po zestawieniu zdrowego transportu nie przekracza `maxVisibleSilenceMs`.
13. Heartbeat nie zwiększa progress counter bez realnego completed unit.
14. Arrival order równoległych tool calli nie zmienia dependency order apply.
15. Provider failover nie wysyła danych do niedozwolonego destination/policy.
16. Unknown commit outcome nigdy nie prowadzi do blind retry z nowym idempotency key.

## 27. Co pozostaje parametrem do późniejszych testów

Algorytm wybiera konkretny pierwszy wariant, ale poniższych wartości nie przedstawia jako potwierdzonych:

- `N=2/3/4/5` portfolio;
- 750 ms heartbeat i 120 ms preview coalescing;
- maksymalny rozmiar subtree/batcha;
- liczba równoległych branchy i work units;
- timeouty providerów i liczba retry;
- próg, kiedy pokazać ghost preview zamiast status-only;
- granica semantic operation kontra mniejszy patch;
- kiedy cross-provider fallback szkodzi coherence bardziej niż pomaga availability;
- czy exact JSX-like DSL wygra z compact DSL lub direct typed JSON przy tym samym AST;
- czy stable checkpoint streaming poprawi realne steering i final outcome.

Każdy parametr musi być wersjonowany, obserwowalny i wymienny. Pierwsza implementacja nie może zaszyć go w promptcie bez logu.

## 28. Skrót algorytmu w pseudokodzie

```ts
async function runDesignAgent(request: RunRequest): Promise<RunResult> {
  const grant = authorize(request)
  const run = createRun(request, grant)
  startHeartbeat(run)

  while (!run.terminal) {
    const intent = normalizeIntent(run.latestUserInput, run.liveConfirmedRules)
    if (intent.blockingQuestions.length) return await waitForClarification(run, intent)

    const context = await contextEngine.acquire(intent, run.baseVersion, grant)
    const features = classifyControllerFeatures(intent, context, request)
    const strategy = chooseStrategy(features)
    const branches = createBranches(strategy, intent)

    for (const branch of branches) {
      branch.plan = buildAndValidatePlan(intent, context, strategy, branch)
    }

    while (hasExecutableWork(branches) && !run.controlFence) {
      const ready = selectParallelReadyUnits(branches, strategy, grant.budget)
      dispatchGenerationJobs(ready)

      const event = await nextSchedulerEvent()

      if (event.kind === "CONTROL") {
        await handleControlWithFence(event, run, branches)
        continue
      }

      if (event.kind === "HEARTBEAT") {
        publishTruthfulHeartbeat(run, branches)
        continue
      }

      if (event.kind === "PROVIDER_FRAME_COMPLETE") {
        if (!passesFence(event, run)) {
          quarantine(event)
          continue
        }

        const receipt = await applyDesignPatchToDraft(event.toolArgs)
        handleReceiptOrRetry(receipt, event.workUnit)

        for (const group of receipt.dependencyGroups) {
          const validation = await renderAndValidate(group)
          if (validation.repairableHardFailure) enqueueTargetedRepair(validation)
          if (validation.previewable) enqueueCheckpoint(group)
        }
      }

      publishReadyCheckpointsAfterCoalesce()
      releaseDependencyReadyUnits()
    }

    const convergence = await convergeStrategy(branches, strategy)
    if (convergence.needsSelection) return await waitForSelection(run, convergence)

    const rebase = await rebaseAgainstCurrentCanonical(convergence.selectedBranch)
    if (rebase.conflict) return conflictResult(rebase)

    const transaction = assembleCommitCandidate(rebase)
    if (!canCommitUnderCurrentPolicy(transaction, request)) return readyResult(transaction)

    const fenced = finalCommitFence(transaction, run, grant)
    if (!fenced.ok) continue

    const commit = await commitAtomicallyWithIdempotency(transaction)
    return committedResult(commit)
  }

  return terminalRunResult(run)
}
```

## 29. Decyzja końcowa do przeniesienia na schemat blokowy

Pierwszy implementowany przepływ powinien być dokładnie taki:

```text
request/selection
→ normalized IntentContract
→ live ContextBundle
→ adaptive strategy decision
→ one branch lub differentiated portfolio
→ hierarchical PlanGraph
→ dependency-ready GenerationJobs równolegle
→ native apply_design_patch calls
→ JSX-like subtree parse
→ typed DesignAST
→ dependency-closed primitive PatchSet
→ atomic draft apply
→ render + hard gates
→ stable semantic checkpoints
→ selection/steer/replan
→ base re-read + safe rebase albo conflict
→ immutable transaction + approval
→ final cancel/revision/base fence
→ atomic canonical commit
```

Przez cały czas działa niezależny heartbeat ≤ 1 s. Heartbeat zapewnia widoczną obecność i prawdziwy status; nie zastępuje semantic checkpointu, a semantic checkpoint nie zastępuje commitu.
