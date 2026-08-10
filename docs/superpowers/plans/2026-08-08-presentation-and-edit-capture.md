# Presentation and Edit Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish up to three candidates in a deterministic diversity-only order, let the human
accept any exact presented candidate without asserting quality, and record bounded content-free
summaries of subsequent native edits.

**Architecture:** A new product `portfolio-presentation` artifact sits beside, not on top of, the
frozen research recommendation path. Durable candidate evidence is independently re-qualified,
resolved into the full nine-component diversity fingerprint, and ordered by one permutation-invariant
farthest-first policy. Product acceptance binds the exact presentation while workspace-local
transaction capture emits a separately stored, consented edit protocol that contains no pick label or
raw content.

**Tech Stack:** TypeScript, Zod, Vitest, fast-check, Yjs, Awilix, `@repo/shared` canonical hashing,
`@repo/workspace`, existing frontier artifact/event stores and qualification/copy-risk authorities.

## Global Constraints

- The product path MUST NOT read or branch on `qualityVector`, judge output, leader quality, quality
  margin, absolute readiness floor, research comparison, or historical recommendation order.
- No product output or API field may call a candidate recommended, best, winner, strongest, preferred,
  or ranked. `qualityClaim: false` is the sole quality-named field and is a literal false proof.
- Product qualification means re-derived Tier A/Tier B plus copy-risk admission only. It makes no
  aesthetic or readiness claim.
- Product acceptance is attended mutation authority, not a feedback label. Operational acceptance
  events remain, but no learning-signal reader may project them as positive examples.
- The edit learning signal contains categories/counts and privacy-projection hashes only. It never
  carries prompts, theses, raw text, raw paint/material/resource/variable values, snapshots, images,
  node payloads, selection history, cursor/viewport/presence, presentation ordinal, or a pick field.
- Direction thesis is exactly one trimmed line of 1–280 Unicode code units. Do not truncate,
  summarize, or generate replacement display copy in this slice.
- Presentation accepts 1–4 candidate inputs and emits 1–3 entries. `maxVisible` is an exact host
  value `1 | 2 | 3`; do not add an adaptive-count heuristic.
- Diversity ordering is exactly seed-by-greatest-total-distance, then farthest-first maximin, then
  greatest-total-distance, then ascending candidate-ref digest. Do not add a similarity threshold.
- Every pair is computed once with the existing nine-component `diversityDistance` authority. A
  vector mismatch, non-finite result, duplicate candidate, duplicate direction, or missing evidence
  fails the whole build rather than falling back to input or quality order.
- The product publisher resolves and hash-verifies durable candidate, embedding, qualification, and
  copy-risk evidence itself. A caller-supplied pass boolean/report is never authority.
- Historical `portfolio-recommended`, `portfolio-comparison`, `qualifyForDisplay`, judge, research
  floor, and internal-study contracts stay frozen unless a closed shared union needs the new product
  member. They cannot authorize product acceptance.
- No new public HTTP route or React candidate rail is mounted. Factories and DI registrations are
  explicit; import-time singleton or hidden registration is forbidden.
- Edit capture observes only local tracked writes attributable to the committed roots. Remote,
  ephemeral preview, drag-tick, bootstrap/system, and outside-subtree writes are excluded.
- Exact capture bounds: 10,000 attributed nodes, 1,024 included transactions, 64 batches, 16
  transactions per full batch, 30 minutes, and 64 KiB canonical bytes per batch.
- Delivery failure must never block or roll back a workspace mutation. Failed batches remain in a
  bounded retry buffer; dropped/unsent counts and stop reason are explicit.
- The server records edit batches outside the frontier run reducer. Post-commit edits never reopen or
  mutate a terminal generation run.
- The outer workspace producer and private server parser share a frozen descriptor/hash but no new
  production import across the private `.private/glaze` gitlink. This avoids staging the inherited
  symlink/typechange while still making protocol drift executable in the controller worktree.
- All inputs crossing a trust or async boundary are captured with exact keys, bounded before
  allocation, cloned/detached, and deeply frozen. Capture required intrinsics/receivers at module or
  factory construction; do not reread hostile ambient methods after `await`.
- Sanitize thrown errors. Never expose prompt/content/value/PNG bytes, stacks, proxy messages, or
  artifact bodies in public errors or logs.
- One monotonic clock per operation/session. Invalid clocks, backwards time, deadline expiry, abort,
  and limit exhaustion are explicit typed outcomes.
- The offline path is the contract. Tests use injected doubles for network/storage edges only; use
  real compiler, candidate materialization, qualification, copy-risk, workspace commit, and edit
  capture authorities wherever available.
- Keep the inherited untracked
  `apps/server/.private/glaze-server/apps/server/src/features/frontier-qualification/frontier-qualification.module.ts`
  untouched. It is not the tracked module at
  `apps/server/src/features/frontier-qualification/frontier-qualification.module.ts`.
- Never stage outer `.private/glaze-ai`, outer `.private/glaze-server`, private
  `apps/server/.private/`, or the working-tree `.private/glaze` symlink/typechange.
- Subagents perform no Git writes. The controller stages exact reviewed paths and commits only after
  spec and quality review plus controller verification.
- Assertion contracts and named mutations belong in this plan. Implementers write the executable
  assertions under RED and report the exact failing test before production code.

---

## Scope Check

This plan is one coherent product boundary: presentation produces the exact authority acceptance
consumes, and acceptance produces the receipt edit capture attributes. It deliberately stops before
the visual React rail and network transport. Those surfaces would consume the contracts here but can
be built independently after the prompt-to-native vertical is mounted.

The work spans two repositories without a production dependency cycle:

- private server: candidate evidence, ordering, publication, acceptance, and edit recording;
- outer workspace: local post-insert edit attribution and privacy projection.

The server owns an independently parsed wire schema with the same frozen descriptor hash. The final
controller compatibility check imports both descriptors from the assembled worktree and proves exact
equality without changing the private `.private/glaze` pointer.

## File Structure

### Private server repository

- `apps/server/src/contracts/frontier-authoring/direction.ts` — shared one-line thesis bound.
- `apps/server/src/contracts/frontier-portfolio/diversityEmbedding.ts` — strict ref-backed embedding
  payload and full candidate fingerprint binding.
- `apps/server/src/contracts/frontier-portfolio/presentation.ts` — product presentation body/hash and
  strict parser.
- `apps/server/src/contracts/frontier-portfolio/index.ts` — contract exports.
- `apps/server/src/contracts/frontier-run/artifact-ref.ts` — closed `portfolio-presentation` kind.
- `apps/server/src/contracts/frontier-run/candidate-commit-artifacts.ts` — full candidate diversity
  binding and presentation commit view.
- `apps/server/src/contracts/frontier-run/candidate-commit.ts` — presentation-bound acceptance intent
  and decision.
- `apps/server/src/contracts/frontier-run/projection.ts` — current product presentation ref.
- `apps/server/src/features/frontier-portfolio/domain/productPresentation.errors.ts` — stable refusal
  and invalid-build vocabulary.
- `apps/server/src/features/frontier-portfolio/domain/resolvePresentationDiversity.ts` — exact
  candidate/embedding resolution into `DiversityFingerprintV1`.
- `apps/server/src/features/frontier-portfolio/domain/orderPortfolioForPresentation.ts` — pure
  permutation-invariant maximin order.
- `apps/server/src/features/frontier-portfolio/domain/buildPortfolioPresentation.ts` — canonical body
  and omission evidence.
- `apps/server/src/features/frontier-portfolio/index.ts` — explicit product exports.
- `apps/server/src/features/frontier-qualification/application/qualify-candidate-for-product.ts` —
  Tier A/Tier B re-derivation with no floor.
- `apps/server/src/features/frontier-qualification/adapters/outbound/candidate-qualification-authority.adapter.ts`
  — product eligibility method.
- `apps/server/src/features/frontier-run/domain/ports/candidate-qualification-authority.port.ts` —
  product authority contract.
- `apps/server/src/features/frontier-run/domain/ports/copy-risk-authority.port.ts` and existing adapter
  — product-eligibility name shared by presentation and commit.
- `apps/server/src/features/frontier-run/application/present-frontier-portfolio.usecase.ts` — durable
  candidate resolution, authority calls, artifact put, and event CAS.
- `apps/server/src/features/frontier-run/application/resolve-accepted-candidate-graph.ts` — current
  presentation membership and product-gate resolution.
- `apps/server/src/features/frontier-run/application/accept-frontier-candidate.usecase.ts` —
  presentation-bound intent/decision.
- `apps/server/src/features/frontier-run/domain/events.ts`, `reduce.ts` — new product presentation
  event/projection and acceptance binding.
- `apps/server/src/features/frontier-run/frontier-run.module.ts` — explicit internal publisher
  registration.
- `apps/server/src/contracts/frontier-edit-capture/postInsertEditBatch.ts` — independent strict wire
  parser with the frozen descriptor hash.
- `apps/server/src/features/frontier-edit-capture/**` — authenticated idempotent record use case,
  store port, memory adapter, module, and index.
- `apps/server/src/main/compose.ts` — register recording authority only; no route.

### Outer workspace repository

- `packages/workspace/src/operations/candidate/postInsertEditContract.ts` — content-free batch wire
  contract, frozen descriptor/hash, parser, and hasher.
- `packages/workspace/src/operations/candidate/postInsertEditPrivacyProjection.ts` — local-only
  privacy projection, per-node/category diff, and bounded hashes.
- `packages/workspace/src/operations/candidate/postInsertEditCapture.ts` — consented transaction
  observer, deterministic batching, retry buffer, and lifecycle.
- `packages/workspace/src/operations/candidate/index.ts` — public capture exports.
- `packages/workspace/src/undo/Undo.ts` — synchronous history-action discriminator used while Yjs
  emits undo/redo transactions.
- `packages/workspace/README.md` and its oneagent-synchronized architecture rule — document the
  authority and privacy boundary if public exports change.

---

### Task 1: Close the Presentation and Diversity Contracts

**Repository:** `.private/glaze-server`

**Files:**

- Modify: `apps/server/src/contracts/frontier-authoring/direction.ts`
- Create: `apps/server/src/contracts/frontier-portfolio/diversityEmbedding.ts`
- Create: `apps/server/src/contracts/frontier-portfolio/presentation.ts`
- Modify: `apps/server/src/contracts/frontier-portfolio/index.ts`
- Modify: `apps/server/src/contracts/frontier-run/artifact-ref.ts`
- Modify: `apps/server/src/contracts/frontier-run/candidate-commit-artifacts.ts`
- Modify: `apps/server/src/contracts/frontier-qualification/prepublication.ts`
- Test: `apps/server/__tests__/features/frontier-authoring/direction.test.ts`
- Test: `apps/server/__tests__/contracts/frontier-planning/directionSet.test.ts`
- Create: `apps/server/__tests__/contracts/frontier-portfolio/diversityEmbedding.test.ts`
- Create: `apps/server/__tests__/contracts/frontier-portfolio/presentation.test.ts`
- Modify: `apps/server/__tests__/contracts/frontier-run/artifact-ref.test.ts`
- Modify: `apps/server/__tests__/contracts/frontier-qualification/prepublication.test.ts`
- Modify: `apps/server/__tests__/features/frontier-layout/adapters/outbound/prepublication-qualification-evidence.adapter.test.ts`
- Modify: `apps/server/__tests__/features/frontier-layout/layout-candidate-gate-pipeline.integration.test.ts`
- Modify: `apps/server/__tests__/features/frontier-qualification/_evidenceGraph.ts`
- Modify: `apps/server/__tests__/features/frontier-run/_exitJourney.ts`
- Modify: `apps/server/__tests__/features/frontier-run/application/resolve-accepted-candidate-graph.test.ts`

**Interfaces:**

- Consumes: existing `DiversityFingerprintV1`, `DiversityFingerprintSchema`,
  `OwnerScopedArtifactRefV1`, `FrontierCandidateCommitViewSchema`, `hashCanonicalJsonValue`.
- Produces:

```ts
export const MAX_PRESENTATION_THESIS_CODE_UNITS = 280;

export interface CandidateDiversityFingerprintBindingV1 {
  readonly schemaVersion: 1;
  readonly candidateId: string;
  readonly hierarchyHash: string;
  readonly sectionOrderHash: string;
  readonly interactionModelHash: string;
  readonly contentHierarchyHash: string;
  readonly componentAndMaterialUsageHash: string;
  readonly flowTopologyHash: string;
  readonly directionId: string;
  readonly layoutDensityStats: readonly number[];
  readonly visualEmbeddingRef:
    OwnerScopedArtifactRefV1<'diversity-embedding'>;
}

export interface DiversityEmbeddingV1 {
  readonly schemaVersion: 1;
  readonly candidateId: string;
  readonly canonicalRenderHash: string;
  readonly algorithmVersion: string;
  readonly vector: readonly number[];
}

export interface PortfolioPresentationEntryV1 {
  readonly candidateRef: OwnerScopedArtifactRefV1<'frontier-candidate'>;
  readonly candidateId: string;
  readonly directionId: string;
  readonly thesis: string;
  readonly canonicalRenderRef:
    OwnerScopedArtifactRefV1<'canonical-render'>;
  readonly diversityFingerprintHash: string;
  readonly productEligibilityHash: string;
  readonly copyRiskDecisionHash: string;
  readonly nearestEarlierDistance: number | null;
}

export interface PortfolioPresentationV1 {
  readonly schemaVersion: 1;
  readonly state: 'presented';
  readonly runId: string;
  readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>;
  readonly finalGenerationPathManifestHash: string;
  readonly directionSetHash: string;
  readonly ordering: {
    readonly kind: 'diversity-farthest-first-v1';
    readonly policyHash: string;
    readonly qualityClaim: false;
    readonly maxVisible: 1 | 2 | 3;
  };
  readonly entries: readonly PortfolioPresentationEntryV1[];
  readonly omitted: readonly PortfolioPresentationOmissionV1[];
  readonly presentationHash: string;
}
```

`PortfolioPresentationOmissionV1` is a strict discriminated union for `ineligible` with closed
product refusal codes and `visible-limit` with no score. It carries candidate identity/ref only, not
thesis, ordinal, quality, or raw evidence.

- [ ] **Step 1: Write the failing contract tests**

| Assertion contract | Mutation that must break it |
|---|---|
| direction thesis accepts 1 and 280 code units, rejects blank/newline/281, and is shared by direction set and presentation | restore prose bound, trim silently, or count UTF-8 bytes instead of code units |
| candidate commit binding contains all seven structural components, layout-density stats, direction id, candidate id, and one embedding ref | restore legacy `layoutFeatures`/missing hashes or permit an inline embedding |
| embedding binds exact candidate, canonical-render hash, algorithm version, finite non-empty vector, and has the existing 1,024-vector ceiling | omit render/candidate binding, accept NaN/Infinity/empty/1,025 |
| `portfolio-presentation` is one closed artifact kind in both ref schema and presentation slots | accept an arbitrary kind or reuse `portfolio-decision` |
| presentation has 1–3 unique entries/directions, exact context/run scope, literal ordering kind and `qualityClaim: false`, finite distances, body hash, and strict extra-key refusal | allow duplicate ref/direction, true/missing quality claim, NaN distance, stale hash, or extra `rank`/`score`/`recommended` |
| all parsers clone/detach/freeze and apply byte/depth/array/object-width limits before allocation | retain caller arrays, traverse a hostile oversized descriptor, or accept a proxy-derived prototype |
| historical recommendation schema remains byte-compatible and cannot parse as presentation | replace/alias the research schema |

- [ ] **Step 2: Run RED and record only missing/new-contract failures**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-authoring/direction.test.ts \
  __tests__/contracts/frontier-planning/directionSet.test.ts \
  __tests__/contracts/frontier-portfolio/diversityEmbedding.test.ts \
  __tests__/contracts/frontier-portfolio/presentation.test.ts \
  __tests__/contracts/frontier-run/artifact-ref.test.ts
```

Expected: existing direction tests fail only on the newly frozen thesis bound; new modules fail to
resolve. Any unrelated failure is investigated before implementation.

- [ ] **Step 3: Implement the strict contracts and migrate fixtures mechanically**

Use the existing `parseBoundedArtifact` and canonical body-hash pattern. `presentationHash` is omitted
from its own body hash. The candidate commit view embeds the strict fingerprint binding rather than a
second hand-written shape. `PrepublicationQualificationSeedSchema` imports and reuses that same
binding; it must not retain a third reduced copy. Every shared fixture listed above receives only the
mechanical migration to the full fingerprint. Export
`PortfolioPresentationCommitViewSchema = PortfolioPresentationSchema` and infer its type from that
alias rather than maintaining another presentation shape. Do not add an embedding producer or quality
field.

- [ ] **Step 4: Kill and revert the named schema mutations**

At minimum execute the legacy fingerprint, 281-code-unit thesis, unbound canonical-render hash,
duplicate direction, `qualityClaim: true`, extra `rank`, stale presentation hash, retained-array, and
max+1 vector mutations. Record the exact failing assertion for each.

- [ ] **Step 5: Verify contracts and exact diff**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-authoring/direction.test.ts \
  __tests__/contracts/frontier-planning \
  __tests__/contracts/frontier-portfolio \
  __tests__/contracts/frontier-run
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server diff --check
```

- [ ] **Step 6: Controller commit exact reviewed paths**

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-authoring/direction.ts \
  apps/server/src/contracts/frontier-portfolio/diversityEmbedding.ts \
  apps/server/src/contracts/frontier-portfolio/presentation.ts \
  apps/server/src/contracts/frontier-portfolio/index.ts \
  apps/server/src/contracts/frontier-run/artifact-ref.ts \
  apps/server/src/contracts/frontier-run/candidate-commit-artifacts.ts \
  apps/server/src/contracts/frontier-qualification/prepublication.ts \
  apps/server/__tests__/features/frontier-authoring/direction.test.ts \
  apps/server/__tests__/contracts/frontier-planning/directionSet.test.ts \
  apps/server/__tests__/contracts/frontier-portfolio/diversityEmbedding.test.ts \
  apps/server/__tests__/contracts/frontier-portfolio/presentation.test.ts \
  apps/server/__tests__/contracts/frontier-run/artifact-ref.test.ts \
  apps/server/__tests__/contracts/frontier-qualification/prepublication.test.ts \
  apps/server/__tests__/features/frontier-layout/adapters/outbound/prepublication-qualification-evidence.adapter.test.ts \
  apps/server/__tests__/features/frontier-layout/layout-candidate-gate-pipeline.integration.test.ts \
  apps/server/__tests__/features/frontier-qualification/_evidenceGraph.ts \
  apps/server/__tests__/features/frontier-run/_exitJourney.ts \
  apps/server/__tests__/features/frontier-run/application/resolve-accepted-candidate-graph.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): freeze product presentation contracts"
```

Every listed shared fixture is a mechanical full-fingerprint migration and must appear in the Task 1
review package; no unlisted fixture may enter the commit.

---

### Task 2: Resolve and Order Diversity Without Quality

**Repository:** `.private/glaze-server`

**Files:**

- Create: `apps/server/src/features/frontier-portfolio/domain/productPresentation.errors.ts`
- Create: `apps/server/src/features/frontier-portfolio/domain/resolvePresentationDiversity.ts`
- Create: `apps/server/src/features/frontier-portfolio/domain/orderPortfolioForPresentation.ts`
- Create: `apps/server/src/features/frontier-portfolio/domain/buildPortfolioPresentation.ts`
- Create: `apps/server/src/features/frontier-portfolio/index.ts`
- Create: `apps/server/__tests__/features/frontier-portfolio/resolvePresentationDiversity.test.ts`
- Create: `apps/server/__tests__/features/frontier-portfolio/orderPortfolioForPresentation.test.ts`
- Create: `apps/server/__tests__/features/frontier-portfolio/invariants/orderPortfolioForPresentation.invariants.test.ts`
- Create: `apps/server/__tests__/features/frontier-portfolio/buildPortfolioPresentation.test.ts`

**Interfaces:**

- Consumes: Task 1 contracts, exact candidate and embedding bytes already hash-verified by the
  publisher's scoped reader, `parseDiversityFingerprint`, `diversityDistance`.
- Produces:

```ts
export interface ProductEligiblePresentationCandidateV1 {
  readonly candidateRef: OwnerScopedArtifactRefV1<'frontier-candidate'>;
  readonly candidateId: string;
  readonly directionId: string;
  readonly thesis: string;
  readonly canonicalRenderRef:
    OwnerScopedArtifactRefV1<'canonical-render'>;
  readonly fingerprint: DiversityFingerprintV1;
  readonly fingerprintHash: string;
  readonly qualificationPolicyHash: string;
  readonly productEligibilityHash: string;
  readonly copyRiskDecisionHash: string;
}

export function resolvePresentationDiversity(input: {
  readonly candidateRef: OwnerScopedArtifactRefV1<'frontier-candidate'>;
  readonly candidate: FrontierCandidateCommitView;
  readonly embeddingRef: OwnerScopedArtifactRefV1<'diversity-embedding'>;
  readonly embedding: DiversityEmbeddingV1;
}): Readonly<{
  fingerprint: DiversityFingerprintV1;
  fingerprintHash: string;
}>;

export function orderPortfolioForPresentation(input: {
  readonly candidates: readonly ProductEligiblePresentationCandidateV1[];
  readonly maxVisible: 1 | 2 | 3;
}): readonly ProductPresentationOrderEntryV1[];

export function buildPortfolioPresentation(input: {
  readonly runId: string;
  readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>;
  readonly finalGenerationPathManifestHash: string;
  readonly directionSetHash: string;
  readonly maxVisible: 1 | 2 | 3;
  readonly eligible: readonly ProductEligiblePresentationCandidateV1[];
  readonly refusals: readonly ProductPresentationRefusalV1[];
}): PortfolioPresentationV1;
```

The order implementation snapshots a strict ordinary array once, computes a triangular matrix once,
and addresses candidates by canonical ref digest. It never sorts the caller array in place.

- [ ] **Step 1: Write failing resolution, matrix, property, and build tests**

| Assertion contract | Mutation that must break it |
|---|---|
| fingerprint resolver requires candidate/ref/id/direction/render/embedding agreement and reconstructs all nine components exactly | accept foreign embedding, map missing legacy components, or hash before parsing |
| each unordered pair calls `diversityDistance` exactly once; diagonal is zero; all values are finite `[0,1]` | recompute pairs during each maximin step or accept NaN |
| hand-computed two/three/four candidate matrices pin seed, maximin, total-distance tie, digest tie, and `maxVisible` | choose input[0], nearest-first, mean-only, reverse digest, or emit four |
| every permutation of the same valid set yields the same ordered refs and presentation hash | retain input order as final tie-break |
| high/low/swapped `qualityVector`, floor, judge, comparison, and recommendation fixtures do not appear in input and cannot affect output | read any forbidden field or accept it in the eligible record |
| all valid distinct directions remain eligible; presentation does not invent a second threshold | drop the minimum-distance candidate |
| 0 candidates returns typed `no-product-candidates`; duplicate candidate/direction or shape mismatch refuses the whole build | silently dedupe/fallback/partial-build |
| omissions have only closed gate/copy-risk/thesis/binding/visible-limit reasons and never include score/order/thesis | add arbitrary text or ordinal |

The invariant generator uses 1–4 small finite fingerprints with equal vector shapes and every input
permutation. It separately generates one shape mismatch and asserts typed refusal.

- [ ] **Step 2: Run RED**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-portfolio/resolvePresentationDiversity.test.ts \
  __tests__/features/frontier-portfolio/orderPortfolioForPresentation.test.ts \
  __tests__/features/frontier-portfolio/invariants/orderPortfolioForPresentation.invariants.test.ts \
  __tests__/features/frontier-portfolio/buildPortfolioPresentation.test.ts
```

Expected: missing exports only.

- [ ] **Step 3: Implement resolution, one matrix, maximin order, and canonical build**

Use index loops over the captured candidate array. Compare finite distance values without epsilon;
the existing dyadic weights make equality deterministic for equal fixtures. Tie comparison order is
maximin descending, total descending, digest ascending. Freeze returned matrix evidence and entries.

- [ ] **Step 4: Execute and revert the full ordering mutation table**

Record failures for input-first seed, nearest-first, mean-only, reverse digest, duplicate distance
call, candidate drop threshold, quality-vector read, missing fingerprint component, and in-place sort.

- [ ] **Step 5: Verify the portfolio slice**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-portfolio \
  __tests__/features/frontier-portfolio
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server diff --check
```

- [ ] **Step 6: Controller commit**

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-portfolio/domain/productPresentation.errors.ts \
  apps/server/src/features/frontier-portfolio/domain/resolvePresentationDiversity.ts \
  apps/server/src/features/frontier-portfolio/domain/orderPortfolioForPresentation.ts \
  apps/server/src/features/frontier-portfolio/domain/buildPortfolioPresentation.ts \
  apps/server/src/features/frontier-portfolio/index.ts \
  apps/server/__tests__/features/frontier-portfolio/resolvePresentationDiversity.test.ts \
  apps/server/__tests__/features/frontier-portfolio/orderPortfolioForPresentation.test.ts \
  apps/server/__tests__/features/frontier-portfolio/invariants/orderPortfolioForPresentation.invariants.test.ts \
  apps/server/__tests__/features/frontier-portfolio/buildPortfolioPresentation.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): order presentations by diversity"
```

---

### Task 3: Create Product Eligibility Without a Readiness Floor

**Repository:** `.private/glaze-server`

**Files:**

- Create: `apps/server/src/features/frontier-qualification/application/qualify-candidate-for-product.ts`
- Modify: `apps/server/src/features/frontier-qualification/application/qualify-candidate-for-commit.ts`
- Modify: `apps/server/src/features/frontier-qualification/adapters/outbound/candidate-qualification-authority.adapter.ts`
- Modify: `apps/server/src/features/frontier-qualification/frontier-qualification.module.ts`
- Modify: `apps/server/src/features/frontier-run/domain/ports/candidate-qualification-authority.port.ts`
- Modify: `apps/server/src/features/frontier-run/domain/ports/copy-risk-authority.port.ts`
- Modify: `apps/server/src/features/frontier-run/adapters/outbound/unavailable-commit-authorities.adapter.ts`
- Modify: `apps/server/src/features/frontier-copy-risk/adapters/outbound/copy-risk-authority.adapter.ts`
- Modify: `apps/server/src/features/frontier-copy-risk/frontier-copy-risk.module.ts`
- Create: `apps/server/__tests__/features/frontier-qualification/application/qualify-candidate-for-product.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/candidate-commit-authorities.conformance.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/application/resolve-accepted-candidate-graph.test.ts`
- Modify: `apps/server/__tests__/features/frontier-qualification/frontier-qualification.composition.test.ts`
- Modify: `apps/server/__tests__/features/frontier-copy-risk/frontier-copy-risk.composition.test.ts`

**Interfaces:**

- Consumes: current `resolveQualificationEvidence`, `evaluateCandidateGates`, recomputed Tier A/Tier B
  state, copy-risk evidence resolution and derived outcome authority.
- Produces:

```ts
export interface CandidateProductEligibilityInput
  extends Omit<CandidateQualificationAuthorityInput, 'attendedInteraction'> {}

export interface CandidateProductEligibilityResult {
  readonly qualificationPolicyHash: string;
  readonly evaluatedCheckIds: readonly string[];
  readonly blockingCheckIds: readonly string[];
  readonly diagnostics: readonly QualificationFindingV1[];
  readonly eligibilityHash: string;
}

export interface CandidateQualificationAuthorityPort {
  assertProductEligible(
    input: CandidateProductEligibilityInput,
  ): Promise<CandidateProductEligibilityResult>;
  /** Frozen attended/research path retained for existing consumers. */
  assertCommitEligible(
    input: CandidateQualificationAuthorityInput,
  ): Promise<CandidateQualificationAuthorityResult>;
}

export interface CopyRiskAuthorityPort {
  assertProductEligible(
    input: CopyRiskAuthorityInput,
  ): Promise<CopyRiskAuthorityResult>;
  /** Existing name retained until every historical consumer is retired. */
  assertCommitEligible(
    input: CopyRiskAuthorityInput,
  ): Promise<CopyRiskAuthorityResult>;
}
```

The existing attended/floor and copy-risk method names remain green for frozen consumers. Product
callers use the new explicit methods and have no attended interaction or floor output available at
the type level. Task 4 migrates only the product acceptance path; it does not remove the old methods.

- [ ] **Step 1: Write failing authority and conformance tests**

| Assertion contract | Mutation that must break it |
|---|---|
| product authority independently resolves all durable evidence, runs exact shared gates once in commit phase, and recomputes transported Tier A/Tier B state last | trust transported booleans, skip detector registry, or synthesize a report |
| `eligibilityHash` covers exact policy/evaluated/blocking/diagnostic facts under a frozen domain and changes with any member | omit one member or hash a transported pass boolean |
| Tier A failure or failed applicable blocking Tier B check refuses; diagnostics remain non-authoritative | ignore either blocking set or treat major diagnostic as a score |
| `not-evaluated`, human-attested ready/not-ready, and calibrated-proxy variants produce identical product eligibility when gate/copy-risk evidence is identical | call `verifyHumanAttestedFloor` or branch on floor kind/state/confidence |
| replacing `evaluateCandidateGates`, Tier-A/Tier-B binding/version, or copy-risk authority changes/fails conformance | inject an arbitrary evaluator or accept stale binding |
| research commit still requires its exact attended human-attested floor and cannot call product authority as a shortcut | delete floor verification or alias both methods |
| copy-risk `safe`/`not-applicable` passes; `blocked`/`abstained`, foreign ref, stale policy, or invalid signature refuses presentation and commit | trust transported copy-risk outcome |
| product result has no floor/readiness/quality field and errors contain no artifact content | re-add floorKind/readiness hash or leak parser message |

- [ ] **Step 2: Run RED against current floor-only port**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-qualification/application/qualify-candidate-for-product.test.ts \
  __tests__/features/frontier-run/candidate-commit-authorities.conformance.test.ts \
  __tests__/features/frontier-qualification/frontier-qualification.composition.test.ts
```

- [ ] **Step 3: Extract the shared gate derivation and add two explicit authorities**

Keep evidence resolution and gate derivation in one internal function that returns frozen gate facts.
The product function stops there. The research function continues into `verifyHumanAttestedFloor`.
Do not make floor optional on one ambiguous method.

- [ ] **Step 4: Kill/revert floor, transported-pass, evaluator substitution, and copy-risk mutations**

At minimum flip every floor variant while holding gates constant, delete one real gate call, restore
transported pass trust, substitute a local evaluator, and accept `abstained` copy risk. Record exact
failures and restore.

- [ ] **Step 5: Verify qualification/copy-risk/run authority slices**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-qualification \
  __tests__/features/frontier-copy-risk \
  __tests__/features/frontier-run/candidate-commit-authorities.conformance.test.ts
pnpm --filter server check-types
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server diff --check
```

- [ ] **Step 6: Controller commit exact tracked paths**

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/features/frontier-qualification/application/qualify-candidate-for-product.ts \
  apps/server/src/features/frontier-qualification/application/qualify-candidate-for-commit.ts \
  apps/server/src/features/frontier-qualification/adapters/outbound/candidate-qualification-authority.adapter.ts \
  apps/server/src/features/frontier-qualification/frontier-qualification.module.ts \
  apps/server/src/features/frontier-run/domain/ports/candidate-qualification-authority.port.ts \
  apps/server/src/features/frontier-run/domain/ports/copy-risk-authority.port.ts \
  apps/server/src/features/frontier-run/adapters/outbound/unavailable-commit-authorities.adapter.ts \
  apps/server/src/features/frontier-copy-risk/adapters/outbound/copy-risk-authority.adapter.ts \
  apps/server/src/features/frontier-copy-risk/frontier-copy-risk.module.ts \
  apps/server/__tests__/features/frontier-qualification/application/qualify-candidate-for-product.test.ts \
  apps/server/__tests__/features/frontier-run/candidate-commit-authorities.conformance.test.ts \
  apps/server/__tests__/features/frontier-run/application/resolve-accepted-candidate-graph.test.ts \
  apps/server/__tests__/features/frontier-qualification/frontier-qualification.composition.test.ts \
  apps/server/__tests__/features/frontier-copy-risk/frontier-copy-risk.composition.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): qualify product candidates without ranking"
```

Before staging, use `sub_git ... ls-files` to distinguish the tracked qualification module from the
inherited nested untracked duplicate. Never add the inherited nested path.

---

### Task 4: Publish the Exact Presentation and Bind Product Acceptance

**Repository:** `.private/glaze-server`

**Files:**

- Modify: `apps/server/src/contracts/frontier-portfolio/presentation.ts`
- Modify: `apps/server/src/contracts/frontier-run/candidate-commit-artifacts.ts`
- Modify: `apps/server/src/contracts/frontier-run/candidate-commit.ts`
- Modify: `apps/server/src/contracts/frontier-run/projection.ts`
- Modify: `apps/server/src/features/frontier-run/domain/events.ts`
- Modify: `apps/server/src/features/frontier-run/domain/reduce.ts`
- Create: `apps/server/src/features/frontier-run/application/present-frontier-portfolio.usecase.ts`
- Modify: `apps/server/src/features/frontier-run/application/resolve-accepted-candidate-graph.ts`
- Modify: `apps/server/src/features/frontier-run/application/accept-frontier-candidate.usecase.ts`
- Modify: `apps/server/src/features/frontier-run/application/commit-frontier-candidate.usecase.ts`
- Modify: `apps/server/src/features/frontier-run/application/read-artifact.usecase.ts`
- Modify: `apps/server/src/features/frontier-run/adapters/inbound/frontier-run.http.ts`
- Modify: `apps/server/src/features/frontier-run/frontier-run.module.ts`
- Modify: `apps/server/__tests__/contracts/frontier-portfolio/presentation.test.ts`
- Modify: `apps/server/__tests__/contracts/frontier-run/candidate-commit.test.ts`
- Modify: `apps/server/__tests__/contracts/frontier-run/projection.test.ts`
- Create: `apps/server/__tests__/features/frontier-run/application/present-frontier-portfolio.usecase.test.ts`
- Create: `apps/server/__tests__/features/frontier-run/application/present-frontier-portfolio.integration.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/_exitJourney.ts`
- Modify: `apps/server/__tests__/features/frontier-run/adapters/inbound/frontier-run.route.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/application/commit-frontier-candidate.fixtures.ts`
- Modify: `apps/server/__tests__/features/frontier-run/application/resolve-accepted-candidate-graph.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/application/accept-frontier-candidate.usecase.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/application/commit-frontier-candidate.integration.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/domain/commit-events.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/domain/events.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/domain/reduce.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/domain/terminal.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/f0-exit-journey.integration.test.ts`
- Modify: `apps/server/__tests__/features/frontier-run/frontier-run.module.test.ts`
- Modify: `apps/server/__tests__/features/frontier-attended/attendedCommitJourney.integration.test.ts`

**Interfaces:**

- Consumes: Task 1–3 contracts/policy/authorities, `DirectionSetV1`, artifact store, run event store,
  scoped artifact access, current acceptance and workspace CAS pipeline.
- Produces:

```ts
export interface PresentFrontierPortfolioInput {
  readonly principal: AuthenticatedPrincipal;
  readonly runId: string;
  readonly directionSet: unknown;
  readonly candidateArtifactIds: readonly string[];
  readonly maxVisible: 1 | 2 | 3;
}

export type PresentFrontierPortfolioUseCase = (
  input: PresentFrontierPortfolioInput,
) => Promise<Readonly<{
  presentationRef: OwnerScopedArtifactRefV1<'portfolio-presentation'>;
  presentation: PortfolioPresentationV1;
  replayed: boolean;
}>>;
```

The use case reads the current projection/events and plan artifact, requires
`plan.planPayloadHash === parseDirectionSet(input.directionSet).setHash`, resolves every requested
candidate ref exactly once from successful branches, reads/parses candidate and embedding bytes under
their own limits, invokes product qualification and copy-risk authorities, builds/stores the
presentation, then appends:

```ts
type PortfolioPresentedEventV1 = {
  readonly type: 'portfolio-presented';
  readonly at: string;
  readonly runId: string;
  readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>;
  readonly portfolioContextEpoch: number;
  readonly finalGenerationPathManifestHash: string;
  readonly presentationRef:
    OwnerScopedArtifactRefV1<'portfolio-presentation'>;
  readonly candidateRefs:
    readonly OwnerScopedArtifactRefV1<'frontier-candidate'>[];
};
```

Product acceptance intent/decision/event replaces `recommendationRef` with `presentationRef`.
Historical recommendation fields/events remain parseable but cannot satisfy the product resolver.
Authority failures that do not carry a structurally validated Tier A/Tier B or blocked/abstained
outcome use closed neutral `qualification-refused` / `copy-risk-refused` omission codes; the
publisher never fabricates a more specific cause from an arbitrary exception.

- [ ] **Step 1: Write failing publication, CAS, migration, and offline-integration tests**

| Assertion contract | Mutation that must break it |
|---|---|
| publisher resolves refs from current principal/run/branches, parses direction set whose hash equals plan payload, and independently reads candidate/embedding bytes | trust caller object/ref or accept foreign/stale/expired/hash-mismatched bytes |
| every candidate invokes both product authorities; refusal is recorded as typed omission; zero eligible refuses without storing/event append | trust candidate qualification/copy-risk fields or publish empty |
| artifact bytes hash to ref and body hash; event candidate refs equal visible+omitted requested candidate set under the frozen policy | omit a candidate or alter order after put |
| CAS uses the same projection revision/head that authorized build; losing race publishes no current second presentation | reread and append after stale decision or accept divergent replay |
| exact replay returns current artifact; same run with a different presentation/direction set/maxVisible refuses | treat a different reorder as idempotent |
| product projection carries `portfolioPresentationRef`; research recommendation ref remains separate | overwrite/alias recommendation field |
| acceptance intent and attended proof bind exact presentation/context epoch/manifest/candidate; candidate appears exactly once in entries | use recommendation ref, accept omitted/duplicate/foreign candidate, or bind only run id |
| acceptance resolver re-runs Task 3 gates/copy risk and all existing placement/source-map/dependency/materialization/CAS closures | trust presentation membership as commit eligibility or drop an old closure |
| floor `not-evaluated` commits when product gates pass; changing floor/quality/research rank changes no decision/capability/receipt | call research floor or copy old ranked ref |
| historical recommendation alone cannot authorize product acceptance and no compatibility fallback exists | fall back when presentation missing |
| offline permutation test publishes identical presentation, accepts a non-first entry, and commits that exact entry's editable nodes | always commit entries[0] or input[0] |

- [ ] **Step 2: Run RED**

```bash
pnpm --filter server test -- \
  __tests__/features/frontier-run/application/present-frontier-portfolio.usecase.test.ts \
  __tests__/features/frontier-run/application/present-frontier-portfolio.integration.test.ts \
  __tests__/features/frontier-run/application/resolve-accepted-candidate-graph.test.ts \
  __tests__/features/frontier-run/application/accept-frontier-candidate.usecase.test.ts \
  __tests__/features/frontier-run/application/commit-frontier-candidate.integration.test.ts \
  __tests__/features/frontier-run/domain/events.test.ts \
  __tests__/features/frontier-run/domain/reduce.test.ts \
  __tests__/features/frontier-run/f0-exit-journey.integration.test.ts
```

- [ ] **Step 3: Implement publication before migrating acceptance**

First make `portfolio-presented` artifact/event/projection green with acceptance still failing. Then
migrate intent/decision/resolver in one closed change. Do not temporarily let both presentation and
recommendation authorize the same product method.

The artifact expiry is the minimum of current task/context/plan/candidate/embedding/copy-risk refs.
The artifact reader validates exact principal, kind, scope, run, digest, byte length, and current time
before every `get`.

- [ ] **Step 4: Kill/revert publication and acceptance mutations**

Execute stale CAS, divergent replay, direction-set hash, input-order, quality/floor read, omitted
candidate acceptance, first-entry hardcode, recommendation fallback, skipped gate, skipped copy-risk,
and one existing placement/dependency closure mutation. Record exact failures.

- [ ] **Step 5: Run affected/full server verification**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-portfolio \
  __tests__/contracts/frontier-run \
  __tests__/features/frontier-portfolio \
  __tests__/features/frontier-qualification \
  __tests__/features/frontier-copy-risk \
  __tests__/features/frontier-run
pnpm --filter server check-types
pnpm --filter server build
pnpm --filter server lint
source scripts/sub-git.sh
sub_git .private/glaze-server diff --check
```

- [ ] **Step 6: Controller commit exact reviewed publication/migration paths**

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-portfolio/presentation.ts \
  apps/server/src/contracts/frontier-run/candidate-commit-artifacts.ts \
  apps/server/src/contracts/frontier-run/candidate-commit.ts \
  apps/server/src/contracts/frontier-run/projection.ts \
  apps/server/src/features/frontier-run/domain/events.ts \
  apps/server/src/features/frontier-run/domain/reduce.ts \
  apps/server/src/features/frontier-run/application/present-frontier-portfolio.usecase.ts \
  apps/server/src/features/frontier-run/application/resolve-accepted-candidate-graph.ts \
  apps/server/src/features/frontier-run/application/accept-frontier-candidate.usecase.ts \
  apps/server/src/features/frontier-run/application/commit-frontier-candidate.usecase.ts \
  apps/server/src/features/frontier-run/application/read-artifact.usecase.ts \
  apps/server/src/features/frontier-run/adapters/inbound/frontier-run.http.ts \
  apps/server/src/features/frontier-run/frontier-run.module.ts \
  apps/server/__tests__/contracts/frontier-portfolio/presentation.test.ts \
  apps/server/__tests__/contracts/frontier-run/candidate-commit.test.ts \
  apps/server/__tests__/contracts/frontier-run/projection.test.ts \
  apps/server/__tests__/features/frontier-run/application/present-frontier-portfolio.usecase.test.ts \
  apps/server/__tests__/features/frontier-run/application/present-frontier-portfolio.integration.test.ts \
  apps/server/__tests__/features/frontier-run/_exitJourney.ts \
  apps/server/__tests__/features/frontier-run/adapters/inbound/frontier-run.route.test.ts \
  apps/server/__tests__/features/frontier-run/application/commit-frontier-candidate.fixtures.ts \
  apps/server/__tests__/features/frontier-run/application/resolve-accepted-candidate-graph.test.ts \
  apps/server/__tests__/features/frontier-run/application/accept-frontier-candidate.usecase.test.ts \
  apps/server/__tests__/features/frontier-run/application/commit-frontier-candidate.integration.test.ts \
  apps/server/__tests__/features/frontier-run/domain/commit-events.test.ts \
  apps/server/__tests__/features/frontier-run/domain/events.test.ts \
  apps/server/__tests__/features/frontier-run/domain/reduce.test.ts \
  apps/server/__tests__/features/frontier-run/domain/terminal.test.ts \
  apps/server/__tests__/features/frontier-run/f0-exit-journey.integration.test.ts \
  apps/server/__tests__/features/frontier-run/frontier-run.module.test.ts \
  apps/server/__tests__/features/frontier-attended/attendedCommitJourney.integration.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): publish diversity-only portfolios"
```

The Task 4 review package and exact staged name-status must contain only the production and test paths
listed above. Any newly discovered migration path is added to this file list before review and staging.

---

### Task 5: Capture Local Post-Insert Edits Without Content

**Repository:** outer renderer/workspace repository

**Files:**

- Create: `packages/workspace/src/operations/candidate/postInsertEditContract.ts`
- Create: `packages/workspace/src/operations/candidate/postInsertEditPrivacyProjection.ts`
- Create: `packages/workspace/src/operations/candidate/postInsertEditCapture.ts`
- Modify: `packages/workspace/src/operations/candidate/index.ts`
- Modify: `packages/workspace/src/undo/Undo.ts`
- Modify: `packages/workspace/README.md`
- Test: `packages/workspace/__tests__/Undo.test.ts`
- Modify: `packages/workspace/__tests__/operations/candidate/candidateCommitArchitecture.test.ts`
- Create: `packages/workspace/__tests__/operations/candidate/postInsertEditContract.test.ts`
- Create: `packages/workspace/__tests__/operations/candidate/postInsertEditPrivacyProjection.test.ts`
- Create: `packages/workspace/__tests__/operations/candidate/postInsertEditCapture.test.ts`
- Create: `packages/workspace/__tests__/operations/candidate/invariants/postInsertEditCapture.invariants.test.ts`

**Interfaces:**

- Consumes: `WorkspaceDoc`, `CandidateCommitReceiptV1`, `hashCandidateCommitReceipt`, Yjs
  `afterTransaction`, Undo manager tracked origins, existing scene graph snapshots.
- Produces:

```ts
export const POST_INSERT_EDIT_CAPTURE_LIMITS = Object.freeze({
  maxAttributedNodes: 10_000,
  maxTransactions: 1_024,
  maxBatches: 64,
  transactionsPerBatch: 16,
  maxDurationMs: 30 * 60 * 1_000,
  maxBatchBytes: 64 * 1_024,
});

export type PostInsertEditCategoryV1 =
  | 'content'
  | 'geometry'
  | 'layout'
  | 'style'
  | 'component'
  | 'variable'
  | 'metadata';

export interface PostInsertEditBatchV1 {
  readonly schemaVersion: 1;
  readonly captureContractHash: string;
  readonly capturePolicyHash: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly decisionHash: string;
  readonly receiptHash: string;
  readonly createdRootNodeIdsHash: string;
  readonly sequence: number;
  readonly transactionCount: number;
  readonly sourceCounts: Readonly<{
    direct: number;
    undo: number;
    redo: number;
  }>;
  readonly nodeCounts: Readonly<{
    added: number;
    removed: number;
    movedOrReparented: number;
    changed: number;
  }>;
  readonly categoryCounts:
    Readonly<Record<PostInsertEditCategoryV1, number>>;
  readonly privacyProjectionBeforeHash: string;
  readonly privacyProjectionAfterHash: string;
  readonly startedElapsedMs: number;
  readonly endedElapsedMs: number;
  readonly truncated: boolean;
  readonly droppedTransactionCount: number;
  readonly stopReason: PostInsertEditStopReasonV1 | null;
  readonly batchHash: string;
}

export interface PostInsertEditCaptureSession {
  readonly enabled: boolean;
  flush(): Promise<PostInsertEditFlushResultV1>;
  close(): Promise<PostInsertEditCloseResultV1>;
}

export function createPostInsertEditCaptureSession(input: {
  readonly consent: 'granted' | 'denied';
  readonly workspace: WorkspaceDoc;
  readonly runId: string;
  readonly decisionHash: string;
  readonly receipt: CandidateCommitReceiptV1;
  readonly capturePolicyHash: string;
  readonly sessionId: string;
  readonly clock: PostInsertEditClockPort;
  readonly sink: PostInsertEditSinkPort;
  readonly signal?: AbortSignal;
}): PostInsertEditCaptureSession;
```

`Undo` gains a read-only `activeHistoryAction: 'undo' | 'redo' | null` that is set only around the
synchronous `manager.undo()`/`manager.redo()` call. Yjs emits `afterTransaction` synchronously inside
that call, so capture can classify history without timing guesses.

- [ ] **Step 1: Write failing wire, privacy, transaction, lifecycle, and property tests**

| Assertion contract | Mutation that must break it |
|---|---|
| no consent attaches zero observers, reads no snapshot, and calls no sink | create observer before consent check |
| exact receipt/root/hash authority initializes baseline once and excludes candidate commit itself | attach before baseline or trust a forged receipt hash |
| local tracked atomic edits and coalesced text transactions are included; undo/redo exact; ephemeral, remote, bootstrap/system, selection/viewport, and outside-subtree changes emit nothing | accept every local transaction or classify all as direct |
| mixed transactions attribute only generated-root descendants; added descendants join attribution; removed/moved roots remain accountable | count the whole workspace or lose deleted identities |
| privacy projection contains only id/type/parent relation/component-key presence/finite geometry/text-length buckets and replaces content/value fields before hashing | hash raw node/snapshot/text/paint/variable/resource/plugin data |
| recursive sentinel scan over serialized batches finds none of prompt/text/paint/image/node-value/pick/thesis/order fixtures | carry raw values in diagnostics or errors |
| category diff maps exact component/field families once; one edit can increment multiple honest categories but never arbitrary keys | infer category from undo label or omit a changed component family |
| batches close at 16 and explicit final flush; repeated stream yields same boundaries regardless wall-clock spacing | debounce by time or emit each keystroke |
| exact 10,000/10,001 nodes, 1,024/1,025 tx, 64/65 batches, 64KiB/max+1 bytes, and 30min boundary behavior | widen/clamp/drop silently |
| sink failure preserves bounded unsent batch and never rejects the workspace transaction; retry is exact/idempotent; overflow reports drops | await sink inside Yjs transaction or overwrite unsent batch |
| close/abort/destroy/root deletion detach observers once and flush/stop with exact reason | leak listener, double-send, or throw raw cleanup error |
| hostile clock/backwards time/proxy/intrinsic mutation stops sanitized without widening | reread ambient helpers after await |

The property test generates bounded sequences of direct/outside/ephemeral/remote/history edits and
asserts batch totals equal the independently computed attributed subsequence.

- [ ] **Step 2: Run RED**

```bash
pnpm --filter @repo/workspace test -- \
  __tests__/Undo.test.ts \
  __tests__/operations/candidate/postInsertEditContract.test.ts \
  __tests__/operations/candidate/postInsertEditPrivacyProjection.test.ts \
  __tests__/operations/candidate/postInsertEditCapture.test.ts \
  __tests__/operations/candidate/invariants/postInsertEditCapture.invariants.test.ts
```

- [ ] **Step 3: Implement contract/projection first, then transaction session**

Project each attributed node into an ordinary null-prototype record before canonical hashing. Text is
represented only by a closed length bucket (`0`, `1-16`, `17-64`, `65-256`, `257+`). Paint/material,
resource, variable value, name, plugin data, and unknown component values reduce to closed
type/presence markers. Do not temporarily serialize the full node to hash it.

Use exact captured scene maps before/after each included transaction. Accumulate only summaries;
discard prior per-node projections after their batch closes. A sink call happens after the Yjs
transaction returns.

- [ ] **Step 4: Execute/revert privacy and boundary mutations**

Run raw-text hash, raw-paint carry, all-local acceptance, remote acceptance, outside-subtree count,
undo-as-direct, 15/17 batching, 1,025 tx, 65 batches, max+1 bytes, sink-await-inside-transaction, and
listener-leak mutations. Record the assertion killed by each.

- [ ] **Step 5: Verify complete workspace package and generated rule sync**

```bash
pnpm --filter @repo/workspace test
pnpm --filter @repo/workspace check-types
pnpm --filter @repo/workspace lint
pnpm sync:rules
git diff --check
```

Use the `oneagent` skill for the synchronized `.oneagent/rules/packages-workspace-architecture.md`.
Inspect that generated diff and include it only if it exactly mirrors `packages/workspace/README.md`.

- [ ] **Step 6: Controller commit exact outer paths**

```bash
git add \
  packages/workspace/src/operations/candidate/postInsertEditContract.ts \
  packages/workspace/src/operations/candidate/postInsertEditPrivacyProjection.ts \
  packages/workspace/src/operations/candidate/postInsertEditCapture.ts \
  packages/workspace/src/operations/candidate/index.ts \
  packages/workspace/src/undo/Undo.ts \
  packages/workspace/README.md \
  packages/workspace/__tests__/Undo.test.ts \
  packages/workspace/__tests__/operations/candidate/candidateCommitArchitecture.test.ts \
  packages/workspace/__tests__/operations/candidate/postInsertEditContract.test.ts \
  packages/workspace/__tests__/operations/candidate/postInsertEditPrivacyProjection.test.ts \
  packages/workspace/__tests__/operations/candidate/postInsertEditCapture.test.ts \
  packages/workspace/__tests__/operations/candidate/invariants/postInsertEditCapture.invariants.test.ts \
  .oneagent/rules/packages-workspace-architecture.md
git diff --cached --check
git commit -m "feat(workspace): capture post-insert edit summaries"
```

Before staging, confirm `.oneagent/rules/packages-workspace-architecture.md` contains only the exact
README synchronization. Never blanket-stage `.oneagent`.

---

### Task 6: Record Edit Batches Outside the Generation Run

**Repository:** `.private/glaze-server`

**Files:**

- Create: `apps/server/src/contracts/frontier-edit-capture/postInsertEditBatch.ts`
- Create: `apps/server/src/contracts/frontier-edit-capture/index.ts`
- Create: `apps/server/src/features/frontier-edit-capture/domain/frontier-edit-capture.errors.ts`
- Create: `apps/server/src/features/frontier-edit-capture/domain/ports/edit-capture-store.port.ts`
- Create: `apps/server/src/features/frontier-edit-capture/adapters/outbound/memory-edit-capture-store.adapter.ts`
- Create: `apps/server/src/features/frontier-edit-capture/application/record-post-insert-edit-batch.usecase.ts`
- Create: `apps/server/src/features/frontier-edit-capture/application/read-post-insert-edit-batches.usecase.ts`
- Create: `apps/server/src/features/frontier-edit-capture/frontier-edit-capture.module.ts`
- Create: `apps/server/src/features/frontier-edit-capture/index.ts`
- Modify: `apps/server/src/main/compose.ts`
- Create: `apps/server/__tests__/contracts/frontier-edit-capture/postInsertEditBatch.test.ts`
- Create: `apps/server/__tests__/features/frontier-edit-capture/adapters/outbound/memory-edit-capture-store.adapter.test.ts`
- Create: `apps/server/__tests__/features/frontier-edit-capture/application/record-post-insert-edit-batch.usecase.test.ts`
- Create: `apps/server/__tests__/features/frontier-edit-capture/frontier-edit-capture.integration.test.ts`
- Create: `apps/server/__tests__/features/frontier-edit-capture/frontier-edit-capture.composition.test.ts`

**Interfaces:**

- Consumes: Task 4 presentation-bound acceptance/receipt events and artifacts, the frozen wire
  descriptor from the design, artifact/event stores, authenticated principal, clock.
- Produces:

```ts
export interface RecordPostInsertEditBatchInput {
  readonly principal: AuthenticatedPrincipal;
  readonly decisionRef: OwnerScopedArtifactRefV1<'portfolio-decision'>;
  readonly receiptRef:
    OwnerScopedArtifactRefV1<'candidate-commit-receipt'>;
  readonly idempotencyKey: string;
  readonly batch: unknown;
}

export interface StoredPostInsertEditBatchV1 {
  readonly principalScopeHash: string;
  readonly decisionRef: OwnerScopedArtifactRefV1<'portfolio-decision'>;
  readonly receiptRef:
    OwnerScopedArtifactRefV1<'candidate-commit-receipt'>;
  readonly batch: PostInsertEditBatchV1;
  readonly recordedAt: string;
}

export interface EditCaptureStorePort {
  append(input: StoredPostInsertEditBatchV1 & {
    readonly expectedLastSequence: number | null;
    readonly idempotencyKey: string;
  }): Promise<'appended' | 'exact-replay'>;
  read(input: {
    readonly principalScopeHash: string;
    readonly receiptHash: string;
    readonly sessionId: string;
  }): Promise<readonly StoredPostInsertEditBatchV1[]>;
}
```

The independent server contract exports `POST_INSERT_EDIT_BATCH_CONTRACT_DESCRIPTOR` and
`POST_INSERT_EDIT_BATCH_CONTRACT_HASH` exactly equal to the outer workspace values. Production code
does not import the new outer module; the assembled-worktree verification imports both constants and
fails on drift.

- [ ] **Step 1: Write failing parser/store/use-case/integration tests**

| Assertion contract | Mutation that must break it |
|---|---|
| server strict parser has exact descriptor/hash, keys, enums, bounds, body hash, freeze/detach, and extra-key refusal matching Task 5 | alter one limit/key/enum or accept raw `pick`/`text`/`nodes` field |
| recorder resolves decision/receipt from the current run events and artifacts, verifies principal/tenant/workspace/owner/run/kind/hash/expiry, and parses both bytes independently | trust request refs or batch receipt hash |
| batch run/decision/receipt/root-set hashes match exact committed artifacts and current accepted candidate | accept foreign/stale receipt or another candidate's roots |
| session sequence starts at zero, is contiguous, and exact replay requires same idempotency key and batch hash | accept gap/regression or divergent reuse |
| concurrent appends use expected last sequence atomically; one wins and one typed-conflicts | read-then-blind-write |
| stored/read values are detached/frozen and ordered by sequence; read scope cannot cross principals/receipts/sessions | retain caller object or query by session id alone |
| recording happens after terminal run without appending a frontier-run event or changing its projection/head | reopen run or add edit event to run reducer |
| read API returns edit batches only and contains no acceptance/presentation ordinal/pick projection | join against presentation entries/order |
| DI composes singleton store + scoped use cases but mounts no router and performs no IO at compose time | add route/import-time singleton/network call |
| offline presentation→accept non-first→commit→edit-batch fixture records changes and no acceptance label | treat accepted candidate as feedback or require first entry |

- [ ] **Step 2: Run RED**

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-edit-capture/postInsertEditBatch.test.ts \
  __tests__/features/frontier-edit-capture/adapters/outbound/memory-edit-capture-store.adapter.test.ts \
  __tests__/features/frontier-edit-capture/application/record-post-insert-edit-batch.usecase.test.ts \
  __tests__/features/frontier-edit-capture/frontier-edit-capture.integration.test.ts \
  __tests__/features/frontier-edit-capture/frontier-edit-capture.composition.test.ts
```

- [ ] **Step 3: Implement wire parser, separate store, recorder, reader, and explicit DI**

Artifact verification follows the existing `assertArtifactReadable` clauses and bounded reads. The
receipt parser and `hashCandidateCommitReceipt` independently recompute the receipt hash. The root-set
hash uses sorted exact receipt roots under the same frozen domain as Task 5.

The store serializes appends per `(principalScopeHash, receiptHash, sessionId)` key; it does not depend
on the run revision and cannot mutate run storage. Reader returns defensive frozen copies.

- [ ] **Step 4: Execute/revert protocol/security/idempotency mutations**

Run one-key descriptor drift, extra pick/text field, foreign principal, forged receipt hash, unsorted
root hash, sequence gap, divergent idempotency, blind concurrent append, run-event append, and
presentation-order join mutations. Record exact failures.

- [ ] **Step 5: Verify protocol equality and affected/full packages**

```bash
pnpm exec tsx -e "import { POST_INSERT_EDIT_BATCH_CONTRACT_HASH as workspaceHash } from './packages/workspace/src/operations/candidate/postInsertEditContract'; import { POST_INSERT_EDIT_BATCH_CONTRACT_HASH as serverHash } from './apps/server/src/contracts/frontier-edit-capture/postInsertEditBatch'; if (workspaceHash !== serverHash) throw new Error('post-insert edit contract drift')"
pnpm --filter server test -- \
  __tests__/contracts/frontier-edit-capture \
  __tests__/features/frontier-edit-capture \
  __tests__/features/frontier-portfolio \
  __tests__/features/frontier-run
pnpm --filter server check-types
pnpm --filter server build
pnpm --filter server lint
pnpm --filter @repo/workspace test
pnpm --filter @repo/workspace check-types
pnpm --filter @repo/workspace lint
```

- [ ] **Step 6: Controller commit exact private paths**

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server add \
  apps/server/src/contracts/frontier-edit-capture/postInsertEditBatch.ts \
  apps/server/src/contracts/frontier-edit-capture/index.ts \
  apps/server/src/features/frontier-edit-capture/domain/frontier-edit-capture.errors.ts \
  apps/server/src/features/frontier-edit-capture/domain/ports/edit-capture-store.port.ts \
  apps/server/src/features/frontier-edit-capture/adapters/outbound/memory-edit-capture-store.adapter.ts \
  apps/server/src/features/frontier-edit-capture/application/record-post-insert-edit-batch.usecase.ts \
  apps/server/src/features/frontier-edit-capture/application/read-post-insert-edit-batches.usecase.ts \
  apps/server/src/features/frontier-edit-capture/frontier-edit-capture.module.ts \
  apps/server/src/features/frontier-edit-capture/index.ts \
  apps/server/src/main/compose.ts \
  apps/server/__tests__/contracts/frontier-edit-capture/postInsertEditBatch.test.ts \
  apps/server/__tests__/features/frontier-edit-capture/adapters/outbound/memory-edit-capture-store.adapter.test.ts \
  apps/server/__tests__/features/frontier-edit-capture/application/record-post-insert-edit-batch.usecase.test.ts \
  apps/server/__tests__/features/frontier-edit-capture/frontier-edit-capture.integration.test.ts \
  apps/server/__tests__/features/frontier-edit-capture/frontier-edit-capture.composition.test.ts
sub_git .private/glaze-server diff --cached --check
sub_git .private/glaze-server commit -m "feat(frontier): record post-insert edit summaries"
```

Do not stage the outer/private pointers or `.private/glaze`. Include the controller's protocol-hash
command and both repository heads in the task ledger.

---

## Final Whole-Slice Verification

- [ ] Run complete packages from the assembled worktree:

```bash
pnpm --filter server test
pnpm --filter server check-types
pnpm --filter server build
pnpm --filter server lint
pnpm --filter @repo/workspace test
pnpm --filter @repo/workspace check-types
pnpm --filter @repo/workspace lint
pnpm --filter @repo/renderer test
pnpm --filter @repo/renderer check-types
pnpm --filter @repo/renderer lint
```

- [ ] Run the exact cross-repository edit-contract hash command from Task 6.

- [ ] Execute the product vocabulary audit over changed product paths:

```bash
rg -n "recommended|rankedCandidateRefs|leaderQuality|qualityMargin|qualityVector|floorKind" \
  apps/server/src/features/frontier-portfolio \
  apps/server/src/features/frontier-edit-capture \
  apps/server/src/features/frontier-run/application/present-frontier-portfolio.usecase.ts \
  packages/workspace/src/operations/candidate/postInsertEdit*
```

Expected: no product-path hits except explicit historical-rejection tests/comments and the literal
`qualityClaim: false` contract outside this regex. Every hit is manually adjudicated in the ledger.

- [ ] Execute the privacy sentinel test suite and serialize representative edit batches; recursively
scan for the exact prompt, thesis, text, paint, resource, variable, node-payload, pick, and
presentation-order sentinels.

- [ ] Confirm exact Git state and dependency closure without staging inherited dirt:

```bash
git status --short --untracked-files=all
source scripts/sub-git.sh
sub_git .private/glaze-server status --short --untracked-files=all
git diff --check
sub_git .private/glaze-server diff --check
sub_git .private/glaze-server ls-files -s .private/glaze
```

Expected inherited dirt is recorded before execution. The working `.private/glaze` symlink/typechange,
outer `.private/glaze-ai`/`.private/glaze-server` pointers, and `apps/server/.private/` remain unstaged.

- [ ] Generate exact outer and private commit-range review packages. Dispatch one fresh whole-slice
reviewer to check the approved design, this plan, both packages, the ledger, all mutation evidence,
the protocol-hash equality, product vocabulary audit, and privacy sentinels. The reviewer returns
`FINAL REVIEW APPROVE` or ranked actionable findings.

- [ ] Resolve any final findings with exactly one bounded final fix wave and one scoped re-review,
then adjudicate remaining items explicitly rather than looping indefinitely.

- [ ] Record full commands, file/test counts, skipped live tests, exact outer/private commit ids,
expected dirt, contract hashes, reviewer verdict, mutations, and any intentionally frozen research
vocabulary in `.superpowers/sdd/2026-08-08-presentation-and-edit-capture/progress.md`.
