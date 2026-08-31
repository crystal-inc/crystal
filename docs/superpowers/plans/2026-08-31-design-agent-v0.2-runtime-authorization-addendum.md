# Design Agent v0.2 Runtime Authorization Addendum Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unblock Plan 42 C3–C5 by freezing the approved runtime-authorization addendum, materializing a total 1,313-node authorization/profile-routing catalog, enforcing it in the server runtime, and extending the mechanical implementation-coverage gate without changing the original dossier or Task 6/Task 7 semantics.

**Architecture:** A separately hashed addendum becomes the only new policy input. The existing catalog generator joins that input with the frozen graph and Task 6/Task 7 oracles, while a deep server runtime consumes only generated authorization rows and verified checkpoint evidence. Delivery/recovery remains outside lifecycle `WAIT`, and C5 validates physical inventory with composite `(kind, algorithmId)` identities.

**Tech Stack:** Node.js ESM, `node:test`, TypeScript 5.9, Vitest, Zod v3, generated readonly TypeScript, SHA-256, TypeScript compiler API through `typescript-task6`, pnpm/Turbo.

**Spec:** `docs/superpowers/specs/2026-08-31-design-agent-v0.2-runtime-authorization-addendum-design.md`

**Parent plans:** `docs/research/design-frontier/41-design-agent-v0.2-implementation-master-plan.md` and `docs/research/design-frontier/42-design-agent-contracts-runtime-coverage-plan.md`

## Global Constraints

- Preserve superproject baseline `581032d6925d97578f235da7904d63c2b25e2920`, server baseline `4857349855108f8d3b04fc0985ffac74f3fa8069`, and old gitlink `7621d5faba09f7d001c0048e2f43a9b3191d1d00` as historical verification anchors.
- Do not alter the six existing dossier hashes, 1,313 physical nodes, 3,253 physical edges, or the 514-test validator contract.
- `DesignRunCore` retains exactly four lifecycle methods; delivery/recovery is a separate non-lifecycle seam.
- Exactly four nodes may return lifecycle `WAIT`; exactly `alg2_m_terminal` may return `TERMINAL`, owned by M.
- `alg2_rb_paused_delivery` is a read-only `STEPLESS` sink with `allowedResultKinds: []`; Task 6 restore processors are not lifecycle waits.
- No node may have both `FOLLOW` and `WAIT` authorization.
- Models and clients never write `LocalScene`, `WorkspaceDoc`, checkpoint authority, audit/outbox roots, or terminal outcomes.
- Do not invent numeric timeout, retry, retention, or backoff values.
- Addendum/profile adapters do not change physical graph counts or masquerade as physical edges.
- Use TDD for every new behavior. Never update a frozen hash merely to make a failing test pass.
- The integrator exclusively owns addendum files, shared contracts, generator/generated catalog, coverage generator, execution-profile policy, ledgers, and the final superproject gitlink.
- Workers are not alone in the codebase. They may edit only assigned paths, must preserve others' changes, and must not stage or revert the server gitlink.
- No merge or push.

## File and Ownership Map

| Owner | Paths | Responsibility |
| --- | --- | --- |
| Integrator | `docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum*.json`, `scripts/design-agent/verify-runtime-authorization-addendum*`, `package.json` | New frozen input and separate verifier |
| Integrator | `scripts/design-agent/build-algorithm-catalog*`, generated profile JSON, generated server catalog TS | Total profile adapters, runtime ingress, per-node authorization |
| Integrator | server `domain/execution-profile.ts`, `domain/module-contracts.ts`, their tests | Shared runtime/checkpoint/result contracts |
| Integrator | server `domain/algorithm-runtime.ts`, `algorithm-runtime.test.ts` | Result, transition, wait, wake, terminal enforcement |
| Integrator | server `domain/algorithm-handler-registry.ts`, `algorithm-handler-registry.test.ts` | Closed executable-handler registry |
| Integrator | `scripts/design-agent/validate-implementation-coverage*`, generated coverage JSON, `package.json` | C5 inventory, discovery, symbol/test validation |
| Integrator | `.superpowers/sdd/**/progress.md`, review reports, final gitlink | Checkpoints, integration, audits |

## Safe Parallelism

1. Tasks 1–6 run sequentially under the integrator because the frozen ownership table reserves the addendum, generated catalog/coverage, shared contracts, and all `frontier-run/v2` paths to that role.
2. At each task boundary, independent subagents may concurrently perform read-only spec review, test-design review, or focused verification. They do not edit integrator-owned paths.
3. Task 7 begins only after every integrator task passes its focused tests and two-stage review. Later Plans 43–45 may use implementation workers where their ownership table permits it.

---

### Task 1: Freeze and Verify the Runtime Authorization Addendum

**Files:**

- Create: `docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json`
- Create: `docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum-freeze.json`
- Create: `scripts/design-agent/verify-runtime-authorization-addendum.mjs`
- Create: `scripts/design-agent/verify-runtime-authorization-addendum.test.mjs`
- Modify: `package.json`

**Interfaces:**

- Consumes: the approved addendum spec, existing dossier freeze path, graph-manifest digest, canonical addendum bytes.
- Produces: `verifyRuntimeAuthorizationAddendum(repoRoot, addendumPath, freezePath): RuntimeAuthorizationAddendumVerificationV1` and `pnpm design-agent:authorization:freeze`.

- [ ] **Step 1: Write the closed-schema RED tests**

Add tests that demand the exact new artifact while proving the original verifier remains unchanged:

```js
test('accepts the exact authorization addendum without extending the six-document freeze', () => {
  assert.deepEqual(
    verifyRuntimeAuthorizationAddendum(repoRoot, addendumPath, freezePath),
    {
      ok: true,
      algorithmVersion: '2.0.0',
      profileId: 'GREENFIELD_NO_CONTEXT',
      authorizationSchemaVersion: 'runtime-authorization-v1',
      waitNodeCount: 4,
      profileAdapterCount: 5,
      runtimeIngressCount: 1,
      terminalAuthorityNodeId: 'alg2_m_terminal',
    },
  )
  assert.equal(verifyFreeze(repoRoot, dossierFreezePath, {
    requireCodeBaseline: false,
  }).documentCount, 6)
})

test.each([
  'unknown top-level key',
  'sparse profile array',
  'wrong dossier freeze digest',
  'wrong graph digest',
  'wrong addendum digest',
  'fifth wait node',
  'second terminal owner',
  'Task 6 delivery node promoted to WAIT',
  'numeric deadline policy',
])('rejects %s', (attack) => {
  assert.throws(() => verifyMutatedAddendum(attack), RuntimeAuthorizationAddendumError)
})
```

- [ ] **Step 2: Run the verifier tests and confirm RED**

Run:

```bash
node --test scripts/design-agent/verify-runtime-authorization-addendum.test.mjs
```

Expected: FAIL because the verifier module and frozen artifacts do not exist.

- [ ] **Step 3: Author the canonical addendum input**

Encode exactly the approved spec sections 3–8. The top-level keys are closed and ordered:

```ts
type RuntimeAuthorizationAddendumSourceV1 = Readonly<{
  schemaVersion: 1
  algorithmVersion: '2.0.0'
  profileId: 'GREENFIELD_NO_CONTEXT'
  authorizationSchemaVersion: 'runtime-authorization-v1'
  resultKindOrder: readonly ['FOLLOW', 'WAIT', 'TERMINAL']
  terminalAuthority: Readonly<{
    nodeId: 'alg2_m_terminal'
    module: 'M'
  }>
  profileDefinition: GreenfieldProfileDefinitionV1
  steplessInventories: SteplessInventoriesV1
  waitContracts: readonly [IntentWaitV1, ContextWaitV1, CandidateWaitV1, CDecisionJoinV1]
  runtimeIngressBindings: readonly [IntentClarificationIngressV1]
  profileAdapters: readonly [
    PolicyAllowedAdapterV1,
    PolicyPartialAdapterV1,
    CreativeEvidenceAdapterV1,
    GreenfieldSeedAdapterV1,
    NeedsContextTerminalAdapterV1,
  ]
}>
```

The profile definition carries the exact retained/request-evidence/disabled-prefix arrays currently closed in `build-algorithm-catalog.mjs`, plus the five adapter source-edge IDs. It is an input; generated profile JSON is not hashed as an input.

- [ ] **Step 4: Create the acyclic freeze record and verifier**

Calculate the canonical addendum digest only after formatting its final bytes:

```bash
shasum -a 256 docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json
shasum -a 256 docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json
shasum -a 256 docs/research/design-frontier/algorithm-v0.2-graph-manifest.json
```

The freeze record contains those three actual digests and never contains the generated profile digest. Implement closed-key, dense-array, exact-order, duplicate-ID, cross-reference, and digest validation. Export a stable error class with codes including:

```js
export class RuntimeAuthorizationAddendumError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`)
    this.name = 'RuntimeAuthorizationAddendumError'
    this.code = code
  }
}
```

- [ ] **Step 5: Add the separate package gate and run GREEN**

Add:

```json
{
  "design-agent:authorization:freeze": "node scripts/design-agent/verify-runtime-authorization-addendum.mjs docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum-freeze.json"
}
```

Run:

```bash
node --test scripts/design-agent/verify-runtime-authorization-addendum.test.mjs
pnpm design-agent:authorization:freeze
pnpm design-agent:freeze
```

Expected: all PASS; the last command still reports six documents, 1,313 nodes, 3,253 edges, and 514 validator tests.

- [ ] **Step 6: Commit only Task 1 paths**

```bash
git add package.json scripts/design-agent/verify-runtime-authorization-addendum.mjs scripts/design-agent/verify-runtime-authorization-addendum.test.mjs docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum.json docs/research/design-frontier/design-agent-v0.2-runtime-authorization-addendum-freeze.json
git commit -m "build(design-agent): freeze runtime authorization addendum"
```

**Completion criterion:** the new addendum has its own fail-closed verifier; the original freeze verifier and six-document result are byte- and behavior-stable.

### Task 2: Materialize Total Authorization and Profile Routing in C3

**Files:**

- Modify: `scripts/design-agent/build-algorithm-catalog.mjs`
- Modify: `scripts/design-agent/build-algorithm-catalog.test.mjs`
- Modify: `docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json`
- Modify: `.private/crystal-server/apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts`
- Update: `.superpowers/sdd/42-design-agent-contracts-runtime-coverage-plan/task-C3-report.md`
- Update: `.superpowers/sdd/42-design-agent-contracts-runtime-coverage-plan/progress.md`

**Interfaces:**

- Consumes: `verifyRuntimeAuthorizationAddendum`, the addendum source/freeze, physical graph order, manifest `passiveDeadEnds`, `terminalOwner`, Task 6 contract oracle, and Task 7 checkpoint oracle.
- Produces: `loadRuntimeAuthorizationAddendum`, `materializeProfileAdapters`, `materializeRuntimeIngressBindings`, `materializeNodeAuthorizations`, and generated catalog roots `authorizationSource`, `terminalAuthorityNodeId`, `waitContracts`, `runtimeIngressBindings`, and `profileAdapters`.

- [ ] **Step 1: Write RED catalog-totality tests**

Extend the existing catalog test with exact counts and identities:

```js
test('materializes a total closed runtime authorization in physical node order', () => {
  const result = catalog()
  assert.equal(result.nodes.length, 1313)
  assert.equal(new Set(result.nodes.map(({ id }) => id)).size, 1313)
  assert.equal(result.nodes.filter((row) => row.authorizationKind === 'WAIT_ONLY').length, 4)
  assert.equal(result.nodes.filter((row) => row.authorizationKind === 'M_TERMINAL_ONLY').length, 1)
  assert.deepEqual(
    result.nodes.filter((row) => row.authorizationKind === 'WAIT_ONLY').map(({ id }) => id),
    [
      'alg2_m_resumable_intent',
      'alg2_m_resumable_b',
      'alg2_m_resumable_c',
      'alg2_m_resumable_a',
    ],
  )
  assert.deepEqual(nodeById('alg2_rb_paused_delivery').allowedResultKinds, [])
  assert.equal(result.terminalAuthorityNodeId, 'alg2_m_terminal')
})

test('materializes five profile adapters and one nonphysical runtime ingress', () => {
  assert.deepEqual(catalog().profileAdapters.map(({ adapterId }) => adapterId), [
    'alg2_profile_a_policy_allowed_to_request_evidence',
    'alg2_profile_a_policy_partial_to_request_evidence',
    'alg2_profile_a_creative_evidence_to_no_existing_ds',
    'alg2_profile_a_greenfield_seed_to_ready_with_gaps',
    'alg2_profile_m_needs_context_terminal',
  ])
  assert.deepEqual(catalog().runtimeIngressBindings.map(({ bindingId }) => bindingId), [
    'alg2_runtime_m_intent_awaiting_clarification',
  ])
  assert.equal(catalog().edges.length, 3253)
})
```

- [ ] **Step 2: Run focused tests and confirm RED**

```bash
node --test scripts/design-agent/build-algorithm-catalog.test.mjs
```

Expected: existing 12 tests pass; new authorization/adapter tests fail because the fields are absent.

- [ ] **Step 3: Replace the hard-coded profile source with verified addendum data**

Keep the existing public generator entry points. `buildFrozenCatalog` first verifies the original freeze, then the addendum freeze, then loads the canonical profile definition. Do not execute or import generated output as input.

Expand projection comparison so node rows compare:

```js
[
  ['label', 'NODE_LABEL_MISMATCH'],
  ['capabilityClass', 'NODE_CAPABILITY_CLASS_MISMATCH'],
  ['disposition', 'NODE_DISPOSITION_MISMATCH'],
  ['profileRule', 'NODE_PROFILE_RULE_MISMATCH'],
  ['authorizationKind', 'NODE_AUTHORIZATION_KIND_MISMATCH'],
  ['allowedResultKinds', 'NODE_ALLOWED_RESULT_KINDS_MISMATCH'],
  ['waitContractId', 'NODE_WAIT_CONTRACT_MISMATCH'],
]
```

Use deep dense-array comparison for array fields; never compare array references.

- [ ] **Step 4: Materialize adapters, ingress, and authorization in closed order**

Implement the spec's exact seven-step classification. Privileged WAIT and terminal classification runs before generic executable-edge classification. `FOLLOW_ONLY` considers an executable physical route, a declared profile adapter, or the declared clarification ingress. Exact stepless membership comes from frozen passive/Task 6 sink inventories; an otherwise executable leaf throws `UNCLASSIFIED_EXECUTABLE_NODE`.

Physical edge rows remain unchanged in count and endpoint identity. A replaced source edge may be marked `TYPED_PROFILE_SETTLEMENT_ADAPTER`, but its physical target remains recorded; the adapter row separately records its executable target, artifact-transform contract, and `suppressesPhysicalRoute: true`. Runtime must never expose both the physical target and adapter target as competing matches.

- [ ] **Step 5: Add mutation tests for every new discriminator**

```js
test.each([
  ['remove authorization row', 'NODE_COUNT_MISMATCH'],
  ['promote rb paused delivery to WAIT', 'NODE_AUTHORIZATION_KIND_MISMATCH'],
  ['give a wait node FOLLOW', 'NODE_ALLOWED_RESULT_KINDS_MISMATCH'],
  ['change terminal owner', 'TERMINAL_AUTHORITY_MISMATCH'],
  ['duplicate adapter', 'PROFILE_ADAPTER_DUPLICATE'],
  ['retarget adapter', 'PROFILE_ADAPTER_TARGET_MISMATCH'],
  ['change adapter guard', 'PROFILE_ADAPTER_GUARD_MISMATCH'],
  ['turn runtime ingress into physical edge', 'RUNTIME_INGRESS_PHYSICAL_EDGE_COLLISION'],
  ['remove Task 7 join', 'TASK7_WAIT_CONTRACT_JOIN_MISMATCH'],
])('rejects %s', ([attack, code]) => {
  assertProjectionFailure(mutateAuthorizationCatalog(attack), code)
})
```

Also mutation-test sparse arrays and malicious rendered keys in the new nested fields using the existing hardened helpers.

- [ ] **Step 6: Regenerate both outputs and prove byte stability**

```bash
pnpm design-agent:catalog
node --test scripts/design-agent/build-algorithm-catalog.test.mjs
pnpm design-agent:catalog:check
pnpm design-agent:authorization:freeze
pnpm design-agent:freeze
```

Expected: PASS with 1,313 nodes, 3,253 physical edges, five adapters, one runtime ingress, four WAIT-only nodes, and one M terminal node.

- [ ] **Step 7: Compile and format the generated server catalog**

```bash
pnpm --filter=server exec tsc --noEmit --skipLibCheck --target ES2022 --module NodeNext --moduleResolution NodeNext .private/crystal-server/apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts
pnpm exec prettier --check scripts/design-agent/build-algorithm-catalog.mjs scripts/design-agent/build-algorithm-catalog.test.mjs docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json .private/crystal-server/apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts
```

- [ ] **Step 8: Commit server output, then superproject C3 changes**

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts
git -C .private/crystal-server commit -m "build(design-agent): add runtime authorization catalog"
git add scripts/design-agent/build-algorithm-catalog.mjs scripts/design-agent/build-algorithm-catalog.test.mjs docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json
git commit -m "build(design-agent): materialize runtime authorization"
```

Keep `.private/crystal-server` unstaged in the superproject. Update the C3 ledger with RED/GREEN commands, commits, and the resolved blocker evidence.

**Completion criterion:** C3 is complete; the generated outputs are byte-identical and no runtime policy is inferred outside the addendum/oracles.

### Task 3: Freeze Shared C4 Runtime and Checkpoint Contracts

**Files:**

- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/execution-profile.ts`
- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/module-contracts.ts`
- Create: `.private/crystal-server/apps/server/__tests__/features/frontier-run/v2/domain/execution-profile.test.ts`
- Create: `.private/crystal-server/apps/server/__tests__/features/frontier-run/v2/domain/module-contracts.test.ts`

**Interfaces:**

- Consumes: `ALGORITHM_V0_2_CATALOG`, `RunEventFencesV1`, `RunCommandV1`, `RunOutcomeV1`, `RunStatusV1`, and identity/hash types from `@repo/api-contracts/frontier-run/v2`.
- Produces: the original Plan 42 cross-module ports plus `AlgorithmStepResultV1`, `AlgorithmNodeInputV1`, `AlgorithmTransitionV1`, `MStageCheckpointRefV1`, `MStageCheckpointProofV1`, `MStageCheckpointPersistenceReceiptV1`, `CheckpointProofAuthorityPortV1`, and `ImplementationCoverageRegistrationV1`. The authorization resolver remains private to `algorithm-runtime.ts`.

- [ ] **Step 1: Write RED contract and compile-time tests**

```ts
it('keeps the result algebra closed', () => {
  expectTypeOf<AlgorithmStepResultV1>().toEqualTypeOf<
    | Readonly<{ kind: 'FOLLOW'; guard: string; artifacts: readonly AlgorithmArtifactRefV1[] }>
    | Readonly<{ kind: 'WAIT'; checkpoint: PersistedCheckpointRefV1 }>
    | Readonly<{ kind: 'TERMINAL'; outcome: RunOutcomeV1 }>
  >()
})

it('keeps stepless arrival as transition metadata rather than a handler result', () => {
  expectTypeOf<Extract<AlgorithmTransitionV1, { kind: 'FOLLOW' }>['nextExecution']>()
    .toEqualTypeOf<'HANDLER' | 'NONE'>()
})

it('requires full fences and persistence identity for an M checkpoint proof', () => {
  expect(() => assertMStageCheckpointProof(fixtureProof({ proofHash: undefined }))).toThrow(
    'WAIT_CHECKPOINT_NOT_PERSISTED',
  )
})

it('rejects additive execution-profile fields', () => {
  expect(() => assertExecutionProfile({
    ...GREENFIELD_NO_CONTEXT_PROFILE,
    memoryFallback: 'IN_PROCESS',
  })).toThrow('EXECUTION_PROFILE_MISMATCH')
})
```

- [ ] **Step 2: Run focused tests and confirm RED**

```bash
pnpm server:test -- execution-profile module-contracts
```

Expected: FAIL because the domain files do not exist.

- [ ] **Step 3: Implement the exact execution profile**

```ts
export const GREENFIELD_NO_CONTEXT_EXECUTION_PROFILE = Object.freeze({
  id: 'GREENFIELD_NO_CONTEXT',
  projectContext: 'DISABLED',
  longTermMemory: 'DISABLED',
  designCodeBridge: 'DISABLED',
  rollback: 'ENABLED',
} as const)
```

`assertExecutionProfile` rejects missing, changed, reordered canonical serialization, or additive keys. It also verifies catalog version/profile/addendum hash before any handler executes.

- [ ] **Step 4: Implement the closed checkpoint/result contracts**

Use a common persisted reference for M and the already frozen C proof family:

```ts
import type { IdV1, RunEventFencesV1, Sha256V1 } from '@repo/api-contracts'
import { ALGORITHM_V0_2_CATALOG } from '../generated/algorithm-v0.2.catalog'

export type AlgorithmNodeIdV1 = (typeof ALGORITHM_V0_2_CATALOG.nodes)[number]['id']
export type AlgorithmEdgeIdV1 = (typeof ALGORITHM_V0_2_CATALOG.edges)[number]['id']
export type RuntimeIngressBindingIdV1 =
  (typeof ALGORITHM_V0_2_CATALOG.runtimeIngressBindings)[number]['bindingId']
export type MWaitOriginVariantIdV1 =
  (typeof ALGORITHM_V0_2_CATALOG.waitContracts)[number]['origins'][number]['originVariantId']
export type MWaitWakeCaseIdV1 =
  (typeof ALGORITHM_V0_2_CATALOG.waitContracts)[number]['wakeCases'][number]['wakeCaseId']

export type AlgorithmArtifactRefV1 = Readonly<{
  artifactId: IdV1
  artifactHash: Sha256V1
  schemaId: string
}>

export type PersistedCheckpointRefV1 = Readonly<{
  kind: 'PERSISTED_RUN_CHECKPOINT'
  checkpointKind: 'M_INTENT' | 'M_CONTEXT' | 'M_CANDIDATE' | 'C_DECISION'
  checkpointId: IdV1
  checkpointHash: Sha256V1
  proofId: IdV1
  proofHash: Sha256V1
  persistenceReceiptId: IdV1
  persistenceReceiptHash: Sha256V1
}>

export type MStageCheckpointRefV1 = PersistedCheckpointRefV1 &
  Readonly<{ checkpointKind: 'M_INTENT' | 'M_CONTEXT' | 'M_CANDIDATE' }>

export type MStageCheckpointProofV1 = Readonly<{
  schemaVersion: 1
  checkpointKind: MStageCheckpointRefV1['checkpointKind']
  checkpointId: IdV1
  checkpointHash: Sha256V1
  proofId: IdV1
  runId: IdV1
  originVariantId: MWaitOriginVariantIdV1
  originIngressId: AlgorithmEdgeIdV1 | RuntimeIngressBindingIdV1
  fences: RunEventFencesV1
  stagePayloadRef: AlgorithmArtifactRefV1
  stagePayloadHash: Sha256V1
  deadlineSnapshotRef: AlgorithmArtifactRefV1
  deadlineSnapshotHash: Sha256V1
  allowedWakeCaseIds: readonly MWaitWakeCaseIdV1[]
  issuedDurableEventId: IdV1
  issuedDurableSequence: number
  proofHash: Sha256V1
}>
```

The M persistence receipt fields match spec section 5 exactly. C proof validation delegates to the exact Task 7 contract adapter; do not restate a smaller C proof. Define `Task7DurableCheckpointProofV1` from the complete Task 7 oracle field/profile tables and require the adapter to validate it with the existing Task 7 validator before returning it.

```ts
export type VerifiedCheckpointProofV1 =
  | Readonly<{ kind: 'VERIFIED_M_STAGE'; proof: MStageCheckpointProofV1 }>
  | Readonly<{ kind: 'VERIFIED_C_DECISION'; proof: Task7DurableCheckpointProofV1 }>

export interface CheckpointProofAuthorityPortV1 {
  verify(ref: PersistedCheckpointRefV1): Promise<VerifiedCheckpointProofV1>
}
```

`RunEventFencesV1` does not contain the algorithm catalog hash. `AlgorithmNodeInputV1` therefore carries a separate immutable runtime binding:

```ts
export type AlgorithmRuntimeCatalogBindingV1 = Readonly<{
  catalogVersion: '2.0.0'
  catalogHash: string
  authorizationSchemaVersion: 'runtime-authorization-v1'
  authorizationAddendumHash: string
  profileId: 'GREENFIELD_NO_CONTEXT'
}>
```

Runtime verifies this binding before and after handler execution. It must not overload `contextProfileHash` with catalog or addendum identity.

The original Plan 42 module ports remain closed. A/B/C/RB result unions return typed module results/events and do not contain `RunOutcomeV1`.

- [ ] **Step 5: Define the registry seam and coverage type**

```ts
export interface AlgorithmHandlerRegistryV1 {
  require(nodeId: AlgorithmNodeIdV1): AlgorithmNodeHandlerV1
}

export type ImplementationCoverageRegistrationV1 = Readonly<{
  algorithmIds: readonly string[]
  implementationSymbol: `${string}#${string}`
  testIds: readonly string[]
}>
```

The runtime authorization resolver and all policy helpers remain private to `algorithm-runtime.ts`. The shared contract exposes only the handler-registry interface and evidence types needed by consumers.

- [ ] **Step 6: Run contract tests, typecheck, lint, and commit**

```bash
pnpm server:test -- execution-profile module-contracts
pnpm server:check-types
pnpm server:lint
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2/domain/execution-profile.ts apps/server/src/features/frontier-run/v2/domain/module-contracts.ts apps/server/__tests__/features/frontier-run/v2/domain/execution-profile.test.ts apps/server/__tests__/features/frontier-run/v2/domain/module-contracts.test.ts
git -C .private/crystal-server commit -m "feat(design-agent): freeze runtime module contracts"
```

**Completion criterion:** runtime and registry implementations share one closed contract surface; M-stage proofs require full persisted authority; Task 7 C proofs remain exact.

### Task 4: Implement the Closed Handler Registry

**Files — integrator owns exclusively:**

- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/algorithm-handler-registry.ts`
- Create: `.private/crystal-server/apps/server/__tests__/features/frontier-run/v2/domain/algorithm-handler-registry.test.ts`

**Interfaces:**

- Consumes: `ALGORITHM_V0_2_CATALOG`, `AlgorithmNodeHandlerV1`, and `AlgorithmHandlerRegistryV1` from Task 3.
- Produces: `createAlgorithmHandlerRegistry` and `ALGORITHM_HANDLER_REGISTRY_COVERAGE`.

- [ ] **Step 1: Write RED registry tests**

```ts
it.each([
  ['disabled node', 'alg2_a_n03'],
  ['stepless node', 'alg2_rb_paused_delivery'],
  ['passive contract', 'alg2_zone_contracts'],
])('rejects handler registration for %s', (_label, nodeId) => {
  expect(() => createAlgorithmHandlerRegistry([fixtureHandler(nodeId)])).toThrow(
    'ALGORITHM_HANDLER_REGISTRATION_FORBIDDEN',
  )
})

it('rejects duplicate registrations without last-writer wins', () => {
  const handler = fixtureHandler('alg2_m_start')
  expect(() => createAlgorithmHandlerRegistry([handler, handler])).toThrow(
    'ALGORITHM_HANDLER_DUPLICATE',
  )
})
```

- [ ] **Step 2: Run the focused test and confirm RED**

```bash
pnpm server:test -- algorithm-handler-registry
```

- [ ] **Step 3: Implement the exact registry**

```ts
export function createAlgorithmHandlerRegistry(
  handlers: readonly AlgorithmNodeHandlerV1[],
): AlgorithmHandlerRegistryV1 {
  const byNode = new Map<AlgorithmNodeIdV1, AlgorithmNodeHandlerV1>()
  for (const handler of handlers) {
    const node = requireCatalogNode(handler.nodeId)
    if (node.disposition !== 'EXECUTABLE' || node.allowedResultKinds.length === 0) {
      throw new AlgorithmRegistrationError('ALGORITHM_HANDLER_REGISTRATION_FORBIDDEN', handler.nodeId)
    }
    if (byNode.has(handler.nodeId)) {
      throw new AlgorithmRegistrationError('ALGORITHM_HANDLER_DUPLICATE', handler.nodeId)
    }
    byNode.set(handler.nodeId, Object.freeze(handler))
  }
  return Object.freeze({ require: (nodeId) => requireRegistered(byNode, nodeId) })
}
```

Do not require handlers for disabled/passive/stepless rows. Missing handler failure occurs only when runtime attempts an authorized executable node.

- [ ] **Step 4: Export exact PLAN_42 coverage evidence**

```ts
export const ALGORITHM_HANDLER_REGISTRY_COVERAGE = Object.freeze([
  {
    algorithmIds: ['alg2_m_start', 'alg2_rb_paused_delivery'],
    implementationSymbol:
      'apps/server/src/features/frontier-run/v2/domain/algorithm-handler-registry.ts#createAlgorithmHandlerRegistry',
    testIds: [
      'registry rejects disabled stepless and passive handlers',
      'registry rejects duplicate handlers',
    ],
  },
] satisfies readonly ImplementationCoverageRegistrationV1[])
```

Use literal test IDs exactly once in the owned test file.

- [ ] **Step 5: Run tests, typecheck, lint, and commit**

```bash
pnpm server:test -- algorithm-handler-registry
pnpm server:check-types
pnpm server:lint
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2/domain/algorithm-handler-registry.ts apps/server/__tests__/features/frontier-run/v2/domain/algorithm-handler-registry.test.ts
git -C .private/crystal-server commit -m "feat(design-agent): add closed handler registry"
```

**Completion criterion:** only nonempty, executable authorization rows can own handlers; duplicates and late overwrite are impossible.

### Task 5: Implement Runtime Authorization, Wait, Wake, and Terminal Enforcement

**Files — integrator owns exclusively:**

- Create: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/algorithm-runtime.ts`
- Create: `.private/crystal-server/apps/server/__tests__/features/frontier-run/v2/domain/algorithm-runtime.test.ts`

**Interfaces:**

- Consumes: Task 3 contracts and proof authority, generated catalog, `AlgorithmHandlerRegistryV1` interface, exact shared run fences/commands/outcomes.
- Produces: `createAlgorithmRuntime` and `ALGORITHM_RUNTIME_COVERAGE`.

The file defines a private `RuntimeAuthorizationResolverV1` with exactly `requireNodeAuthorization`, `authorizeFollow`, `freezeDeclaredWait`, and `authorizeWake`; no resolver or policy helper is exported.

- [ ] **Step 1: Write RED transition/result-kind tests**

```ts
it('follows exactly one physical or declared adapter route', async () => {
  const runtime = runtimeWithHandler('alg2_a_greenfield_seed', async () => ({
    kind: 'FOLLOW',
    guard: 'draft-local proposals; no formal mutation',
    artifacts: [fixtureGreenfieldBundle()],
  }))
  await expect(runtime.step(inputAt('alg2_a_greenfield_seed'))).resolves.toMatchObject({
    kind: 'FOLLOW',
    nextNodeId: 'alg2_a_result_gaps',
    routeKind: 'PROFILE_ADAPTER',
  })
})

it.each([
  ['WAIT from ordinary B', 'alg2_b_n000', 'WAIT'],
  ['TERMINAL from C', 'alg2_c_va000', 'TERMINAL'],
  ['FOLLOW from wait node', 'alg2_m_resumable_b', 'FOLLOW'],
])('rejects %s', async (_label, nodeId, resultKind) => {
  await expect(runtimeForForbiddenResult(nodeId, resultKind).step(inputAt(nodeId))).rejects.toThrow(
    'ALGORITHM_RESULT_KIND_FORBIDDEN',
  )
})

it('enters RB paused delivery without invoking a handler or creating lifecycle WAIT', async () => {
  const runtime = runtimeAtRbClaimResult('LEASE_HELD')
  await expect(runtime.step(inputAt('alg2_rb_claim_result'))).resolves.toMatchObject({
    kind: 'FOLLOW',
    nextNodeId: 'alg2_rb_paused_delivery',
    nextExecution: 'NONE',
  })
  expect(runtime.registryRequireCalls).not.toContain('alg2_rb_paused_delivery')
})
```

- [ ] **Step 2: Write RED checkpoint and wake tests**

Test missing receipt, mismatched hash, stale run/intent/cancel/profile/catalog fences, ambiguous origin, B origin-command crossing, expired authority, and Task 7 join mismatch. `RECONNECT` must reproject the existing checkpoint without issuing one; `TAKE_OVER` must require the existing proof/receipt and may create only an activation receipt. Also prove that INTENT clarification uses the declared runtime ingress and that natural A `AWAITING_CONTEXT_INPUT` selects the M-owned `NEEDS_CONTEXT` adapter without Candidate Engine/provider dispatch.

```ts
it('keeps candidate selection and candidate pause wake commands disjoint', async () => {
  await expect(authorizeWake(selectionCheckpoint(), resumeCommand())).rejects.toThrow(
    'WAKE_COMMAND_FORBIDDEN',
  )
  await expect(authorizeWake(pauseCheckpoint(), selectCandidateCommand())).rejects.toThrow(
    'WAKE_COMMAND_FORBIDDEN',
  )
})
```

- [ ] **Step 3: Run focused tests and confirm RED**

```bash
pnpm server:test -- algorithm-runtime
```

- [ ] **Step 4: Implement the deep resolver and step loop**

```ts
async function step(input: AlgorithmNodeInputV1): Promise<AlgorithmTransitionV1> {
  const node = requireExecutableCurrentNode(input)
  const authorization = resolver.requireNodeAuthorization(node.id)
  if (authorization.authorizationKind === 'STEPLESS') {
    throw new AlgorithmRuntimeError('ALGORITHM_STEPLESS_NODE_CANNOT_EXECUTE', node.id)
  }
  const before = captureCurrentFences(input)
  const result = await registry.require(node.id).execute(input)
  assertFencesUnchanged(before, input.currentFences)
  assertResultKindAllowed(authorization, result.kind)
  if (result.kind === 'WAIT') return resolver.freezeDeclaredWait({ node, input, result })
  if (result.kind === 'TERMINAL') return freezeMTerminal(node, input, result)
  return resolver.authorizeFollow({ node, input, result })
}
```

`authorizeFollow` resolves exactly one physical edge, profile adapter, or declared runtime ingress. When an adapter row has `suppressesPhysicalRoute: true`, the physical target is ineligible and cannot create a second match. `freezeDeclaredWait` requires a verified persisted proof/receipt and returns no execution credit. `authorizeWake` selects exactly one origin-sensitive command/route row. `freezeMTerminal` checks node ID, module M, outcome/fence identity, and absence of any prior terminal event.

- [ ] **Step 5: Enforce non-lifecycle delivery behavior**

The runtime never invokes a handler at `alg2_rb_paused_delivery`; the preceding authorized `FOLLOW` transition records `nextExecution: 'NONE'` and authoritative projection identity. This is not a fourth `AlgorithmStepResultV1` variant. The sink cannot produce WAIT, ACK, write, or a direct successor. Later Task 6 input starts at the existing root seam and is outside `createAlgorithmRuntime.step`.

- [ ] **Step 6: Export exact PLAN_42 coverage evidence**

Include the four WAIT node IDs, `alg2_m_terminal`, `alg2_rb_paused_delivery`, the five replaced physical adapter-edge IDs, and `alg2_m_intent` for clarification-ingress coverage. Each registration names one exported runtime symbol and unique literal test IDs.

- [ ] **Step 7: Run tests, typecheck, lint, and commit**

```bash
pnpm server:test -- algorithm-runtime
pnpm server:check-types
pnpm server:lint
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2/domain/algorithm-runtime.ts apps/server/__tests__/features/frontier-run/v2/domain/algorithm-runtime.test.ts
git -C .private/crystal-server commit -m "feat(design-agent): enforce algorithm authorization"
```

**Completion criterion:** runtime cannot advance, wait, wake, or terminate outside one generated authorization row and verified authority proof.

### Task 6: Build the Mechanical C5 Coverage Gate

**Files — integrator owns exclusively:**

- Create: `scripts/design-agent/validate-implementation-coverage.mjs`
- Create: `scripts/design-agent/validate-implementation-coverage.test.mjs`
- Create: `docs/research/design-frontier/algorithm-v0.2-implementation-coverage.generated.json`
- Modify: `package.json`

**Interfaces:**

- Consumes: generated catalog plus authorization/addendum bindings, exact allowlisted TypeScript/test roots, exported `ImplementationCoverageRegistrationV1[]` constants.
- Produces: `validateImplementationCoverage(input): CoverageReportV1` and four CLI gates: inventory-only, through Plan 43, through Plan 44, and complete.

- [ ] **Step 1: Write RED inventory and duplicate-identity tests**

```js
test('uses composite row identity and retains node/passive pairs', () => {
  const report = validateInventoryOnly(fixtureCatalog())
  assert.equal(report.rowCount, 4784)
  assert.equal(report.kindCounts.NODE, 1313)
  assert.equal(report.kindCounts.EDGE, 3253)
  assert.equal(report.kindCounts.LOOP, 201)
  assert.equal(report.kindCounts.PASSIVE_CONTRACT, 17)
  for (const passiveId of fixtureCatalog().passiveContracts.map(({ id }) => id)) {
    assert.ok(report.rows.some((row) => row.inventoryKey === `NODE:${passiveId}`))
    assert.ok(report.rows.some((row) => row.inventoryKey === `PASSIVE_CONTRACT:${passiveId}`))
  }
})

test.each([
  'missing authorization row',
  'duplicate composite inventory key',
  'adapter without replaced physical edge',
  'clarification ingress without INTENT-node evidence',
  'disabled row with executable handler',
  'nonexistent exported symbol',
  'duplicate test-id literal',
  'loop without counter/limit/deadline/stop/exhaustion evidence',
])('rejects %s', (attack) => assert.throws(() => validateAttack(attack)))
```

- [ ] **Step 2: Run focused tests and confirm RED**

```bash
node --test scripts/design-agent/validate-implementation-coverage.test.mjs
```

- [ ] **Step 3: Generate exact 4,784-row physical inventory**

Use `inventoryKey = `${kind}:${algorithmId}``; never key only by algorithm ID. Re-run `assertCatalogProjection` before inventory generation. Keep row kinds physical:

```ts
type CoverageRowV1 = Readonly<{
  inventoryKey: `${'NODE' | 'EDGE' | 'LOOP' | 'PASSIVE_CONTRACT'}:${string}`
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

Authorization is not a fifth physical row kind. Require C4 resolver/test evidence on the four WAIT nodes, terminal node, and paused-delivery node. Require each adapter through its replaced physical EDGE registration and exact adapter-ID test. Require clarification ingress through `alg2_m_intent` registration/test. Add global exact count/hash assertions for 1,313 authorizations, five adapters, and one ingress.

- [ ] **Step 4: Implement non-executing AST registration discovery**

Scan only these allowlisted roots:

```js
const REGISTRATION_ROOTS = [
  '.private/crystal-server/apps/server/src/features/frontier-run/v2',
  '.private/crystal-server/apps/server/src/features/frontier-context',
  '.private/crystal-server/apps/server/src/features/frontier-candidate',
  '.private/crystal-server/apps/server/src/features/frontier-decision',
  '.private/crystal-server/apps/server/src/features/frontier-rollback',
  'packages/workspace',
  'apps/web',
  'apps/native',
]
```

Use `typescript-task6` compiler APIs to find exported constants whose initializer satisfies `readonly ImplementationCoverageRegistrationV1[]`. Do not import or execute registration modules. Resolve each `path#exportName` and prove one exported declaration exists.

Index literal test IDs across exact sibling test roots. Every declared ID must occur exactly once; the index records its file. Decision-edge registrations must include their edge ID in a scenario/property table. Loop evidence must contain counter, limit, deadline, stop, and exhausted-result assertions.

- [ ] **Step 5: Freeze delivery-slice assignment in generated output**

Generate and review the exact ID assignment from Plans 42–45 ownership. Validation consumes emitted assignments and never infers delivery slice from labels at runtime. PROFILE/addendum/C4 authorization evidence is `PLAN_42`; M/A/B server-core rows are `PLAN_43`; C/RB/canonical workspace rows are `PLAN_44`; client-observable synchronization and cutover rows are `PLAN_45`. Any unclassified or multiply classified row fails generation.

- [ ] **Step 6: Add four CLI modes and run the C5 checkpoint**

```json
{
  "design-agent:coverage:inventory": "node scripts/design-agent/validate-implementation-coverage.mjs --inventory-only",
  "design-agent:coverage:through-plan43": "node scripts/design-agent/validate-implementation-coverage.mjs --through PLAN_43",
  "design-agent:coverage:through-plan44": "node scripts/design-agent/validate-implementation-coverage.mjs --through PLAN_44",
  "design-agent:coverage": "node scripts/design-agent/validate-implementation-coverage.mjs --complete"
}
```

Run:

```bash
node --test scripts/design-agent/validate-implementation-coverage.test.mjs
pnpm design-agent:coverage:inventory
pnpm design-agent:coverage
```

Expected: tests and inventory PASS. Complete mode exits nonzero with only `MISSING_IMPLEMENTATION_REGISTRATION` rows assigned to Plans 43–45; it reports zero inventory, topology, profile, authorization, adapter, ingress, symbol, or test-ID errors.

- [ ] **Step 7: Commit Task 6 paths**

```bash
git add package.json scripts/design-agent/validate-implementation-coverage.mjs scripts/design-agent/validate-implementation-coverage.test.mjs docs/research/design-frontier/algorithm-v0.2-implementation-coverage.generated.json
git commit -m "test(design-agent): enforce authorization implementation coverage"
```

**Completion criterion:** inventory-only is green for all 4,784 physical rows and the new authorization semantics; complete mode is red for later plans only.

### Task 7: Integrate, Review, and Close Plan 42 C3–C5

**Files — integrator only:**

- Update: `.superpowers/sdd/42-design-agent-contracts-runtime-coverage-plan/progress.md`
- Create/update: `.superpowers/sdd/42-design-agent-contracts-runtime-coverage-plan/task-C4-report.md`
- Create/update: `.superpowers/sdd/42-design-agent-contracts-runtime-coverage-plan/task-C5-report.md`
- Do not stage: `.private/crystal-server` gitlink until the final cross-plan integration checkpoint.

**Interfaces:**

- Consumes: Tasks 1–6 commits and review findings.
- Produces: closed C3/C4/C5 ledgers, verified checkpoint evidence, and clean integrator-owned paths.

- [ ] **Step 1: Run focused Plan 42 tests**

```bash
node --test scripts/design-agent/verify-runtime-authorization-addendum.test.mjs
node --test scripts/design-agent/build-algorithm-catalog.test.mjs
node --test scripts/design-agent/validate-implementation-coverage.test.mjs
pnpm server:test -- execution-profile module-contracts algorithm-runtime algorithm-handler-registry
```

- [ ] **Step 2: Run freeze, generation, and coverage gates**

```bash
pnpm design-agent:freeze
pnpm design-agent:authorization:freeze
pnpm design-agent:catalog:check
pnpm design-agent:coverage:inventory
pnpm design-agent:coverage
```

Expected: every command except complete coverage passes. Complete coverage fails only for exact Plans 43–45 missing registrations.

- [ ] **Step 3: Run the real validator and full 514-test suite**

```bash
node docs/research/design-frontier/validate-algorithm-v0.2.mjs docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw docs/research/design-frontier/algorithm-v0.2-graph-manifest.json
node --test docs/research/design-frontier/validate-algorithm-v0.2*.test.mjs
```

Expected: validator `ok=true`, nodes `1313`, edges `3253`; test summary `tests=514`, `pass=514`, `fail=0`.

- [ ] **Step 4: Run package/server verification**

```bash
pnpm --filter=@repo/api-contracts test
pnpm --filter=@repo/api-contracts check-types
pnpm server:check-types
pnpm server:lint
pnpm exec prettier --check scripts/design-agent docs/superpowers/specs/2026-08-31-design-agent-v0.2-runtime-authorization-addendum-design.md docs/superpowers/plans/2026-08-31-design-agent-v0.2-runtime-authorization-addendum.md
git diff --check
git -C .private/crystal-server diff --check
```

- [ ] **Step 5: Run two independent code audits**

Dispatch one reviewer for spec conformance and one for code quality/security. Both reviewers read the approved spec, this plan, relevant commits, and both repository diffs. Critical/Important findings block C4/C5 completion and enter a TDD repair/re-review loop.

- [ ] **Step 6: Review both repository diffs and ledgers**

```bash
git status --short
git diff --stat 581032d6925d97578f235da7904d63c2b25e2920..HEAD
git -C .private/crystal-server status --short
git -C .private/crystal-server diff --stat 4857349855108f8d3b04fc0985ffac74f3fa8069..HEAD
```

Confirm no unrelated original-checkout files, package-lock drift, legacy routes, client canonical writer, or in-process production fallback entered either diff.

- [ ] **Step 7: Mark C3, C4, and C5 complete with exact evidence**

Record commit IDs, focused/full commands, counts, expected complete-coverage failure rows, both review verdicts, and remaining downstream risks in the Plan 42 ledger. Do not claim the whole Design Agent complete; the next executable checkpoint is Plan 43.

**Completion criterion:** C3–C5 satisfy the approved addendum and original Plan 42, all required gates are green except the intentionally staged complete-coverage rows for Plans 43–45, and no gitlink/merge/push occurs.

## Execution Handoff

The user's original instruction already selects **Subagent-Driven Development with safe parallelism**. The ownership table makes Tasks 1–6 integrator-only and sequential. Use subagents concurrently for read-only test-design review, spec-conformance review, and quality review after each task; do not delegate edits under `frontier-run/v2`, shared contracts, generated catalog/coverage, or addendum paths. Use Task 7's two independent audits before continuing to Plan 43.
