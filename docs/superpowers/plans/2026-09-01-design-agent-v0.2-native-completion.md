# Design Agent v0.2 Native Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the frozen Design Agent v0.2 implementation so a human can launch the macOS native application, enter a greenfield prompt, observe truthful streamed checkpoints, approve a candidate, receive one atomic canonical WorkspaceDoc commit, reconnect/recover, and request a causal rollback.

**Architecture:** Preserve M as the sole lifecycle and terminal owner, keep A/B/C/RB behind the existing deep-module ports, and add one explicitly approved completion addendum for identities and payloads absent from the original freeze. Native injects the same authenticated `frontierRun/v2` product runtime as other hosts; the server resolves tenant and authorization from document authority, persists provider work and artifacts, and performs permit plus WorkspaceDoc mutation in one PostgreSQL-backed command transaction.

**Tech Stack:** TypeScript 5, Zod, oRPC, Awilix, Yjs/WorkspaceDoc, PostgreSQL/`pg`, Redis, S3-compatible storage, OIDC/PKCE, React, Vite, Tauri, Vitest, fast-check, WebdriverIO.

**Spec:** `docs/research/design-frontier/40-greenfield-no-context-implementation-design.md`, Plans 41–45, and `.superpowers/sdd/43-design-agent-server-core-plan/frozen-contract-conflicts.md`.

## Global Constraints

- Profile remains exactly `GREENFIELD_NO_CONTEXT`; only project context/RAG, long-term Memory, and design↔code bridges remain disabled.
- The completion addendum is approved and frozen before product code consumes any corrected contract.
- `DesignRunCore` retains exactly the four §6.1 methods; delivery/recovery stays a separate non-lifecycle seam.
- M remains the sole `RunOutcome` constructor and terminal owner. A/B/C/RB return typed module results only.
- The model writes framed typed JSON and the constrained JSX-like DSL only; it never writes LocalScene or WorkspaceDoc.
- One server-owned WorkspaceDoc transaction remains the only canonical mutation boundary.
- Protected WorkspaceDoc roots remain client-readable, server-write-only, and rejected before persistence/publication for raw Yjs updates.
- `PresenceTick` retains the complete frozen `EventHeader`, uses `durable:false` and `TELEMETRY`, and requires `sequence === observedRunSequence`; `presenceOrdinal` is separate and never advances ACK/replay. Heartbeat is 750 ms and degraded detection is at most 900 ms.
- Checkpoints carry the complete fence bundle; the client ACKs only after successful projection and remount projects the last-good checkpoint.
- Production has no in-process durability, authorization, document-authority, provider-journal, or canonical-writer fallback.
- Legacy `frontierDraft`, `acceptCandidate`, `commitCandidate`, and client canonical writers stay absent.
- `TARGETED_REPAIR` starts only from a measurable validator directive emitted by C; it is never an initial generation mode.
- Every new behavior follows red-green-refactor and ends with focused tests plus the Design Agent coverage slice.
- Workers edit only their assigned paths. Integrator owns shared contracts, generated catalog/coverage, `frontier-run/v2`, root composition/router, and the final server gitlink.
- Do not merge or push without a separate user command.

---

## Current Continuation State

Use the existing worktree; do not recreate or reset it.

```text
superproject: /Users/filipwnek/.codex/worktrees/901c/crystal
server:       /Users/filipwnek/.codex/worktrees/901c/crystal/.private/crystal-server
super continuation anchor: fcc98a856 (current HEAD must descend from it)
server HEAD:  abfbdada051bf0e044b8cc4e04cf501a7d6232fc
old gitlink:  7621d5faba09f7d001c0048e2f43a9b3191d1d00
```

The server checkout deliberately has three uncommitted integrator-owned files:

```text
apps/server/__tests__/integration/design-agent/production-composition.test.ts
apps/server/src/main/compose.ts
apps/server/src/main/design-agent-production.ts
```

Preserve them. The composition test is intentionally red at
`designArtifactTenantAuthorityV2`; it must become green through real authority,
not by deleting the assertion or registering an in-memory/fake adapter.

Known verified evidence before this plan:

```text
freeze:              6 hashes, 1313 nodes, 3253 edges
frozen validator:    514 pass, 0 fail, 0 skip, 0 todo
server:              4494 pass, 1 product red, 21 skip
frontier-authoring:  723 pass
workspace:           980 pass, 1 existing skip
renderer:            2195 pass, 1 existing skip
e2e harness:         791 pass, 1 opt-in skip
coverage inventory:  4784 physical rows; 1650 uncovered
C coverage:          34 / 352
RB coverage:         2 / 707
```

Three server integration suites require a running Docker daemon. Native/web
builds currently fail on six React type-identity errors in files unchanged from
the required baseline. Root lint additionally exposes two pre-existing Clippy
`too_many_arguments` failures. These become completion work because a native
manual flow cannot ship while the native build is red.

## Approved Input Locations

Read these before editing:

```text
docs/research/design-frontier/36-algorithm-generation-streaming-flow.md
docs/research/design-frontier/40-greenfield-no-context-implementation-design.md
docs/research/design-frontier/design-agent-v0.2-greenfield-no-context-freeze.json
docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw
docs/research/design-frontier/algorithm-v0.2-graph-manifest.json
docs/research/design-frontier/algorithm-v0.2-human-readable-node-catalog.md
docs/superpowers/specs/2026-08-24-design-agent-algorithm-v0.2-design.md
docs/research/design-frontier/41-design-agent-v0.2-implementation-master-plan.md
docs/research/design-frontier/42-design-agent-contracts-runtime-coverage-plan.md
docs/research/design-frontier/43-design-agent-server-core-plan.md
docs/research/design-frontier/44-design-agent-decision-durability-rollback-plan.md
docs/research/design-frontier/45-design-agent-client-integration-cutover-plan.md
.superpowers/sdd/43-design-agent-server-core-plan/frozen-contract-conflicts.md
```

The original dirty checkout is reference-only. Do not copy any additional file
from `/Users/filipwnek/Projects/crystal`.

## Repository and Data Map

| Concern | Source of truth |
|---|---|
| Frozen algorithm | `docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw` plus `algorithm-v0.2-graph-manifest.json` |
| Frozen profile | `docs/research/design-frontier/algorithm-v0.2-greenfield-profile.generated.json` |
| Runtime catalog | `.private/crystal-server/apps/server/src/features/frontier-run/v2/generated/algorithm-v0.2.catalog.ts` |
| Coverage discovery/gate | `scripts/design-agent/validate-implementation-coverage.mjs` and its test |
| Shared v2 wire schemas | `packages/server/api-contracts/src/frontier-run/v2/**` |
| M lifecycle and terminal authority | `.private/crystal-server/apps/server/src/features/frontier-run/v2/**` |
| A/context | `.private/crystal-server/apps/server/src/features/frontier-context/**` |
| B/candidate/provider loop | `.private/crystal-server/apps/server/src/features/frontier-candidate/**` and `frontier-authoring/**` |
| C/decision/commit | `.private/crystal-server/apps/server/src/features/frontier-decision/**` |
| RB/rollback | `.private/crystal-server/apps/server/src/features/frontier-rollback/**` |
| Durable schema | `.private/crystal-server/apps/server/src/platform/persistence/migrations/**` |
| Authoritative documents | `.private/crystal-server/apps/server/src/features/documents/**` |
| Single Workspace transaction | `packages/workspace/src/operations/candidate/commitDesignAgentTransaction.ts` and `designAgentCommitLedger.ts` |
| Product runtime/projection/UI | `packages/client/product/src/features/design-agent/**` |
| Native composition | `apps/native/src/productComposition.ts`, `apps/native/src/main.tsx`, and the new native Design Agent runtime from Task 4 |
| Native/WebSocket Workspace sync | `packages/client/product/src/features/editor/core/workspace/workspaceRealtimeClient.ts` and server `features/realtime/**` |
| E2E scenario client | `e2e/harness/design-agent/fixtureControl.ts` and `e2e/specs/design-agent/**` |
| Known blockers/evidence | `.superpowers/sdd/43-design-agent-server-core-plan/frozen-contract-conflicts.md` |

Durable runtime data belongs in PostgreSQL tables created by migrations 001–009,
S3-compatible artifact/snapshot objects, and Redis coordination/revocation.
Local IndexedDB/Yjs state in native is a cache/projection and never the design
authority. Test-only state may use in-memory adapters; production composition
must resolve only the durable implementations.

## File Ownership for Parallel Completion

| Owner | Exclusive paths/responsibility |
|---|---|
| Integrator | shared API contracts, completion addendum/freeze, generated catalog/coverage, server `frontier-run/v2`, `main/compose.ts`, router, final gitlink |
| Authority worker | server documents membership/authority, auth, request evidence, authorization fences, migrations owned by those features |
| Candidate/durability worker | server provider journal, canonical-safety artifact, candidate artifact preparation, corresponding migrations/adapters |
| Decision/rollback worker | server `frontier-decision`, `frontier-rollback`, canonical commit adapter dependencies; requests shared changes from integrator |
| Workspace worker | `packages/workspace` atomic transaction, receipt and causal inverse behavior |
| Native/client worker | `apps/native`, product Design Agent runtime binding, checkpoint/collaboration projection, shared React build blockers |
| E2E worker | `e2e/**` live orchestration, native suite eligibility, authoritative scenario observations |

Migrations are sequential shared state. Integrator assigns migration numbers
before workers start and reviews them before commit.

---

### Task 1: Ratify and freeze the completion addendum

**Files:**
- Create: `docs/research/design-frontier/design-agent-v0.2-completion-addendum.md`
- Create: `docs/research/design-frontier/design-agent-v0.2-completion-addendum-freeze.json`
- Modify: `scripts/design-agent/verify-freeze.mjs`
- Test: `scripts/design-agent/verify-freeze.test.mjs`

**Interfaces:**
- Consumes: every `FC-*` entry in the conflict dossier.
- Produces: approved, content-addressed rules used by Tasks 2–11.

- [ ] **Step 1: Write the addendum as an explicit decision record**

The addendum must resolve every open conflict with these decisions:

```text
FC-43-01  PARTIAL_VALID requires at least one retained candidate.
FC-43-02  conflictWorkspaceId is an explicit producer field.
FC-44-03  BLOCKED carries blockerIds; FAILED_NO_COMMIT carries failureReceiptIds.
FC-44-04  ABSTAINED evidence is non-empty; rejection has a <=1000 character code separate from prose.
FC-43-05  is retired by the completed cutover; no additive legacy child remains or returns.
FC-43-06  Bind becomes a closed discriminated union matching exact Workspace token/component/state operations.
FC-45-07  every collaboration frame carries documentId, generation, and stable updateId.
FC-42-08  every physical row receives one reviewed PLAN_42..PLAN_45 delivery slice.
FC-45-09  branchId is included in checkpoint manifest and active-checkpoint snapshot.
FC-45-10  snapshot/event state publishes allowedCommands and immutable review-artifact refs.
FC-44-11  permit acquisition and WorkspaceDoc mutation move behind one transaction-bearing commit authority.
FC-44-12  rollback result carries reverted, preserved-human-edit, and unresolved-conflict IDs.
FC-44-13  canonical receipt carries canonicalDocumentVersion and authoritativeCommitEventId from the transaction.
FC-44-14  C uses the shared RecoveryOption vocabulary; no arbitrary strings reach M.
FC-43-07  provider reservation carries providerId and requestHash before dispatch.
FC-44-15  post-terminal rollback creates a new rollback run linked to the committed run.
FC-44-16  tenant is resolved server-side from authoritative document scope; the client never asserts tenant authority.
FC-45-17  evidence operations include documentId; the server resolves and verifies tenant/workspace membership.
FC-45-18  mutable operations recheck grant/session generations inside their PostgreSQL transaction.
FC-45-19  native/product start collects the complete RunRequest; policy defaults are server-published and hash-bound.
FC-45-20  checkpoint events publish placement/renderer expectations and authorized resource-byte refs.
FC-45-21  auth discovery publishes provider start metadata and refresh timing; refresh bootstrap is cookie/session-authoritative.
FC-42-22  ImplementationCoverageRegistrationV1 moves to a shared package.
FC-43-23  canonical-safety snapshot gets one closed serialized schema and canonical hash.
FC-43-24  appendFrame carries positive frameSequence and the exact normalized frame body.
```

- [ ] **Step 2: Obtain explicit user approval of the addendum**

Completion criterion: the user approves the exact addendum file. No product
contract is changed before this approval.

- [ ] **Step 3: Add a failing freeze test**

Test that removing or changing either addendum document/hash makes strict freeze
verification fail with `completion addendum hash mismatch`.

- [ ] **Step 4: Extend strict freeze verification and run it**

Run:

```bash
node --test scripts/design-agent/verify-freeze.test.mjs
pnpm design-agent:freeze
```

Expected: verifier tests pass; freeze reports the original six dossier hashes
plus the approved addendum hash without changing 1313/3253/514.

- [ ] **Step 5: Commit**

```bash
git add docs/research/design-frontier/design-agent-v0.2-completion-addendum.md \
  docs/research/design-frontier/design-agent-v0.2-completion-addendum-freeze.json \
  scripts/design-agent/verify-freeze.mjs scripts/design-agent/verify-freeze.test.mjs
git commit -m "docs(design-agent): freeze production completion addendum"
```

### Task 2: Correct shared contracts without giving clients authority

**Files:**
- Modify: `packages/server/api-contracts/src/frontier-run/v2/identity.ts`
- Modify: `packages/server/api-contracts/src/frontier-run/v2/request.ts`
- Modify: `packages/server/api-contracts/src/frontier-run/v2/evidence.ts`
- Modify: `packages/server/api-contracts/src/frontier-run/v2/events.ts`
- Modify: `packages/server/api-contracts/src/frontier-run/v2/snapshots.ts`
- Modify: `packages/server/api-contracts/src/frontier-run/v2/commands.ts`
- Modify: `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/module-contracts.ts`
- Create: `packages/server/api-contracts/src/frontier-run/v2/implementation-coverage.ts`
- Test: corresponding contract tests in both repositories.

**Interfaces:**
- Consumes: approved Task 1 addendum.
- Produces: exact schemas for all later production adapters.

- [ ] **Step 1: Write failing closed-schema tests for every new field**

Cover missing, extra, wrong-type, cross-identity, and boundary-length cases. Test
that clients still cannot supply `tenantId`, `principalId`, grants, permit
receipts, or canonical commit receipts.

- [ ] **Step 2: Introduce the server-resolved authority scope**

Use this internal shape, never a public start-request field:

```ts
export interface DocumentAuthorityScopeV1 {
  tenantId: string
  workspaceId: string
  documentId: string
  principalId: string
  role: 'owner' | 'editor' | 'commenter' | 'viewer'
  grantGeneration: number
  sessionGeneration: number
}
```

Public evidence/start schemas carry `documentId` and claimed `workspaceId`; the
server resolves the scope and rejects any mismatch.

- [ ] **Step 3: Correct module result schemas**

Add the explicit result evidence listed in Task 1 while retaining the invariant
that A/B/C/RB cannot construct `RunOutcome`. Parse every producer result before
M consumes it.

- [ ] **Step 4: Correct checkpoint, review, collaboration, and rollback schemas**

Add exact identities and hashes from Task 1. Keep presence headers unchanged
and keep `presenceOrdinal` outside durable sequence/ACK.

- [ ] **Step 5: Move the coverage registration type**

Export `ImplementationCoverageRegistrationV1` from `@repo/api-contracts` and
make the server module contract re-export that exact symbol. Update the AST
validator to resolve the shared declaration rather than a private server path.

- [ ] **Step 6: Run contract verification**

```bash
pnpm --filter @repo/api-contracts check-types
pnpm --filter @repo/api-contracts test
pnpm --filter=server exec vitest run __tests__/contracts __tests__/features/frontier-run/v2
```

Expected: all pass; exact four-method `DesignRunCore` test remains unchanged.

- [ ] **Step 7: Commit server first, then superproject contracts**

```bash
git -C .private/crystal-server add \
  apps/server/src/features/frontier-run/v2/domain/module-contracts.ts \
  apps/server/__tests__/contracts \
  apps/server/__tests__/features/frontier-run/v2
git -C .private/crystal-server commit -m "fix(design-agent): complete frozen runtime contracts"
git add packages/server/api-contracts scripts/design-agent
git commit -m "fix(design-agent): share completion contract authority"
```

### Task 3: Implement authoritative tenant, membership, evidence, and auth

**Files:**
- Create: `.private/crystal-server/apps/server/src/platform/persistence/migrations/010_design_agent_document_tenant_authority.sql`; never edit an applied migration in place.
- Create: `.private/crystal-server/apps/server/src/features/documents/domain/ports/document-authority-scope.port.ts`
- Create: `.private/crystal-server/apps/server/src/features/documents/adapters/outbound/postgres-document-authority-scope.adapter.ts`
- Modify: server request-evidence adapters/use cases.
- Modify: server browser auth routes and product auth client.
- Test: PostgreSQL authority, cross-tenant evidence, revocation, and refresh tests.

**Interfaces:**
- Consumes: `DocumentAuthorityScopeV1`.
- Produces: `documentAuthorityScope`, `designArtifactTenantAuthorityV2`, and transaction-verifiable grant/session fences.

- [ ] **Step 1: Write failing migration and authority tests**

The forward migration adds non-null `tenant_id` to authoritative documents for
new rows, requires an explicit migration mapping for existing rows, and creates
`design_agent_request_evidence_artifacts` keyed by tenant/workspace/document/
principal/request without a fake run foreign key. Tests must reject missing
tenant mappings rather than deriving tenant from workspace or principal.

- [ ] **Step 2: Implement one joined authority read**

Resolve document, workspace, tenant, live membership role/generation, and live
session generation in one adapter call. Return `null` for revoked membership,
workspace mismatch, tenant mismatch, or expired/rebound session.

- [ ] **Step 3: Bind evidence to document authority**

Prepare and complete upload first resolve the exact document scope, then store
artifacts under `(tenantId, workspaceId, principalId, requestId)`. Introduce a
request-scoped evidence table or nullable pre-run owner type instead of using a
fake `run_id` foreign key.

- [ ] **Step 4: Make mutation authorization transaction-verifiable**

Lifecycle command, checkpoint ACK, and document commit SQL transactions must
include `WHERE grant_generation = $expected AND revoked_at IS NULL` plus the
current session-generation check before mutation.

- [ ] **Step 5: Complete auth discovery and refresh**

Expose provider start metadata, `expiresAt`, and `refreshAfter` from server
configuration. Bootstrap a new CSRF proof only after validating the same-site
HttpOnly session/refresh cookie and exact Origin; do not hard-code a provider.

- [ ] **Step 6: Run tests with Docker**

```bash
docker info
pnpm --filter=server exec vitest run \
  __tests__/features/auth \
  __tests__/features/documents \
  __tests__/integration/documents \
  __tests__/integration/design-agent/postgres-migrations.integration.test.ts
```

Expected: all pass, including cross-user/workspace/tenant denial cases.

- [ ] **Step 7: Commit**

```bash
git -C .private/crystal-server add apps/server/src apps/server/__tests__
git -C .private/crystal-server commit -m "feat(design-agent): bind document tenant authority"
```

### Task 4: Complete the native start request and runtime composition

**Files:**
- Create: `apps/native/src/design-agent/createNativeDesignAgentRuntime.ts`
- Modify: `apps/native/src/productComposition.ts`
- Modify: `packages/client/product/src/features/design-agent/ui/types.ts`
- Modify: `packages/client/product/src/features/design-agent/DesignRunWorkspaceProvider.tsx`
- Modify: `packages/client/product/src/features/design-agent/runRequest.ts`
- Modify: product design panel/review UI tests.

**Interfaces:**
- Consumes: authenticated gateway, server-published policy defaults, current document head and selection.
- Produces: `DesignRunProductRuntimeV2` injected into native `ProductComposition`.

- [ ] **Step 1: Write the native composition red test**

Assert that `nativeProductComposition.services.designAgent` exists and binds a
document without local canonical mutation capability. Assert that removing any
gateway, auth, workspace-head, checkpoint, or policy dependency throws a typed
composition error.

- [ ] **Step 2: Expand the start form to authoritative inputs**

The UI must collect or derive from current native state:

```text
document/workspace identity and verified server head
NEW_ARTBOARD / EXISTING_ARTBOARD / NEW_DOCUMENT destination
GREENFIELD requested scope
selection and gestures
full verified evidence refs and reference-use declarations
protected entities and explicit constraints
autonomy, latency, diversity, explanation depth
server-published budget policy and native client capabilities
```

Values unavailable from current state remain visibly required; they are not
filled with local constants.

- [ ] **Step 3: Implement native runtime composition**

Create the authenticated API gateway, event stream, document registry,
workspace head, checkpoint projector, and canonical handoff once at the native
application lifetime. Inject the resulting runtime into
`nativeProductComposition.services.designAgent`.

- [ ] **Step 4: Prove the fail-closed boundary**

Tests must show native cannot start a run when signed out, document head is
unverified, an evidence ref belongs to another request/workspace, or the server
policy hash changed.

- [ ] **Step 5: Run focused native/product tests**

```bash
pnpm --filter @repo/product test -- __tests__/features/design-agent
pnpm --filter native test:macos
pnpm --filter native check-types:macos
```

- [ ] **Step 6: Commit**

```bash
git add apps/native packages/client/product
git commit -m "feat(native): compose authenticated design agent runtime"
```

### Task 5: Make provider execution durably replayable

**Files:**
- Modify: server provider-effect journal port and candidate engine call sites.
- Create: PostgreSQL provider-effect journal adapter.
- Test: reserve-before-egress, frame replay, crash, collision, and settlement tests.

**Interfaces:**
- Consumes: `providerId`, canonical `requestHash`, positive `frameSequence`, exact normalized frame body.
- Produces: durable reservation/frame/settlement receipts used by recovery.

- [ ] **Step 1: Write failing journal contract tests**

Reject missing provider/request identity, sequence zero, gaps, duplicate sequence
with changed body/hash, and same request hash under a changed provider payload.

- [ ] **Step 2: Extend the port and candidate call site**

Use exact inputs:

```ts
reserve({ effectId, runId, branchId, workUnitId, providerId, requestHash })
appendFrame({ effectId, frameId, frameSequence, frameHash, frameBody })
```

Hash canonical normalized JSON bytes and verify the hash again in the adapter.

- [ ] **Step 3: Implement PostgreSQL reservation and frame replay**

Reserve before provider egress. On recovery, read dense frame sequence, reject
gaps/collisions, reconstruct only complete typed frames, and resume without
repeating a settled effect.

- [ ] **Step 4: Run focused and crash tests**

```bash
pnpm --filter=server exec vitest run \
  __tests__/features/frontier-candidate \
  __tests__/integration/design-agent/provider-effect-journal.integration.test.ts
```

- [ ] **Step 5: Commit**

```bash
git -C .private/crystal-server add apps/server/src apps/server/__tests__
git -C .private/crystal-server commit -m "feat(design-agent): persist provider frame journal"
```

### Task 6: Define canonical safety and the single atomic commit authority

**Files:**
- Create: server canonical-safety artifact schema and adapter.
- Modify: artifact schema verifier.
- Create: transaction-bearing canonical commit authority.
- Modify: documents command/op-log adapter and Workspace transaction input.
- Test: canonical safety hash, permit/cancel race, CAS, receipt, audit, outbox, and unknown-outcome reconciliation.

**Interfaces:**
- Consumes: approved safety snapshot and prepared canonical commit schemas.
- Produces: one `CanonicalCommitReceiptV1` with document version/event identity.

- [ ] **Step 1: Write the closed safety snapshot schema**

It must include exact document sequence/hash, destination occupancy, protected
entity IDs, sorted read/write/touched sets, selection scope, grant generation,
policy fence, and stable dependency IDs. Canonicalize and SHA-256 the complete
object; reject unknown fields.

- [ ] **Step 2: Implement capture and refresh from authoritative documents**

Load the server document snapshot and authority scope. `refresh` compares the
two closed snapshots and returns exact changed dependency IDs, never an ad hoc
Yjs-byte comparison result.

- [ ] **Step 3: Define serializable prepared commit content**

The prepared artifact contains dependency-closed primitive workspace
operations, candidate/patch hash, safety snapshot ref, approval, reversibility,
audit, and enabled outbox payloads. It contains no live Workspace object.

- [ ] **Step 4: Put permit and WorkspaceDoc mutation in one transaction**

The authority opens one `PoolClient` transaction, locks run/cancel/circuit and
document heads, verifies grant/session/safety/approval, acquires the permit,
prepares the detached Yjs transaction, writes the authoritative update,
transaction projection, audit and outbox rows, and commits once. Roll back all
rows and bytes on any failure.

- [ ] **Step 5: Return the complete authoritative receipt**

Receipt includes transaction/idempotency/permit/commit IDs, patch and content
hashes, committed Workspace revision, canonical document version,
authoritative commit event ID, persistence receipt, audit and outbox receipt
IDs.

- [ ] **Step 6: Run atomicity and fault-injection tests**

```bash
pnpm --filter @repo/workspace test -- __tests__/operations/candidate
pnpm --filter=server exec vitest run \
  __tests__/features/documents \
  __tests__/features/frontier-decision \
  __tests__/integration/documents
```

Every injected failure before COMMIT must leave document, ledger, audit and
outbox unchanged. Crash-after-COMMIT must reconcile to the same receipt without
a second mutation.

- [ ] **Step 7: Commit workspace, then server**

```bash
git add packages/workspace
git commit -m "feat(workspace): finalize atomic design agent commit"
git -C .private/crystal-server add apps/server/src apps/server/__tests__
git -C .private/crystal-server commit -m "feat(design-agent): compose atomic canonical authority"
```

### Task 7: Finish C, M receipt projection, and rollback as a linked run

**Files:**
- Modify: server `frontier-decision/**`.
- Modify: server `frontier-rollback/**`.
- Modify: integrator-owned `frontier-run/v2` result/projector/effect routing.
- Modify: dirty production composition files.
- Test: complete production lifecycle resolution and all C/RB branches.

**Interfaces:**
- Consumes: authoritative commit authority and corrected module results.
- Produces: C/RB engines resolvable from production composition; M emits exactly one terminal outcome per run.

- [ ] **Step 1: Make production composition enumerate and resolve every dependency**

Register concrete `validatorSet`, `canonicalHead`, canonical `workspaceCommit`,
authorization, decision candidate state/control/truth, preview materializer,
rollback decision state/reader/principal, and observability dependencies. The
composition test must resolve `decisionCommitEngine`, `rollbackEngine`, and the
complete lifecycle separately so an earlier failure cannot hide a later one.

- [ ] **Step 2: Complete every result mapping without type collapse**

Use the corrected explicit blocker/failure/conflict/abstention/rejection and
recovery fields. M validates `allowedResultKinds` before persistence and is the
only code allowed to construct a final outcome.

- [ ] **Step 3: Project authoritative receipt before terminalization**

The receipt projector appends only `AUTHORITATIVE_COMMIT_OBSERVED`; M consumes
that durable observation and emits one committed outcome.

- [ ] **Step 4: Implement rollback as a distinct run**

An authenticated exact-fenced post-terminal command creates a rollback run
linked to the original transaction. RB computes three-way causal inverse,
preserves later human edits, validates/approves its candidate, and uses the same
canonical commit authority. Original and rollback runs each retain one immutable
M-owned outcome.

- [ ] **Step 5: Turn the dirty composition test fully green**

```bash
pnpm --filter=server exec vitest run \
  __tests__/integration/design-agent/production-composition.test.ts \
  __tests__/features/frontier-decision \
  __tests__/features/frontier-rollback
```

Expected: production composition resolves with no memory/legacy adapter and all
C/RB tests pass.

- [ ] **Step 6: Commit the existing dirty files only after green**

```bash
git -C .private/crystal-server add \
  apps/server/src/main/compose.ts \
  apps/server/src/main/design-agent-production.ts \
  apps/server/__tests__/integration/design-agent/production-composition.test.ts \
  apps/server/src/features/frontier-decision \
  apps/server/src/features/frontier-rollback
git -C .private/crystal-server commit -m "feat(design-agent): resolve canonical production lifecycle"
```

### Task 8: Complete collaboration, checkpoint, review, and native projection

**Files:**
- Modify: server realtime frame contracts/use cases.
- Modify: server checkpoint/read-resource routes.
- Modify: product workspace realtime client, checkpoint projection and review UI.
- Modify: native runtime observation binding.
- Test: exact update identity, projection-before-ACK, remount, gap recovery, and canonical handoff.

**Interfaces:**
- Consumes: corrected checkpoint/review/collaboration schemas.
- Produces: independently verified native LocalScene projection and canonical WorkspaceDoc observation.

- [ ] **Step 1: Add stable collaboration identity**

Client update, `remoteUpdate`, and `updateAccepted` carry exact document ID,
generation, stable update ID, sequence and hash. Server preserves client update
identity and rejects cross-document/generation or changed-payload duplicates.

- [ ] **Step 2: Publish complete checkpoint expectations**

Manifest/event/snapshot contain branch ID, placement hash, renderer capability,
resource refs and the full common fence bundle. Add an authenticated resource
read/grant operation bound to run/checkpoint/resource hash.

- [ ] **Step 3: Project and ACK correctly in native**

Native fetches and hashes resource bytes, verifies artifact/placement/fences,
projects atomically to LocalScene, then ACKs the durable checkpoint sequence.
Failure keeps the prior scene and leaves ACK unchanged. Remount reprojects the
last-good checkpoint.

- [ ] **Step 4: Render authoritative review and command state**

UI renders only server `allowedCommands`; fetches immutable review artifacts
for directions, semantic diff, dependency closure, validators, scope,
provenance, budget and cost; missing facts remain `UNKNOWN` and block approval.

- [ ] **Step 5: Verify canonical handoff independently**

After commit, native waits until collaboration independently observes the exact
transaction, commit, receipt hash and Workspace revision. It does not accept a
control-plane copy of those values as browser/native observation.

- [ ] **Step 6: Run tests**

```bash
pnpm --filter=server exec vitest run __tests__/features/realtime __tests__/features/frontier-run/v2
pnpm --filter @repo/product test -- __tests__/features/design-agent __tests__/editor/core/workspace
pnpm --filter native test:macos
```

- [ ] **Step 7: Commit**

```bash
git -C .private/crystal-server add \
  apps/server/src/features/realtime \
  apps/server/src/features/frontier-run/v2 \
  apps/server/__tests__/features/realtime \
  apps/server/__tests__/features/frontier-run/v2
git -C .private/crystal-server commit -m "feat(design-agent): publish authoritative checkpoint state"
git add packages/client/product apps/native
git commit -m "feat(native): project authoritative design checkpoints"
```

### Task 9: Restore a green native build without casts or dependency drift

**Files:**
- Diagnose/modify only the six failing shared React sites or the exact package dependency declarations proven to cause duplicate React types.
- Modify the two render-core functions reported by Clippy using parameter objects, without `allow` annotations.
- Test: native/web typecheck/build and root lint.

**Interfaces:**
- Consumes: current package graph.
- Produces: buildable native application and clean root lint.

- [ ] **Step 1: Prove the React type root cause**

Run `pnpm why @types/react -r` and record which packages resolve incompatible
React declarations. Write focused type tests before changing dependencies or
component props. Do not solve with `as`, `skipLibCheck`, or disabling errors.

- [ ] **Step 2: Fix SVG and ReactNode ownership**

Use the repository's single React `SVGProps`/`ReactNode` source and omit legacy
string refs when spreading icon props. Keep runtime DOM output unchanged.

- [ ] **Step 3: Replace Clippy argument lists with typed option structs**

Introduce focused option structs for text override jobs and image-fill drawing;
update call sites and tests. Do not add `#[allow(clippy::too_many_arguments)]`.

- [ ] **Step 4: Run full static gates**

```bash
pnpm --filter native check-types:macos
pnpm native:build:macos
pnpm web:check-types
pnpm build
pnpm lint
```

Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add apps/native apps/web packages/client packages/render-core package.json pnpm-lock.yaml
git commit -m "fix(native): restore shared product build"
```

Only include package/lock changes mechanically produced by the proven dependency
fix; do not import those files from the original dirty checkout.

### Task 10: Build a real native Design Agent E2E authority plane

**Files:**
- Create: `e2e/harness/design-agent/control-plane/**`.
- Modify: `e2e/harness/design-agent/fixtureControl.ts`.
- Modify: `e2e/specs/design-agent/**`.
- Modify: `e2e/config/suites.ts` and native execution profiles.
- Create: scripted provider fixture and durable-stack orchestration.

**Interfaces:**
- Consumes: packaged native app, production server, PostgreSQL, Redis, MinIO, scripted provider.
- Produces: executable versions of all 39 scenarios on a native profile.

- [ ] **Step 1: Add native suite eligibility with a real observation backend**

Design Agent specs become eligible for `macos-metal` only after their test kit
uses native accessibility/runtime commands for UI state and direct server APIs
for durable evidence. Do not pretend a control-plane response is native state.

- [ ] **Step 2: Implement isolated stack orchestration**

Start PostgreSQL, Redis, MinIO, migrations, production server and scripted
provider per isolated suite. Generate unique tenant/workspace/document/user/run
namespaces and dispose them after the suite. The scenario API is E2E-only and
must not be mounted in the production router.

- [ ] **Step 3: Replace marker-only assertions**

For each scenario, issue the real authorized/unauthorized request, query durable
events/receipts/outbox state, and read native projection independently. Remove
an `auditMarker` only when a typed observation proves the same behavior.

- [ ] **Step 4: Prove timing and recovery with controlled clocks/processes**

Exercise exact 750 ms presence, degraded detection by 900 ms, disconnect,
restart, replay from ACK, duplicate/gap handling, pause/resume, cancel races,
provider crash, post-commit crash, outbox replay and rollback with later human
edit.

- [ ] **Step 5: Run all 39 scenarios**

```bash
pnpm e2e:check
pnpm e2e:build:macos
pnpm e2e:macos -- --suite design-agent
```

Expected: all 39 scenarios execute exactly once on the real stack, with no
marker-only oracle, skip, retry concealment or environment bypass.

- [ ] **Step 6: Commit**

```bash
git add e2e
git commit -m "test(design-agent): execute native production flow"
```

### Task 11: Close physical implementation coverage truthfully

**Files:**
- Create: reviewed delivery-slice assignment source and generated coverage manifest.
- Modify: coverage registrations beside real implementations.
- Modify: tests with real execution assertions.

**Interfaces:**
- Consumes: all production implementations and approved slice mapping.
- Produces: zero-gap `pnpm design-agent:coverage`.

- [ ] **Step 1: Generate and review all 4784 slice assignments**

Every node, edge, loop and passive contract gets one exact plan slice. Review
client-observable PLAN_45 rows independently rather than deriving them only
from module prefixes.

- [ ] **Step 2: Add coverage only after executable evidence**

Each `EXECUTABLE` registration points to a real value symbol and a test ID that
executes the mapped behavior. Each `CONTRACT_ASSERTED` row points to an active
closed-schema/invariant assertion. Preserve all exact profile-disabled rows.

- [ ] **Step 3: Run coverage after each module batch**

```bash
pnpm design-agent:coverage:inventory
pnpm design-agent:coverage:through-plan43
pnpm design-agent:coverage:through-plan44
pnpm design-agent:coverage
```

Expected final: 4784 joined rows, zero missing, duplicate, stale, ambiguous or
illegal-disabled rows.

- [ ] **Step 4: Commit generated and source evidence together**

```bash
git add scripts/design-agent docs/research/design-frontier packages
git commit -m "test(design-agent): close executable algorithm coverage"
```

Commit every private-server registration and its executing test in the module
batch that introduced them, using explicit paths. Keep the superproject gitlink
unstaged until Task 12.

### Task 12: Final verification, independent audits, and gitlink

**Files:**
- Review all changed files in both repositories.
- Modify only defects found by verification/review.
- Update final server gitlink only after every gate is green.

**Interfaces:**
- Consumes: Tasks 1–11.
- Produces: a manually runnable native prompt-to-design flow and complete verification evidence.

- [ ] **Step 1: Run freeze, catalog, validator, coverage, and strict scans**

```bash
pnpm design-agent:freeze
pnpm design-agent:catalog:check
node --test docs/research/design-frontier/validate-algorithm-v0.2*.test.mjs
pnpm design-agent:coverage
```

Expected: 1313/3253, exactly 514 validator passes, zero coverage gaps, zero
legacy routes/client writers, one canonical writer and one terminal owner.

- [ ] **Step 2: Run the complete repository matrix**

```bash
pnpm server:test
pnpm server:check-types
pnpm server:lint
pnpm workspace:test
pnpm workspace:check-types
pnpm web:test
pnpm web:check-types
pnpm renderer:test
pnpm renderer:check-types
pnpm --filter native test:macos
pnpm --filter native check-types:macos
pnpm build
pnpm lint
pnpm e2e:check
pnpm e2e:build:macos
pnpm e2e:macos -- --suite design-agent
```

Expected: all pass. Docker-backed suites must execute, not skip.

- [ ] **Step 3: Perform a human native walkthrough**

Verify this exact sequence:

```text
sign in
open/create authoritative workspace document
open Design Agent panel
enter greenfield prompt and constraints
attach evidence
start run
observe parallel activity and 750 ms presence
observe at least one dependency-closed checkpoint
disconnect/reconnect and recover last-good projection
review validator/rebase/cost/provenance state
approve exact candidate hash
observe one canonical receipt and collaboration revision
reload native app and observe the same canonical WorkspaceDoc
make a later human edit
request rollback as a linked run
observe inverse commit preserving the later human edit
```

- [ ] **Step 4: Dispatch two independent audits**

One reviewer checks the approved addendum/spec and all physical coverage. A
second reviewer checks production security, durability, native composition,
canonical ownership, recovery and absence of legacy/fallback paths. Resolve all
P0/P1 findings and rerun affected gates.

- [ ] **Step 5: Review both diffs and update the gitlink**

```bash
git -C .private/crystal-server diff --check 4857349855108f8d3b04fc0985ffac74f3fa8069...HEAD
git diff --check 581032d6925d97578f235da7904d63c2b25e2920...HEAD
git add .private/crystal-server
git commit -m "feat(design-agent): complete native prompt-to-design flow"
```

Do not update the gitlink while the server has uncommitted changes or any gate
is red. Do not merge or push without a separate user command.

## Completion Criterion

Completion requires all of the following simultaneously:

- Native app builds and launches with a real `DesignRunProductRuntimeV2`.
- A human completes the full walkthrough in Task 12.
- The real native E2E stack executes all 39 scenarios.
- The production lifecycle resolves through M/A/B/C/RB with durable adapters.
- Provider frames, artifacts, checkpoints, audit, receipts and outbox survive restart.
- Exactly one server atomic transaction mutates canonical WorkspaceDoc.
- Browser/native observation independently confirms the exact receipt and revision.
- Rollback is a linked run and preserves later human edits.
- Freeze remains 1313/3253/514 and coverage has zero gaps.
- Full test/build/typecheck/lint matrix is green.
- Both independent audits are clean.
