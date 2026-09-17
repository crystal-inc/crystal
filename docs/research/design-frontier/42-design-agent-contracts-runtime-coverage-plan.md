# Design Agent v0.2 Contracts, Runtime Catalog, and Coverage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish the frozen shared protocol and machine-generated algorithm inventory that every later server, workspace, and client implementation must satisfy.

**Architecture:** A root generator reads the validated Excalidraw physical graph and manifest oracle, verifies frozen hashes, and emits an immutable TypeScript runtime catalog plus an exhaustive JSON coverage inventory. Shared Zod contracts in `@repo/api-contracts` define the only client/server wire format. Server runtime code consumes the generated catalog through a closed handler registry; later plans supply domain handlers without changing graph identity.

**Tech Stack:** Node.js ESM, TypeScript 5 compiler API, Zod, oRPC contracts, Vitest, Node test runner.

**Spec:** [`40-greenfield-no-context-implementation-design.md`](40-greenfield-no-context-implementation-design.md)

## Global Constraints

- Inputs and expected SHA-256 values come only from [`design-agent-v0.2-greenfield-no-context-freeze.json`](design-agent-v0.2-greenfield-no-context-freeze.json).
- Physical graph inventory is exactly 1,313 nodes and 3,253 bound edges before profile projection.
- `validate-algorithm-v0.2.cli.mjs` is a helper and never counts as the validator entrypoint.
- A profile disposition is materialized as an exact generated ID list; prefix selectors may generate the list but cannot replace it at runtime.
- Only project-context, `alg2_mm_*`, `alg2_brf_*`, and `alg2_brr_*` capability rows may become `DISABLED_BY_PROFILE`; rollback remains executable.
- Request-local evidence and the `NO_EXISTING_DS → greenfield seed → READY_WITH_GAPS` path remain executable.
- Generated files are deterministic and fail CI on byte drift.
- Shared contracts use strict objects and discriminated unions; no client-local mirror of the server event schema survives cutover.

---

## File Structure

### Superproject

- Create `scripts/design-agent/verify-freeze.mjs` — validates the selected code baseline once and validates immutable dossier hashes/graph cardinalities throughout implementation.
- Create `scripts/design-agent/verify-freeze.test.mjs` — mutation tests for every frozen field and file hash.
- Create `scripts/design-agent/build-algorithm-catalog.mjs` — deterministic physical graph/profile/catalog generator.
- Create `scripts/design-agent/build-algorithm-catalog.test.mjs` — inventory, disposition, byte-stability, and mutation tests.
- Create `scripts/design-agent/validate-implementation-coverage.mjs` — joins generated inventory with exported implementation registrations.
- Create `scripts/design-agent/validate-implementation-coverage.test.mjs` — missing/duplicate/stale/symbol/test/disposition attacks.
- Create `docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json` — exact node/edge disposition list.
- Create `docs/research/design-frontier/algorithm-v0.2-implementation-coverage.generated.json` — exhaustive generated inventory; registrations are joined during validation, not hand-edited here.
- Create `packages/server/api-contracts/src/frontier-run/v2/identity.ts` — bounded ID/hash/sequence schemas.
- Create `packages/server/api-contracts/src/frontier-run/v2/request.ts` — request, autonomy, evidence, destination, and budget schemas; actor authority is server-derived.
- Create `packages/server/api-contracts/src/frontier-run/v2/evidence.ts` — bounded prepare/complete request-local evidence upload schemas.
- Create `packages/server/api-contracts/src/frontier-run/v2/commands.ts` — exhaustive command union.
- Create `packages/server/api-contracts/src/frontier-run/v2/events.ts` — replayable event envelope plus independent ephemeral presence ticks.
- Create `packages/server/api-contracts/src/frontier-run/v2/snapshots.ts` — run snapshot and terminal result schemas.
- Create `packages/server/api-contracts/src/frontier-run/v2/contract.ts` — oRPC `start`, `command`, `snapshot`, `acknowledge`, `readCheckpoint`, and `events` contract.
- Create `packages/server/api-contracts/src/frontier-run/v2/contract.test.ts` — schema and transport-shape tests.
- Create `packages/server/api-contracts/src/frontier-run/v2/index.ts` — frontier-run v2 exports.
- Modify `packages/server/api-contracts/src/index.ts` — add the v2 `frontierRun` contract to `apiContract`.
- Modify `package.json` — add freeze/catalog/coverage scripts.

### Crystal Server repository

- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts` — generated immutable nodes, edges, decisions, loops, and dispositions.
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/algorithm-runtime.ts` — catalog interpreter and transition result algebra.
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/algorithm-handler-registry.ts` — closed handler and coverage-registration seam.
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/execution-profile.ts` — frozen profile type and runtime assertion.
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/module-contracts.ts` — immutable A/B/C/RB request/result/event/checkpoint/CandidateSet seams.
- Create `.private/crystal-server/apps/server/__tests__/features/frontier-run/v2/domain/algorithm-runtime.test.ts` — transition/guard/profile runtime tests.
- Create `.private/crystal-server/apps/server/__tests__/features/frontier-run/v2/domain/algorithm-handler-registry.test.ts` — duplicate, missing, disabled, and contract registration tests.

## Stable Interfaces Produced

```ts
export type AlgorithmStepResultV1 =
  | Readonly<{ kind: 'FOLLOW'; guard: string; artifacts: readonly ArtifactRefV1[] }>
  | Readonly<{ kind: 'WAIT'; checkpoint: CheckpointRefV1 }>
  | Readonly<{ kind: 'TERMINAL'; outcome: RunOutcomeV1 }>

export interface AlgorithmNodeHandlerV1 {
  readonly nodeId: AlgorithmNodeId
  execute(input: AlgorithmNodeInputV1): Promise<AlgorithmStepResultV1>
}

export type ImplementationCoverageRegistrationV1 = Readonly<{
  algorithmIds: readonly string[]
  implementationSymbol: `${string}#${string}`
  testIds: readonly string[]
}>
```

The generated catalog also carries immutable per-node `allowedResultKinds`, a declared wait/wake contract for every node allowed to return `WAIT`, and the single `terminalAuthorityNodeId`. `WAIT` and `TERMINAL` are not generally available just because they occur in the TypeScript union.

Later plans import these types and export `ImplementationCoverageRegistrationV1[]` from each deep module.

`module-contracts.ts` freezes the exact `ContextEnginePort.acquire`, `CandidateEnginePort.generate`, `CandidateRepairPort.repair`, `DecisionCommitEngine.execute`, and `RollbackEngine.execute` seams plus every request/result/event union crossing those boundaries. It includes immutable CandidateSet member/source-map/evaluation-input refs and the semantic checkpoint manifest expected by both C and the client; Plans 43/44 implement these contracts rather than redefining them.

### Task C1: Frozen Dossier Verifier

**Files:**
- Create: `scripts/design-agent/verify-freeze.mjs`
- Create: `scripts/design-agent/verify-freeze.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Consumes: `design-agent-v0.2-greenfield-no-context-freeze.json`
- Produces: `verifyFreeze(rootDir, freezePath, { requireCodeBaseline }): FreezeVerificationResult`

- [ ] **Step 1: Write failing hash and baseline tests**

```js
test('accepts the exact frozen dossier, selected commits, graph, and validator suite in baseline mode', () => {
  assert.deepEqual(verifyFreeze(repoRoot, freezePath, { requireCodeBaseline: true }), {
    ok: true,
    nodeCount: 1313,
    edgeCount: 3253,
    validatorTestCount: 514,
    documentCount: 6,
  })
})

test('accepts later implementation commits while inputs remain frozen', () => {
  assert.equal(verifyFreeze(laterCodeRepo, freezePath, { requireCodeBaseline: false }).ok, true)
})

test.each(['documents[0].sha256', 'codeBaseline.superprojectCommit', 'algorithmBaseline.nodeCount'])(
  'rejects mutation at %s',
  (path) => assert.throws(() => verifyMutatedFreeze(path), FreezeMismatchError),
)
```

- [ ] **Step 2: Run the tests and prove the verifier is absent**

Run: `node --test scripts/design-agent/verify-freeze.test.mjs`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `verify-freeze.mjs`.

- [ ] **Step 3: Implement bounded SHA-256 and git-baseline verification**

```js
export function verifyFreeze(rootDir, freezePath, { requireCodeBaseline }) {
  const freeze = parseClosedFreeze(readJson(freezePath))
  if (requireCodeBaseline) {
    const actualSuper = git(rootDir, ['rev-parse', 'HEAD'])
    const serverDir = join(rootDir, '.private/crystal-server')
    const actualServer = git(serverDir, ['rev-parse', 'HEAD'])
    assertEqual(actualSuper, freeze.codeBaseline.superprojectCommit, 'superproject commit')
    assertEqual(actualServer, freeze.codeBaseline.serverCommit, 'server commit')
  }
  for (const row of freeze.documents) {
    assertEqual(sha256File(join(rootDir, row.path)), row.sha256, row.path)
  }
  const graph = readAndBuildFrozenGraph(rootDir)
  assertEqual(graph.nodes.size, freeze.algorithmBaseline.nodeCount, 'node count')
  assertEqual(graph.edges.length, freeze.algorithmBaseline.edgeCount, 'edge count')
  const validatorTestCount = requireCodeBaseline ? runFrozenValidatorSuite(rootDir) : freeze.algorithmBaseline.validatorTestCount
  assertEqual(validatorTestCount, freeze.algorithmBaseline.validatorTestCount, 'validator test count')
  return Object.freeze({ ok: true, nodeCount: graph.nodes.size, edgeCount: graph.edges.length, validatorTestCount, documentCount: freeze.documents.length })
}
```

The closed parser accepts exactly the keys present in the freeze file, lowercase 64-byte hex digests, and positive safe cardinalities. It resolves every document path under `rootDir` and rejects path escape. Baseline mode enumerates the frozen `validate-algorithm-v0.2*.test.mjs` files, runs the real Node test runner, and requires exactly 514 passed with zero failed/skipped/todo; input-only mode leaves that expensive execution to the explicit final validator-suite command.

- [ ] **Step 4: Add executable scripts**

```json
{
  "design-agent:freeze:baseline": "node scripts/design-agent/verify-freeze.mjs --require-code-baseline docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json",
  "design-agent:freeze": "node scripts/design-agent/verify-freeze.mjs --inputs-only docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json"
}
```

- [ ] **Step 5: Verify success and mutation rejection**

Run after writing the verifier but before its first commit or any product/catalog edit: `node --test scripts/design-agent/verify-freeze.test.mjs && pnpm design-agent:freeze:baseline`

Run after implementation has begun: `pnpm design-agent:freeze`

Expected: tests PASS; CLI prints one JSON object with `ok: true`, `nodeCount: 1313`, and `edgeCount: 3253`.

- [ ] **Step 6: Commit the verifier**

```bash
git add package.json scripts/design-agent/verify-freeze.mjs scripts/design-agent/verify-freeze.test.mjs
git commit -m "build(design-agent): verify frozen algorithm inputs"
```

**Completion criterion:** every frozen document, both selected repository commits, graph cardinalities, and the 514-test baseline are checked before the verifier's first commit or any product/catalog edit; immutable input checks remain runnable after implementation commits; every single-field mutation fixture fails with a named mismatch.

### Task C2: Shared Wire Contract

**Files:**
- Create: `packages/server/api-contracts/src/frontier-run/v2/identity.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/request.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/evidence.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/commands.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/events.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/snapshots.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/contract.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/contract.test.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/index.ts`
- Modify: `packages/server/api-contracts/src/index.ts`

**Interfaces:**
- Consumes: frozen request/event contracts from the spec and algorithm manifest.
- Produces: `frontierRunContractV2`, `RunRequestV1`, `RunCommandV1`, the closed `RunEventV1` union, `PresenceTickV1`, `RunSnapshotV1`, `RunOutcomeV1`.

- [ ] **Step 1: Write strict schema tests for request and autonomy**

```ts
it.each(['SUGGEST', 'DRAFT', 'DELEGATED_SCOPED'] as const)('accepts autonomy %s', (autonomy) => {
  expect(RunRequestSchema.parse(validRequest({ autonomy })).autonomy).toBe(autonomy)
})

it('preserves existing-design targeting for the profile gate', () => {
  expect(RunRequestSchema.parse(validRequest({ selectedEntityIds: ['existing'] })).selectedEntityIds).toEqual(['existing'])
})

it('rejects unknown keys in every command', () => {
  expect(() => RunCommandSchema.parse({ kind: 'PAUSE', requestId: id(), surprise: true })).toThrow()
})

it('binds evidence upload preparation without accepting browser authority', () => {
  expect(PrepareEvidenceUploadInputSchema.parse(validEvidenceUpload())).toMatchObject({ schemaVersion: 1 })
  expect(() => PrepareEvidenceUploadInputSchema.parse({ ...validEvidenceUpload(), actorId: id() })).toThrow()
})
```

- [ ] **Step 2: Implement identity, request, and evidence schemas**

```ts
export const RunRequestSchema = z.object({
  schemaVersion: z.literal(1),
  requestId: IdSchema,
  workspaceId: IdSchema,
  projectId: IdSchema.optional(),
  documentId: IdSchema,
  destination: RunDestinationSchema,
  observedDocumentHead: z.object({
    serverSequence: z.number().int().nonnegative().safe(),
    stateHash: Sha256Schema,
  }).strict(),
  requestedScope: RequestedDesignScopeSchema,
  userText: z.string().min(1).max(100_000),
  selectedEntityIds: z.array(IdSchema).max(10_000),
  gestureInputs: z.array(GestureInputSchema).max(256),
  attachments: z.array(RequestEvidenceRefSchema).max(32),
  references: z.array(ReferenceUseRequestSchema).max(32),
  protectedEntityIds: z.array(IdSchema).max(10_000),
  explicitConstraints: z.array(UserConstraintSchema).max(256),
  autonomy: z.enum(['SUGGEST', 'DRAFT', 'DELEGATED_SCOPED']),
  latencyPriority: z.enum(['INTERACTIVE', 'BALANCED', 'QUALITY']),
  requestedDiversity: z.enum(['NONE', 'LOW', 'MEDIUM', 'HIGH']),
  explanationDepth: z.enum(['BASIC', 'EXPANDED', 'DIAGNOSTIC']),
  budget: RunBudgetSchema,
  clientCapabilities: ClientCapabilitiesSchema,
}).strict()
```

`ReferenceUseRequestSchema` distinguishes `DIRECTION`, `ELEMENT_TREATMENT`, and `EXACT_REPRODUCTION`; exact reproduction requires an explicit policy-purpose field and never arises from free text normalization alone.

`evidence.ts` defines a two-step immutable upload contract. Preparation binds `requestId`, `workspaceId`, claimed SHA-256, media type, byte length, display name, and intended use; completion carries only the opaque grant ID plus the same request/workspace identity. The returned `RequestEvidenceRefSchema` contains the server-verified owner scope, digest, media metadata, policy/use binding, and immutable artifact reference. Neither procedure accepts actor fields or raw object-store keys.

- [ ] **Step 3: Implement the exhaustive command union**

```ts
export const RunCommandSchema = z.discriminatedUnion('kind', [
  SteerCommandSchema,
  PauseCommandSchema,
  ResumeCommandSchema,
  CancelCommandSchema,
  ReconnectCommandSchema,
  TakeOverCommandSchema,
  CanonicalDependencyChangedCommandSchema,
  SelectCandidateCommandSchema,
  AcceptAllCommandSchema,
  AcceptPartialCommandSchema,
  RejectCommandSchema,
  ApproveCommandSchema,
  ApproveWithLimitsCommandSchema,
  ReauthorizeCommandSchema,
  ResolveConflictCommandSchema,
  RequestRollbackCommandSchema,
])
```

Every member carries `schemaVersion`, `commandId`, `expectedRunEpoch`, numeric intent revision plus expected intent revision ID/hash, `expectedCancelEpoch`, expected base/profile/policy versions/hashes, and its command-specific checkpoint/candidate/evaluation/approval/conflict bindings.

- [ ] **Step 4: Implement separate replayable and ephemeral stream envelopes**

```ts
export const ReplayableRunEventSchema = z.object({
  schemaVersion: z.literal(1),
  runId: IdSchema,
  sequence: z.number().int().nonnegative().safe(),
  eventId: IdSchema,
  causeEventIds: z.array(IdSchema).max(64),
  durable: z.literal(true),
  fences: RunEventFencesSchema,
  branchId: IdSchema.nullable(),
  checkpointId: IdSchema.nullable(),
  classification: z.enum(['PREVIEW', 'DURABLE']),
  emittedAt: z.string().datetime(),
  payload: ReplayableRunEventPayloadSchema,
}).strict()

export const PresenceTickSchema = z.object({
  schemaVersion: z.literal(1),
  runId: IdSchema,
  sequence: z.number().int().nonnegative().safe(),
  eventId: IdSchema,
  causeEventIds: z.array(IdSchema).max(64),
  durable: z.literal(false),
  connectionId: IdSchema,
  presenceOrdinal: z.number().int().nonnegative().safe(),
  observedRunSequence: z.number().int().nonnegative().safe(),
  fences: RunEventFencesSchema,
  branchId: IdSchema.nullable(),
  checkpointId: IdSchema.nullable(),
  classification: z.literal('TELEMETRY'),
  stage: RunStageSchema,
  scope: z.string().max(1_000),
  emittedAt: z.string().datetime(),
}).strict()

export const RunEventSchema = z.union([ReplayableRunEventSchema, PresenceTickSchema])
```

`ReplayableRunEventSchema.sequence` is the gap-free PostgreSQL replay/ACK cursor. Every semantic checkpoint/preview and durable fact is persisted before emission and may advance the ACK watermark after processing; `PREVIEW` means non-canonical semantic authority, not ephemeral delivery, so those events still carry `durable: true`. Terminal and commit facts require classification `DURABLE`. `RunEventV1` is the frozen public union of replayable events and `PresenceTickV1`, so `DesignRunCore.events` remains `AsyncIterable<RunEventV1>` and every member retains the common frozen header: event/run ID, server-authoritative monotonic sequence, durability flag, timestamp, complete fences, causal IDs, branch, and checkpoint.

Presence retains classification `TELEMETRY` and `durable: false`. Its header `sequence` **must equal** `observedRunSequence`, the latest durable run head known when the tick is emitted; it may therefore repeat and never advances the run event head. `presenceOrdinal` orders ticks within one connection. Presence is droppable/coalescible and never acknowledged; its loss cannot create a replay gap. The client's `afterSequence` and ACK always refer to the gap-free durable run head, never the presence ordinal or the count of delivered envelopes.

`RunEventFencesSchema` binds `runEpoch`, numeric intent revision plus immutable intent revision ID/hash, cancel epoch, base document version/hash, context/profile hash, policy version/hash, branch version, lease generation, and relevant checkpoint/candidate hashes (nullable only where structurally inapplicable). Presence carries this same identity bundle, including the run epoch and immutable intent/base/profile/policy identity, so an old connection can never refresh current activity. `causeEventIds` supports joins/multi-cause ancestry; a single predecessor is insufficient.

`RunOutcomeSchema` is a closed discriminated union and includes the public `NEEDS_CONTEXT` outcome used when A reports `AWAITING_CONTEXT_INPUT` with reason `NEEDS_CONTEXT`; this happens before any provider dispatch under the frozen profile.

Rollback payloads preserve the separate `COMMITTED`, `PARTIAL_COMPENSATION`, `CONFLICT`, `IMPOSSIBLE`, `INDETERMINATE`, `ALREADY_REVERSED`, and `DENIED` results through stream events and snapshots; `IMPOSSIBLE` and `INDETERMINATE` cannot be serialized as generic failure.

- [ ] **Step 5: Implement the oRPC contract and shared export**

```ts
export const frontierRunContractV2 = {
  prepareEvidenceUpload: oc.input(PrepareEvidenceUploadInputSchema).output(EvidenceUploadGrantSchema),
  completeEvidenceUpload: oc.input(CompleteEvidenceUploadInputSchema).output(RequestEvidenceRefSchema),
  locateResumable: oc.input(LocateResumableRunInputSchema).output(ResumableRunLocatorResultSchema),
  start: oc.input(StartRunInputSchema).output(RunAcceptedSchema),
  command: oc.input(CommandRunInputSchema).output(CommandReceiptSchema),
  snapshot: oc.input(ReadRunInputSchema).output(RunSnapshotSchema),
  acknowledge: oc.input(AckRunEventsInputSchema).output(AckReceiptSchema),
  readCheckpoint: oc.input(ReadCheckpointInputSchema).output(CheckpointArtifactSchema),
  events: oc.input(StreamRunEventsInputSchema).output(eventIterator(RunEventSchema)),
}
```

Add `frontierRun: frontierRunContractV2` to `apiContract`; export all v2 frontier-run types from the package index. The evidence procedures are authenticated unary operations that bind an upload to the future `requestId` without starting a run. `locateResumable` returns at most one principal/workspace/document-scoped resumable record: prefer the nonterminal run, otherwise the newest recent terminal run that still has pending canonical handoff, unread terminal delivery, or rollback eligibility. It includes snapshot/event/ACK/authoritative-commit identity and a bounded retention expiry; it cannot enumerate another actor's runs. The server derives `ActorRefV1` from its authenticated principal; strict schemas reject any client attempt to supply actor authority.

- [ ] **Step 6: Prove cross-field invariants and contract shape**

Run: `pnpm --filter=@repo/api-contracts test && pnpm --filter=@repo/api-contracts check-types`

Expected: PASS, including rejection tests for `PresenceTickV1.durable !== false`, `sequence !== observedRunSequence`, missing common-header/stale-result fields or multi-cause ancestry, illegal preview/durable pairing, non-monotonic snapshot cursors, stale command fences, and unknown-key cases.

- [ ] **Step 7: Commit the shared contract**

```bash
git add packages/server/api-contracts/src
git commit -m "feat(design-agent): add shared run protocol"
```

**Completion criterion:** the client and server can import one strict contract containing every start/control/review/commit/rollback operation and every event category; no live-draft-local wire mirror is needed by the new path.

### Task C3: Deterministic Physical Graph and Profile Catalog

**Files:**
- Create: `scripts/design-agent/build-algorithm-catalog.mjs`
- Create: `scripts/design-agent/build-algorithm-catalog.test.mjs`
- Create: `docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json`
- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: validated Excalidraw graph, graph manifest, human-readable catalog, freeze manifest.
- Produces: `buildCatalog(scene, manifest, profile): GeneratedCatalog` and byte-stable generated artifacts.

- [ ] **Step 1: Write inventory and mutation tests**

```js
test('extracts the exact frozen physical graph', () => {
  const catalog = buildFrozenCatalog()
  assert.equal(catalog.nodes.length, 1313)
  assert.equal(catalog.edges.length, 3253)
  assert.equal(new Set(catalog.nodes.map(({ id }) => id)).size, 1313)
  assert.equal(new Set(catalog.edges.map(({ id }) => id)).size, 3253)
})

test('keeps rollback executable and disables all MM/BRF/BRR rows', () => {
  assert.ok(rowsByPrefix('alg2_rb_').every(isExecutable))
  assert.ok(rowsByPrefix('alg2_mm_').every(isDisabled))
  assert.ok(rowsByPrefix('alg2_brf_').every(isDisabled))
  assert.ok(rowsByPrefix('alg2_brr_').every(isDisabled))
})
```

- [ ] **Step 2: Reuse the validator's graph builder and reject unvalidated input**

```js
import { buildGraph, readScene } from '../../docs/research/design-frontier/validate-algorithm-v0.2.implementation.mjs'
import { run as validateAlgorithm } from '../../docs/research/design-frontier/validate-algorithm-v0.2.runner.mjs'

export function buildCatalog(scenePath, manifestPath, profileSource) {
  const validation = validateAlgorithm(scenePath, manifestPath)
  if (validation !== 0) throw new Error('algorithm validator rejected catalog input')
  const graph = buildGraph(readScene(scenePath))
  return materializeCatalog(graph, readJson(manifestPath), profileSource)
}
```

The implementation invokes the exported runner result used by the real CLI and independently asserts the frozen counts; it never calls the helper-only CLI module.

- [ ] **Step 3: Materialize the exact profile projection**

```js
const profile = {
  id: 'GREENFIELD_NO_CONTEXT',
  retainedGreenfieldIds: new Set([
    'alg2_m_call_a',
    'alg2_a_no_existing_ds',
    'alg2_a_greenfield_seed',
    'alg2_a_result_gaps',
    'alg2_m_context_gate',
    'alg2_m_call_b',
  ]),
  disabledMachinePrefixes: ['alg2_mm_', 'alg2_brf_', 'alg2_brr_'],
}
```

For Module A, generate an exact review file by classifying each physical A node as `REQUEST_EVIDENCE`, `GREENFIELD_BOOTSTRAP`, or `PROJECT_CONTEXT`. Only the third class disables. Edges inherit executable status when both endpoints remain executable; edges touching a disabled row are emitted individually as disabled unless they are an explicit typed profile-settlement adapter. The generated JSON contains every ID, label, source/target for edges, capability class, disposition, and profile rule.

- [ ] **Step 4: Emit a frozen TypeScript catalog**

```ts
export const ALGORITHM_V0_2_CATALOG = Object.freeze({
  version: '2.0.0',
  profileId: 'GREENFIELD_NO_CONTEXT',
  nodes: Object.freeze([...]),
  edges: Object.freeze([...]),
  decisions: Object.freeze([...]),
  loops: Object.freeze([...]),
  passiveContracts: Object.freeze([...]),
} as const)
```

The generator sorts only by original physical order; decision guard multiplicity and order remain untouched. It writes through a temporary file and replaces the target only when bytes differ.

- [ ] **Step 5: Add generation and drift-check scripts**

```json
{
  "design-agent:catalog": "node scripts/design-agent/build-algorithm-catalog.mjs --write",
  "design-agent:catalog:check": "node scripts/design-agent/build-algorithm-catalog.mjs --check"
}
```

- [ ] **Step 6: Run byte-stability and mutation verification**

Run: `node --test scripts/design-agent/build-algorithm-catalog.test.mjs && pnpm design-agent:catalog:check`

Expected: PASS; deleting, duplicating, retargeting, relabeling, or reclassifying one physical row produces a named failure.

- [ ] **Step 7: Commit generated catalog changes in both repositories**

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts
git -C .private/crystal-server commit -m "build(design-agent): generate executable algorithm catalog"
git add package.json scripts/design-agent docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json
git commit -m "build(design-agent): freeze greenfield profile projection"
```

**Completion criterion:** regenerated output is byte-identical; every physical node and edge has one exact profile disposition; request evidence and rollback remain executable; only the approved capability classes are disabled.

### Task C4: Algorithm Runtime and Closed Handler Registry

**Files:**
- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/execution-profile.ts`
- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/module-contracts.ts`
- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/algorithm-runtime.ts`
- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/algorithm-handler-registry.ts`
- Create: `.private/crystal-server/apps/server/__tests__/features/frontier-run/v2/domain/algorithm-runtime.test.ts`
- Create: `.private/crystal-server/apps/server/__tests__/features/frontier-run/v2/domain/algorithm-handler-registry.test.ts`

**Interfaces:**
- Consumes: `ALGORITHM_V0_2_CATALOG`, shared run identity/fence types.
- Produces: `createAlgorithmRuntime`, `createAlgorithmHandlerRegistry`, `ImplementationCoverageRegistrationV1`.

- [ ] **Step 1: Write failing transition tests**

```ts
it('follows exactly one matching guard edge', async () => {
  const runtime = createAlgorithmRuntime(fixtureCatalog(), fixtureRegistry({
    decision: async () => ({ kind: 'FOLLOW', guard: 'PASS', artifacts: [] }),
  }))
  await expect(runtime.step(inputAt('decision'))).resolves.toMatchObject({ nextNodeId: 'passed' })
})

it.each(['no matching edge', 'two matching edges', 'disabled node', 'unregistered handler'])(
  'fails closed on %s',
  async (attack) => expect(runtimeForAttack(attack).step(input())).rejects.toThrow(),
)
```

- [ ] **Step 2: Implement the frozen execution profile assertion**

```ts
export const GREENFIELD_NO_CONTEXT_PROFILE = Object.freeze({
  id: 'GREENFIELD_NO_CONTEXT',
  projectContext: 'DISABLED',
  longTermMemory: 'DISABLED',
  designCodeBridge: 'DISABLED',
  rollback: 'ENABLED',
} as const)
```

`assertExecutionProfile` compares every field and rejects additive keys; callers cannot construct a weaker runtime profile.

- [ ] **Step 3: Freeze cross-module request/result/event contracts**

Define the stable interfaces and closed ContextResult, CandidateSet/result, candidate-repair request/event, DecisionEngineEvent, RollbackEngineEvent, semantic checkpoint, and artifact-reference structures used by Plans 43–45. Runtime schemas reject mutable/unbounded collections, missing fences/hashes, unknown result variants, or a submodule-created final `RunOutcome`. Contract tests compile fixture adapters for every port and mutation-test every discriminator.

- [ ] **Step 4: Implement the closed registry**

```ts
export function createAlgorithmHandlerRegistry(
  handlers: readonly AlgorithmNodeHandlerV1[],
): AlgorithmHandlerRegistryV1 {
  const byNode = new Map<string, AlgorithmNodeHandlerV1>()
  for (const handler of handlers) {
    const row = nodeById(handler.nodeId)
    if (!row || row.disposition !== 'EXECUTABLE' || byNode.has(handler.nodeId)) {
      throw new AlgorithmRegistrationError(handler.nodeId)
    }
    byNode.set(handler.nodeId, Object.freeze(handler))
  }
  return Object.freeze({ require: (nodeId) => requireRegistered(byNode, nodeId) })
}
```

Passive `CONTRACT_ASSERTED` rows register through `ImplementationCoverageRegistrationV1`, not an executable handler. Disabled rows reject handler registration.

- [ ] **Step 5: Implement exact edge resolution**

```ts
async function step(input: AlgorithmNodeInputV1): Promise<AlgorithmTransitionV1> {
  const node = requireExecutableCurrentNode(input)
  const result = await registry.require(node.id).execute(input)
  assertResultKindAllowed(node, result.kind)
  if (result.kind === 'WAIT') return freezeDeclaredWait(node, result)
  if (result.kind === 'TERMINAL') return freezeMTerminal(node, result)
  const matches = outgoing(node.id).filter((edge) => edge.guard === result.guard)
  if (matches.length !== 1) throw new AlgorithmTransitionError(node.id, result.guard, matches.length)
  return freezeTransition(node, matches[0]!, result)
}
```

The transition verifies run/intent/cancel/profile/catalog hashes before and after handler execution. A stale result becomes a typed quarantine event and does not advance state. `freezeDeclaredWait` requires catalog-declared wait-node kind, wake event/command, timeout/deadline behavior, and persisted checkpoint. `freezeMTerminal` requires both the catalog's single terminal node and module `M`; handlers owned by A/B/C/RB cannot import/construct `RunOutcomeV1` and must follow back to M with a typed module result.

- [ ] **Step 6: Run server domain tests**

Run: `pnpm server:test -- algorithm-runtime algorithm-handler-registry && pnpm server:check-types`

Expected: PASS for exact guard selection, declared wait/terminal results, stale fences, disabled registration, duplicate handler, and catalog hash mismatch. Mutation tests force `WAIT` from an ordinary executable node and `TERMINAL` from B/C/RB; both must fail closed without appending a terminal event.

- [ ] **Step 7: Commit the runtime seam**

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2 apps/server/__tests__/features/frontier-run/v2
git -C .private/crystal-server commit -m "feat(design-agent): add frozen algorithm runtime"
```

**Completion criterion:** fixture executions can advance only along one catalog edge; disabled rows cannot execute; all later domain work has one handler-registration seam and one transition result algebra.

### Task C5: Mechanical Implementation Coverage Gate

**Files:**
- Create: `scripts/design-agent/validate-implementation-coverage.mjs`
- Create: `scripts/design-agent/validate-implementation-coverage.test.mjs`
- Create: `docs/research/design-frontier/algorithm-v0.2-implementation-coverage.generated.json`
- Modify: `package.json`

**Interfaces:**
- Consumes: generated catalog, exact profile projection, server/client/workspace coverage registration exports.
- Produces: `validateImplementationCoverage(input): CoverageReportV1` and final `pnpm design-agent:coverage` gate.

- [ ] **Step 1: Write attacks against every coverage invariant**

```js
test.each([
  'missing algorithm id',
  'duplicate registration',
  'disabled row with executable handler',
  'executable row without symbol',
  'missing test id',
  'nonexistent source symbol',
  'stale edge topology',
  'loop without exhaustion test',
])('rejects %s', (attack) => assert.throws(() => validateFixture(attack)))
```

- [ ] **Step 2: Define the exact coverage row**

```ts
type CoverageRow = Readonly<{
  algorithmId: string
  kind: 'NODE' | 'EDGE' | 'LOOP' | 'PASSIVE_CONTRACT'
  disposition: 'EXECUTABLE' | 'CONTRACT_ASSERTED' | 'DISABLED_BY_PROFILE'
  module: 'M' | 'A' | 'B' | 'C' | 'RB' | 'PROFILE'
  implementationSymbols: readonly `${string}#${string}`[]
  testIds: readonly string[]
  sourceNodeId?: string
  targetNodeId?: string
  guard?: string
  profileRule?: string
  deliverySlice: 'PLAN_42' | 'PLAN_43' | 'PLAN_44' | 'PLAN_45'
}>
```

- [ ] **Step 3: Join inventory with registrations and validate real symbols**

The validator loads TypeScript through `typescript-task6`, parses each `path#exportName`, and proves that the named exported declaration exists. It loads Vitest/Node test source and requires each `testId` literal to occur exactly once in the declared test file. Decision edge registrations must name a scenario/property test whose table contains that edge ID; loop registrations must bind counter, limit, deadline, stop, and exhausted-result assertions. `deliverySlice` is an exact generated ID assignment reviewed alongside the profile projection; mutation tests reject an unassigned, duplicate, or later-slice dependency on an earlier slice.

```js
for (const row of inventory) {
  const registrations = registrationsById.get(row.algorithmId) ?? []
  assertExpectedMultiplicity(row, registrations)
  assertDispositionCompatible(row, registrations)
  for (const symbol of flatSymbols(registrations)) assertExportExists(tsProgram, symbol)
  for (const testId of flatTestIds(registrations)) assertTestIdExists(testIndex, testId)
}
```

- [ ] **Step 4: Emit exhaustive JSON and two CLI modes**

```json
{
  "design-agent:coverage:inventory": "node scripts/design-agent/validate-implementation-coverage.mjs --inventory-only",
  "design-agent:coverage:through-plan43": "node scripts/design-agent/validate-implementation-coverage.mjs --through PLAN_43",
  "design-agent:coverage:through-plan44": "node scripts/design-agent/validate-implementation-coverage.mjs --through PLAN_44",
  "design-agent:coverage": "node scripts/design-agent/validate-implementation-coverage.mjs --complete"
}
```

`--inventory-only` passes after this task when all graph/profile rows exist. A staged mode requires complete symbol/test evidence for every row assigned at or before that delivery slice and rejects a registration from an unexecuted later slice; it is not a generic “ignore missing” switch. `--complete` remains red with an exact missing-registration report until Plans 43–45 export every implementation registration; it never treats the partial state as completion.

- [ ] **Step 5: Verify inventory success and expected complete-mode failure**

Run: `node --test scripts/design-agent/validate-implementation-coverage.test.mjs && pnpm design-agent:coverage:inventory`

Expected: PASS.

Run: `pnpm design-agent:coverage`

Expected at this checkpoint: FAIL with only `MISSING_IMPLEMENTATION_REGISTRATION` findings for the executable/contract rows assigned to Plans 43–45; zero inventory, topology, or illegal-profile findings.

- [ ] **Step 6: Commit the coverage gate**

```bash
git add package.json scripts/design-agent/validate-implementation-coverage.mjs scripts/design-agent/validate-implementation-coverage.test.mjs docs/research/design-frontier/algorithm-v0.2-implementation-coverage.generated.json
git commit -m "test(design-agent): enforce algorithm implementation coverage"
```

**Completion criterion:** inventory-only coverage is green and complete coverage is red for one explicit reason—later implementation registrations do not exist yet. Every mutation of identity, topology, profile disposition, symbol, test, or loop proof is rejected.

## Plan Verification

Run:

```bash
pnpm design-agent:freeze
pnpm design-agent:catalog:check
pnpm design-agent:coverage:inventory
node docs/research/design-frontier/validate-algorithm-v0.2.mjs \
  docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw \
  docs/research/design-frontier/algorithm-v0.2-graph-manifest.json
node --test docs/research/design-frontier/validate-algorithm-v0.2*.test.mjs
pnpm --filter=@repo/api-contracts test
pnpm --filter=@repo/api-contracts check-types
pnpm server:test -- algorithm-runtime algorithm-handler-registry
pnpm server:check-types
```

## Completion Criterion

The exact frozen graph and profile can be regenerated byte-for-byte, client and server share one strict protocol, the runtime cannot advance outside one catalog edge, and coverage inventory has zero gaps. Full implementation coverage is intentionally and visibly red only for registrations delivered by Plans 43–45.
