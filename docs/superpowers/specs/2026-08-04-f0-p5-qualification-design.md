# F0 P5 Qualification Substrate and Absolute Floor — Design

**Status:** accepted for autonomous execution on 2026-08-05

**Parent architecture:** `2026-07-25-frontier-design-generation-architecture-design.md` §10.1, §10.4,
§17.1–17.4, §19.2, §25.3 B0, §27 Phase F0

**Predecessors:** P2 `COMPLETE`, P3a/P3b Tasks 1–9 `COMPLETE`, P4a/P4b `COMPLETE / CLEAN`,
P4c Tasks 1–6 `COMPLETE` / Task 7 gated on this plan

**Plan:** `docs/superpowers/plans/2026-08-04-f0-p5-qualification.md`

---

## 1. Decision and scope

P5 is the server-owned **qualification authority**: the only component allowed to decide whether a
frontier candidate has passed its fail-closed structural invariants, its calibrated policy checks,
and its absolute readiness floor. P4c consumes it through the existing
`CandidateQualificationAuthorityPort` and refuses to issue a commit capability without it.

P5 owns:

- the frozen `DesignDisciplinePolicyV1` contract and its canonical hash;
- the strict `QualificationFindingV1` / `CandidateQualificationResultV1` /
  `CandidateAbsoluteFloorV1` / `ProfessionalReadinessDecisionV1` contracts;
- the **derived-state validator** that recomputes every qualification boolean and rejects an
  artifact whose transported booleans disagree;
- the **Tier A runner** — a total, fail-closed evaluation over authoritative artifacts;
- the **Tier B detector registry**, its calibration-certificate authority, and the deterministic
  detectors that F0 ships;
- the **`human-attested` floor** verifier, bound to the exact candidate, canonical render,
  authenticated principal, and fresh attended interaction;
- the production adapter that implements P4c's `CandidateQualificationAuthorityPort`.

P5 does **not** own: candidate generation, materialization, rendering, placement authorization,
copy-risk (P6), commit orchestration (P4c), or workspace mutation (P4b). It never mutates a
workspace, never issues a capability, and never writes a run event.

### 1.1 The one non-negotiable rule

**Transported booleans are never authority.** `candidate.qualification.tierA.passed`,
`tierB.passed`, `floor.outcome.state`, and `ProfessionalReadinessDecisionV1.passed` arrive inside a
candidate artifact that a generation path produced. P5 recomputes every one of them from the frozen
policy and the authoritative artifacts, and a disagreement is a hard rejection — not a warning, not
a "prefer the recomputed value". This is the property that makes the whole commit gate meaningful,
and it is pinned by adversarial tests, not by convention.

### 1.2 Autonomy note

The owner delegated the remaining research and acceptance decisions for F0 continuation. This
document records acceptance; no further design checkpoint is required. Every place where F0 cannot
honestly satisfy a spec clause is recorded in §12 as a **bounded-authority note** with the exact
missing evidence, rather than being silently satisfied by a permissive default.

---

## 2. Research decisions

Four primary sources bind this design. None may be re-litigated without contradictory evidence.

### 2.1 WCAG 2.2 — contrast

`https://www.w3.org/TR/WCAG22/` and
`https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html`.

SC 1.4.3 requires a contrast ratio of at least **4.5:1** for text, and **3:1** for large-scale text,
with exceptions for incidental text and logotypes. Large scale is "at least 18 point or 14 point
bold". Relative luminance is, verbatim:

```
L = 0.2126 * R + 0.7152 * G + 0.0722 * B
where for each channel c8 in {R8bit, G8bit, B8bit}:
  cS = c8 / 255
  c  = cS / 12.92                       if cS <= 0.04045
  c  = ((cS + 0.055) / 1.055) ^ 2.4     otherwise
```

Contrast ratio is `(L1 + 0.05) / (L2 + 0.05)` where `L1` is the **lighter** and `L2` the **darker**
relative luminance.

Two consequences P5 honors exactly:

1. the threshold constant is `0.04045` (WCAG 2.1/2.2), **not** WCAG 2.0's `0.03928`;
2. the criterion is defined over sRGB 8-bit channel values, so P5 quantizes to 8-bit **before**
   computing luminance, so its arithmetic matches an auditor checking the rendered pixels.

### 2.2 WCAG 2.2 — target size

`https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html`.

SC 2.5.8 requires pointer targets to be at least **24 by 24 CSS pixels**, except for five verbatim
exceptions: **Spacing** ("Undersized targets … are positioned so that if a 24 CSS pixel diameter
circle is centered on the bounding box of each, the circles do not intersect another target or the
circle for another undersized target"), **Equivalent**, **Inline**, **User Agent Control**, and
**Essential**.

Consequence: a correct implementation needs to know *which nodes are pointer targets* and which of
five exceptions applies. A static native snapshot carries no interactive-role annotation, so any F0
target-size detector would produce false positives on the first decorative element it mistook for a
control. The detector is therefore **implemented and shipped as diagnostic-only** with an empty
applicability set until an interactive-role annotation exists (bounded-authority note BA-5).

### 2.3 WebAuthn Level 3 — attendedness

`https://www.w3.org/TR/webauthn-3/`.

User presence, user verification, and consent are distinct properties; an authenticated session is
not a fresh human action; origin/RP validation and intent-bound server verification remain the
server's job. P4c already owns the fresh-interaction verifier. P5's obligation is the complementary
half: the **attester recorded in the floor must be the same principal as the verified attended
interaction and the authenticated request principal**, and the attestation must be bound to the
exact candidate and canonical render. Three-way principal equality is a hard gate (§9.4).

### 2.4 NIST — exact binomial confidence limits

`https://www.itl.nist.gov/div898/software/dataplot/refman1/auxillar/propconf.htm` and
`https://itl.nist.gov/div898/software/dataplot/refman2/auxillar/exacbici.htm`.

The exact (Clopper–Pearson) upper limit is defined by solving `BINCDF(x; p_u, n) = alpha/2` for the
two-sided case; the **one-sided** upper `100(1 − α)%` limit solves `BINCDF(x; p_u, n) = α`.

Two consequences:

1. a raw observed false-positive **rate** is never promoted to a calibration bound — only the
   one-sided upper confidence limit is;
2. because `BINCDF(x; p, n)` is strictly decreasing in `p` on `(0, 1)`, the limit is computable by
   deterministic bisection on the defining equation, with no inverse-beta or F-quantile dependency.
   P5 implements exactly that (§8.3), which keeps the verifier auditable and dependency-free.

`https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.100-1.pdf` (AI RMF 1.0) supplies the framing that a
measurement claim must name its method, data, and validity bound; the certificate contract in §8.2
carries all three.

---

## 3. Placement in the repository

P5 is **server-private**. `apps/server` is a symlink into `.private/glaze-server`, so every file
below is a commit in that private repository, never in the public `glaze` tree. Its contracts
describe the qualification program's checks, limits, and floor semantics and therefore fall on the
server-private side of the `@repo/api-contracts` scope rule.

```text
apps/server/src/
├── contracts/frontier-qualification/
│   ├── index.ts                      barrel
│   ├── discipline-policy.ts          DesignDisciplinePolicyV1 + canonical policy hash
│   ├── finding.ts                    QualificationFindingV1
│   ├── qualification-result.ts       CandidateQualificationResultV1 + CandidateAbsoluteFloorV1
│   ├── readiness-decision.ts         ProfessionalReadinessDecisionV1
│   ├── decision-manifest.ts          CandidateDecisionManifestV1 (P5-owned, see BA-3)
│   ├── requirement.ts                GenerationRequirementV1
│   └── calibration.ts                DetectorCalibrationCertificateV1
└── features/frontier-qualification/
    ├── frontier-qualification.module.ts
    ├── domain/
    │   ├── evidenceResolution.ts     bounded, hash-verified, strictly parsed artifact graph
    │   ├── scene.ts                  ONE isolated hydration shared by Tier A and Tier B
    │   ├── derived-state.ts          the normative boolean mapping + validator
    │   ├── tier-a/                   one module per invariant group + the runner
    │   ├── tier-b/                   detector registry, applicability, detectors
    │   ├── calibration/              certificate authority + Clopper–Pearson bound
    │   ├── floor/                    human-attested floor verifier
    │   ├── geometry.ts               world boxes / clip chains over a native snapshot
    │   ├── color.ts                  sRGB relative luminance + contrast ratio
    │   └── frontier-qualification.errors.ts
    ├── application/
    │   └── qualify-candidate-for-commit.ts     the one orchestration entry point
    └── adapters/outbound/
        └── candidate-qualification-authority.adapter.ts   implements P4c's port

**Evidence resolution lives in `domain/`, not `adapters/` — correction found during Task 8.** It was
first placed under `adapters/outbound/`, and `eslint-plugin-boundaries` correctly rejected
`application -> adapters`. The resolver is not an adapter: it holds no I/O of its own and receives
the reader as an injected port, so it is validation logic and belongs in the domain.
```

`eslint-plugin-boundaries` classifies by layer, not by feature, so
`frontier-qualification/adapters` importing `frontier-run/domain/ports` is `adapters → domain` and
allowed; the reverse never happens. Tests mirror the tree under `apps/server/__tests__/`.

---

## 4. Port change

P4c's `CandidateQualificationAuthorityInput` gains exactly two fields:

```ts
export interface CandidateQualificationAuthorityInput {
  readonly principal: AuthenticatedPrincipal
  readonly candidateId: string
  readonly candidateRef: OwnerScopedArtifactRefV1<'frontier-candidate'>
  readonly taskRef: OwnerScopedArtifactRefV1<'frontier-task'>          // NEW
  readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>    // NEW
  readonly canonicalRenderRef: OwnerScopedArtifactRefV1<'canonical-render'>
  readonly qualification: unknown
  readonly attendedInteraction: VerifiedAttendedInteractionV1
  readonly reader: CandidateCommitArtifactReader
  readonly nowIso: string
}
```

Both are **identifiers, not verdicts** — the same shape `CopyRiskAuthorityInput` already receives
for `contextRef`, so the two authority ports become symmetric. This is the minimal resolution of
handover gap 2: P5 needs the frozen discipline policy (which lives inline in the context artifact)
and the frozen task's requirements + placement authorization, and it must get the **authoritative
current** refs rather than following candidate-declared lineage on its own.

**P5 resolves everything else itself.** Given `candidateRef`, `taskRef`, `contextRef`, and the
bounded `reader`, it reads and strictly parses the candidate view, the task, the context, the
operations artifact, the placement binding, the source map, the native snapshot, the resource
bundle, the decision manifest, the canonical render, and the readiness decision. It re-verifies each
artifact's SHA-256 against its ref before parsing. It does **not** accept P4c's already-parsed
objects, so a defect in P4c's parsing cannot become a qualification pass.

**The result type is UNCHANGED — correction found during Task 8.** The first draft widened it with
`tierAPassed: true`, `tierBPassed: true`, `readinessDecisionHash`, `evaluatedCheckIds`, and
`blockingCheckIds`. Two problems surfaced when wiring it:

1. the two literal-`true` booleans are pure ceremony. The authority either returns a value or
   throws, so `false` is already unrepresentable; carrying both encodings of the same fact invites
   them to disagree;
2. **P4c consumes none of the other three.** Its acceptance artifact has a `qualificationPolicyHash`
   slot and a floor-kind check, and no slot for a readiness digest or a check-id list. Widening a
   port with fields no caller reads is not evidence, it is surface.

The richer evidence is therefore returned by P5's own orchestration type and **logged** by the
adapter, where it belongs. `CandidateQualificationAuthorityResult` keeps exactly
`{ qualificationPolicyHash, floorKind }`, and only the INPUT widens — which existing fakes ignore,
so no test churn was manufactured for its own sake.

---

## 5. Contracts

### 5.1 `DesignDisciplinePolicyV1`

Exactly §10.4's shape, made strict and bounded, with one derivation rule added:

```ts
interface DesignDisciplinePolicyV1 {
  readonly schemaVersion: 1
  readonly policyId: string
  readonly policyHash: string
  readonly medium: 'web' | 'mobile' | 'tablet' | 'poster' | 'banner' | 'presentation'
  readonly explorationIntent: 'continue' | 'explore' | 'break'
  readonly projectProfileHash: string | null
  readonly limits: {
    readonly maxGeneratedColorTokens: number
    readonly maxAccentFamilies: number
    readonly maxFontFamilies: number
    readonly maxTypographyRoles: number
    readonly maxGeneratedSpacingValues: number
    readonly maxRadiusValues: number
    readonly maxElevationStyles: number
    readonly maxGradientStyles: number
    readonly maxNestedSurfaceDepth: number
    readonly maxRepeatedSurfaceVariants: number
  }
  readonly allowedProjectScaleRefs: readonly string[]
  readonly checks: readonly {
    readonly checkId: string
    readonly detectorVersion: string
    readonly applicabilityRef: string
    readonly maximumFalsePositiveRate: number
    readonly action: 'block' | 'diagnostic'
  }[]
}
```

**`policyHash` is derived, not asserted.** It equals `hashCanonicalJsonValue(policy_without_hash)`.
The validator recomputes it and rejects a mismatch, so a policy cannot claim a hash it does not
have, and two byte-different policies can never share an identity. Every limit is a non-negative
safe integer; `maximumFalsePositiveRate` is finite in `[0, 1]`; `checkId` values are unique;
`checks` is bounded at 256 entries.

**`CandidateQualificationResultV1.policyHash === DesignDisciplinePolicyV1.policyHash`.** The spec
names exactly one policy in qualification scope, and §17.2's blocking rules *are* that policy's
`checks` with `action: 'block'`. Introducing a second "qualification policy" artifact would invent a
contract the spec does not have. Tier A needs no calibration entry because it is fail-closed and
uncalibratable by construction; its version is pinned by the `TIER_A_RUNNER_VERSION` constant
recorded on every Tier A finding's `detectorVersion`.

### 5.2 `QualificationFindingV1`

Exactly §17.3's shape, made strict: `code` matches `^[a-z0-9]+(?:[-:.][a-z0-9]+)*$`, `tier` is
`'A' | 'B' | 'C'`, `severity` is `'blocking' | 'major' | 'minor' | 'info'`, `nodeIds` and
`evidenceRefs` are bounded arrays of bounded strings, `confidence` is `null` or finite in `[0, 1]`,
`message` is bounded at 1024 characters and must not embed a raw artifact id (§11.3).

### 5.3 `CandidateQualificationResultV1` and `CandidateAbsoluteFloorV1`

Exactly §17.3's shapes, made strict, with `tierA.failures` / `tierB.findings` / `tierC` typed as
`QualificationFindingV1[]` rather than `unknown[]`. This is the resolution of handover gap 1: P4c's
commit-view keeps its deliberately loose `z.unknown()` arrays (it performs *structural* bounding
only), and P5 re-parses the very same object with the strict schema. P4c is not loosened and P5 is
not weakened; the two layers own different questions.

### 5.4 `ProfessionalReadinessDecisionV1`

Exactly §17.3's shape, made strict. `decision` is `'ship' | 'repair' | 'reject' | 'abstain'`; every
hash field is an `sha256:<64 hex>` digest; `repairTimeLimitMs` is a positive safe integer;
`reasonCodes` is a bounded array of finding-style codes. Its derived-state mapping is §6.3.

### 5.5 `CandidateDecisionManifestV1` (P5-owned)

Resolution of handover gap 3. The `decision-manifest` artifact kind exists in P4c's closed artifact
enumeration but has no payload contract anywhere. §17.1's "no unhandled provider, sanitizer,
converter, or compiler fallback occurred" and §17.4's "explicit terminal accounting for source,
repair, compiler, placement, materialization, gate, and render failures" are unverifiable without
one, so **P5 owns it** and the candidate producer must satisfy it:

```ts
interface CandidateDecisionManifestV1 {
  readonly schemaVersion: 1
  readonly candidateId: string
  readonly effectiveSourceHash: string
  readonly generationPathManifestHash: string
  readonly fallbacks: readonly {
    readonly stage: 'provider' | 'sanitizer' | 'converter' | 'compiler'
    readonly code: string
    readonly handled: boolean
  }[]
  readonly terminalAccounting: {
    readonly source: 'ok' | 'failed'
    readonly repair: 'not-attempted' | 'succeeded' | 'failed'
    readonly compiler: 'ok' | 'failed'
    readonly placement: 'ok' | 'failed'
    readonly materialization: 'ok' | 'failed'
    readonly gates: 'ok' | 'failed'
    readonly render: 'ok' | 'failed'
  }
}
```

Choosing a strict contract over an open one is deliberate: an open manifest makes the
unhandled-fallback invariant vacuous, and a vacuous Tier A invariant is exactly the failure mode
this phase exists to prevent.

### 5.6 `GenerationRequirementV1`

Exactly §10.1's shape, made strict. P5 parses the task's `requirements` array with it; the P4c
commit view keeps `z.array(z.unknown())`.

---

## 6. Derived state — the normative mapping

Every boolean below is **recomputed** by `domain/derived-state.ts` and compared to the transported
value. Any disagreement throws `QualificationDerivedStateMismatchError`. This table is the contract;
the implementation is a total function over it and a property test asserts totality.

### 6.1 Tier A

| Derived field | Rule |
|---|---|
| `tierA.passed` | `tierA.failures.length === 0` |
| every entry of `tierA.failures` | `tier === 'A'` and `severity === 'blocking'` |
| `tierB.findings` | contains no entry with `tier === 'A'` |
| `tierC` | contains no entry with `tier === 'A'` or `'B'` |

A Tier A failure is never averaged, downgraded, or moved to another tier (§17.1). Commit requires
`tierA.passed === true` **and** the runner's own independent evaluation to produce an empty failure
set. The transported list is checked for consistency; the *authority* is the runner's own result.

### 6.2 Tier B

Let `blocking` be the set of `policy.checks` entries with **effective** action `block` (§8.1 —
effective action is `block` only when the registry entry carries a satisfying calibration
certificate). Let `applicable(c)` be the detector's own applicability predicate over the resolved
artifacts.

| Derived field | Rule |
|---|---|
| `tierB.passed` | for every `c ∈ blocking` with `applicable(c)`, the detector returned no finding, **and** `tierB.findings` contains no entry with `severity === 'blocking'` |
| every entry of `tierB.findings` | `tier === 'B'`, and `severity === 'blocking'` only if its `code` names a `c ∈ blocking` |
| `detectorVersion` on each Tier B finding | equals the policy check's `detectorVersion` for that code |
| `applicablePolicyRef` on each Tier B finding | equals the policy check's `applicabilityRef` |

A detector named by the policy but **absent from the registry** is a hard rejection
(`QualificationDetectorUnavailableError`), never a skip. A detector that cannot be evaluated cannot
be said to have passed; treating an unknown detector as satisfied would let a policy author make
Tier B vacuous by naming detectors that do not exist.

### 6.3 `ProfessionalReadinessDecisionV1`

§17.3 defines a unique mapping; contradictory combinations are schema-invalid. The exact table:

| Field | Rule |
|---|---|
| `initialDisplayReady` | `true` **iff** `decision === 'ship'` ∧ `initialReady === true` ∧ `finalNonInferiorToAnchor === true` |
| `decision === 'reject'` or `'abstain'` | ⇒ `initialReady === false`, `initialDisplayReady === false`, `passed === false` |
| `decision === 'ship'` | ⇒ `repairProtocolVersion === null`, `repairCompletedWithinLimit === null`, `repairedCandidateRef === null`, `passed === initialDisplayReady` |
| `decision === 'repair'` | ⇒ `repairProtocolVersion !== null`, `repairCompletedWithinLimit !== null`, `initialDisplayReady === false`; `passed === true` **iff** `repairCompletedWithinLimit === true` ∧ `repairedCandidateRef !== null` ∧ `finalCanonicalRenderHash !== null` ∧ `finalNonInferiorToAnchor === true` |
| `repairedCandidateRef === null` | ⇒ `finalCanonicalRenderHash === null` |
| any decision | `finalNonInferiorToAnchor === null` ⇒ `passed === false` |

"An estimated repair time without an executed repair is not a pass" (§17.3) is exactly the
`repairCompletedWithinLimit === true` conjunct; `repair` can never make the unrepaired parent
`initialDisplayReady`.

---

## 7. Tier A — the fail-closed runner

The runner is a **total** function: it evaluates every invariant, collects findings, and never
short-circuits, so a candidate's report names all of its defects rather than the first. It reads
only the artifacts it resolved itself. Every invariant below is one module with its own tests.

| # | §17.1 invariant | P5 derivation | F0 verdict |
|---|---|---|---|
| A1 | schema and declared capability profile valid | `parseNativeSceneSnapshot` + `decodeNativeSceneResourceBundle` over the bytes P5 read; both codecs enforce closed enumerations and limits | full (BA-1 for the profile half) |
| A2 | every reference owner-authorized and hash-matched | P5 recomputes SHA-256 of every artifact's bytes and compares to its ref; P5 asserts the ref's tenant/workspace/owner/run equal the principal's and the candidate ref's | full |
| A3 | every stable source ID maps to a native node or explicit allowed fan-out | for each source-map entry, `nativeNodeIds` is non-empty and every id exists in the snapshot; every node in a candidate root subtree is named by exactly one entry; fan-out is an entry with `nativeNodeIds.length > 1` | full |
| A4 | no missing roots, cycles, duplicate IDs, or orphan nodes | independent traversal of the parsed snapshot: unique ids, every non-root `parentId` resolves, parent walk terminates at a root within `maxDepth`, every placement-bound root exists and is a root | full |
| A5 | node/depth/text/paint/effect/resource/operation bounds respected | engine limit validation over snapshot + resources; plus `operations.operations.length <= MAX_CANDIDATE_OPERATIONS` and `placementOps.length <= authorization.maxCreatedRoots` | full |
| A6 | protected pre-existing IDs are not mutated | every non-placement operation targets a node id introduced by the candidate's own operation stream; every placement operation's `parentId` is `null` or the authorization's named `parentId`; no operation names an id outside that closure | full |
| A7 | placement authorization and binding match task, roots, target hashes, and cumulative operations | `binding.authorizationHash === authorization.authorizationHash`; `binding.placementOperationHash === hashCandidatePlacementOperations(placementOps)`; `authorization.sourceSnapshotHash === task.target.snapshotHash === candidate.frozenSourceSnapshotHash`; `binding.candidateId === candidate.candidateId`; ordinals are `0..n-1` and unique | full |
| A8 | cumulative replay including placement produces the exact qualified snapshot | `hashNativeSceneSnapshot(snapshot) === binding.postPlacementSnapshotHash`; **and** for each root binding, hydrating the qualified snapshot into an isolated ephemeral workspace and recomputing `hashCandidateRootSubtree(graph, rootId)` equals `expectedRootHash` | bounded (BA-2) |
| A9 | navigation/state references required by the frozen task resolve | every `requirement.category === 'screen-or-state'` with `required === true` and `verification.kind === 'deterministic'` must be listed in the decision manifest's terminal accounting as `gates: 'ok'`; no navigation contract exists in F0 | bounded (BA-4) |
| A10 | canonical encode/decode round trip succeeds | `encode(decode(parse(snapshot)))` canonicalizes and hashes identically to the input snapshot; the hydration in A8 supplies the decode | full |
| A11 | canonical render completes without an unsupported critical capability | the canonical-render artifact reads, hash-matches, is a non-empty PNG with a valid IHDR and non-zero dimensions; the decision manifest's `terminalAccounting.render === 'ok'` | bounded (BA-6) |
| A12 | no unhandled provider/sanitizer/converter/compiler fallback | the decision manifest parses strictly and every `fallbacks[].handled === true`; `terminalAccounting.source/compiler/placement/materialization === 'ok'` | full, given §5.5 |
| A13 | every source-repair attempt is policy-bound, single-shot, semantically constrained, replayable | F0 disables source repair for paid work (§27), and P7 does not exist, so a non-null `sourceRepairRef` is rejected with `source-repair-authority-unavailable` | fail-closed |
| A14 | the final graph is not an anonymous flattened image standing in for editable required content | for each placement root: the subtree has ≥ 2 nodes, contains ≥ 1 node that is neither an image node nor a node whose only fill is an image fill, and no single image node's box covers ≥ 98% of the root box area while being the root's only visible descendant | full |
| A15 | Tier A failures never averaged into a quality score | structural — the runner returns findings, never a score, and §6.1 forbids a Tier A finding appearing in Tier B/C | full |

Each Tier A finding uses `severity: 'blocking'`, `tier: 'A'`, `detectorVersion:
TIER_A_RUNNER_VERSION`, `applicablePolicyRef: null`, `confidence: null`, and a stable `code` of the
form `tier-a:<slug>`.

### 7.1 Reusing the one shared executor

A8's hydration goes through the **existing** shared path — `createCandidateImmutableResourceContext`
→ `createWorkspaceFromNativeSnapshot` → `encodeNativeSceneSnapshot` /
`hashCandidateRootSubtree` from `@repo/workspace` and `@repo/engine/serialization`. P5 introduces
**no second snapshot parser, no second operation interpreter, and no second placement replayer**.
The ephemeral workspace is created with `WorkspaceDoc.createEphemeral` semantics (no persistence, no
pool membership) and is always disposed in a `finally`.

---

## 8. Tier B — detectors, calibration, and effective action

### 8.1 The registry and effective action

`TIER_B_DETECTOR_REGISTRY` is a frozen, in-repository map keyed by `${checkId}@${detectorVersion}`.
Each entry carries:

```ts
interface TierBDetectorEntry {
  readonly checkId: string
  readonly detectorVersion: string
  readonly applicabilityRef: string
  readonly calibration: DetectorCalibrationCertificateV1 | null
  readonly applicable: (ctx: QualificationEvidence) => boolean
  readonly run: (ctx: QualificationEvidence) => readonly QualificationFindingV1[]
}
```

**Effective action** is computed, never taken from the policy alone:

```
effectiveAction(check) =
  'block'      if check.action === 'block'
               ∧ entry.calibration !== null
               ∧ certificateSatisfies(entry.calibration, check.maximumFalsePositiveRate)
  'diagnostic' if check.action === 'diagnostic'
               ∨ (check.action === 'block' ∧ the above conjunction fails)
```

This is §17.2 and §10.4 read literally: "A check may block only after its applicability and
false-positive bound have been calibrated; otherwise it remains a diagnostic." A demoted check
**still runs** and still emits findings — at `severity: 'major'` instead of `'blocking'` — so its
evidence reaches judgment without rejecting the candidate.

A policy check naming a `checkId@detectorVersion` absent from the registry is a hard rejection
(§6.2). A registry entry not named by the policy is not evaluated: the frozen policy, not the code,
decides what applies.

### 8.2 `DetectorCalibrationCertificateV1`

```ts
type DetectorCalibrationCertificateV1 =
  | {
      readonly kind: 'deductive-exact'
      readonly checkId: string
      readonly detectorVersion: string
      readonly predicate: string          // the exact decidable property, prose, bounded
      readonly readsOnly: readonly (
        | 'native-snapshot' | 'native-resources' | 'source-map'
        | 'candidate-operations' | 'candidate-placement-binding'
        | 'frontier-task' | 'frontier-context' | 'decision-manifest'
      )[]
      readonly adversarialFixtureCorpusHash: string
      readonly adversarialFixtureCount: number
      readonly observedFalsePositives: 0
    }
  | {
      readonly kind: 'sampled-clopper-pearson'
      readonly checkId: string
      readonly detectorVersion: string
      readonly corpusHash: string
      readonly corpusRole: string          // the lineage-disjoint split this corpus belongs to
      readonly labelledNegatives: number   // n — items where the rule does NOT hold
      readonly falsePositives: number      // x — items the detector flagged anyway
      readonly alpha: number               // one-sided significance, finite in (0, 0.5]
      readonly oneSidedUpperBound: number  // claimed bound, finite in [0, 1]
    }
```

`certificateSatisfies(cert, maxFpr)` is:

- `deductive-exact` — `cert.observedFalsePositives === 0`, `cert.adversarialFixtureCount >= 1`, the
  certificate's `checkId`/`detectorVersion` match the entry, and `0 <= maxFpr`. The bound is exactly
  `0`, so any non-negative policy bound is satisfied.
- `sampled-clopper-pearson` — `cert.falsePositives <= cert.labelledNegatives`, and the **recomputed**
  one-sided upper limit (§8.3) equals `cert.oneSidedUpperBound` to within `1e-12`, and
  `cert.oneSidedUpperBound <= maxFpr`. A certificate whose claimed bound differs from the recomputed
  one is rejected: the certificate is evidence, not authority.

The `deductive-exact` kind is not a loophole. It is admissible only where the detector's finding is
a **decidable property of frozen artifacts** — no inference, no measurement error, no model. Its
zero-false-positive claim is discharged by a committed adversarial fixture corpus (hash recorded in
the certificate) that a conformance test replays on every run. Where a detector's applicability must
be narrowed to make the property decidable, the narrowing *is* the `applicabilityRef` (§8.4).

### 8.3 The one-sided Clopper–Pearson upper bound

`clopperPearsonUpperBound(x, n, alpha)` returns the unique `p_u ∈ [0, 1]` solving
`BINCDF(x; p_u, n) = alpha`, per §2.4:

- `n` is a safe integer in `[1, 1_000_000]`; `x` is a safe integer in `[0, n]`; `alpha` is finite in
  `(0, 0.5]`;
- `x === n` ⇒ `p_u = 1` (the CDF is identically 1);
- otherwise `F(p) = Σ_{k=0}^{x} C(n,k) p^k (1−p)^{n−k}` is computed in **log space** via a Lanczos
  log-gamma so that large `n` does not underflow, and is strictly decreasing on `(0, 1)`;
- `p_u` is found by exactly 200 bisection steps on `[0, 1]`, which is deterministic, terminates
  unconditionally, and drives the bracket below `2^-200`.

Two pinned identities give the implementation free oracles, both asserted as tests:

- `x = 0` ⇒ `p_u = 1 − alpha^(1/n)` in closed form (the "rule of three" at `alpha = 0.05`,
  `n = 100` gives `≈ 0.0295`);
- `p_u` is monotone non-decreasing in `x` and non-increasing in `n`, checked as a property.

### 8.4 The F0 detector set

| `checkId` | Rule | Applicability narrowing | Calibration | F0 effective action |
|---|---|---|---|---|
| `tier-b:content-zero-size` | a candidate-created node has `width <= 0` or `height <= 0` | node is `visible`, not `locked`, and carries a **visible content payload** (non-empty text, or a visible non-image fill, or a resolved image fill) — an empty zero-size frame is a legitimate spacer | deductive-exact | **block** |
| `tier-b:content-off-artboard` | a candidate-created node's world box lies entirely outside its placement root's box | same visible-content-payload narrowing | deductive-exact | **block** |
| `tier-b:content-fully-clipped` | a candidate-created node's world box has empty intersection with the intersection of every clipping ancestor's box | same narrowing; ancestors considered are those with `children.clipContent === true` | deductive-exact | **block** |
| `tier-b:unresolved-image-placeholder` | an image fill's `imageHash` does not resolve in the frozen resource bundle | fill is `visible` | deductive-exact | **block** |
| `tier-b:text-contrast-below-policy` | WCAG 2.2 contrast ratio below 4.5:1 (3:1 for large scale) between a text run's colour and its effective background | **only** where the effective background is a single fully-opaque solid fill on the nearest ancestor carrying one, with no intervening image fill, gradient fill, non-`normal` blend mode, non-unit opacity, or visible effect anywhere on the chain; text run colour is a fully-opaque solid; text is not decorative-only | deductive-exact | **block** |
| `tier-b:discipline-limit:maxFontFamilies` | distinct font families in the candidate subtree exceed the limit | — | deductive-exact | **block** |
| `tier-b:discipline-limit:maxTypographyRoles` | distinct `(family, weight, size, lineHeight)` tuples exceed the limit | — | deductive-exact | **block** |
| `tier-b:discipline-limit:maxGeneratedColorTokens` | distinct 8-bit RGBA solid colours across fills/strokes/effects exceed the limit | — | deductive-exact | **block** |
| `tier-b:discipline-limit:maxGeneratedSpacingValues` | distinct auto-layout `gap` and padding values exceed the limit | — | deductive-exact | **block** |
| `tier-b:discipline-limit:maxRadiusValues` | distinct non-zero corner-radius values exceed the limit | — | deductive-exact | **block** |
| `tier-b:discipline-limit:maxElevationStyles` | distinct shadow effect tuples exceed the limit | — | deductive-exact | **block** |
| `tier-b:discipline-limit:maxGradientStyles` | distinct gradient paint tuples exceed the limit | — | deductive-exact | **block** |
| `tier-b:discipline-limit:maxNestedSurfaceDepth` | maximum depth of nested nodes carrying a visible background fill exceeds the limit | — | deductive-exact | **block** |
| `tier-b:discipline-limit:maxAccentFamilies` | distinct OKLCH hue clusters among non-neutral colours exceed the limit | clustering threshold is a calibrated parameter that does not exist | none | diagnostic |
| `tier-b:discipline-limit:maxRepeatedSurfaceVariants` | near-duplicate surface treatments exceed the limit | "near-duplicate" needs a calibrated similarity threshold | none | diagnostic |
| `tier-b:generated-token-shadows-project-token` | a candidate colour is within a calibrated OKLCH distance of a protected project token | threshold is uncalibrated (§10.4 explicitly forbids literal hex matching as the primary mechanism) | none | diagnostic |
| `tier-b:target-size-below-policy` | pointer target smaller than 24×24 CSS px, subject to the spacing-circle rule | no interactive-role annotation exists (§2.2) — applicability set is empty in F0 | none | diagnostic |

Every counting rule is defined over the **candidate-created subtree only** (the placement roots and
their descendants), never over pre-existing target content, so a busy host document cannot fail a
candidate. Every "distinct" comparison is over the canonical JSON of the value, so it is exact and
order-independent.

The seven diagnostic detectors are fully implemented and fully tested. They are demoted purely by
the absence of calibration evidence, which is the honest state and is exactly recoverable: dropping
a certificate into the registry promotes them with no code change.

---

## 9. The `human-attested` floor

### 9.1 Which floor kinds F0 admits

| Floor kind | F0 handling |
|---|---|
| `not-evaluated` | rejected at commit — §17.3 says it "may authorize commit: never" |
| `human-attested` with `outcome.state === 'ready'` | **the F0 path**, subject to §9.2–§9.5 |
| `human-attested` with `outcome.state === 'not-ready'` | rejected |
| `calibrated-proxy` (any outcome) | rejected with `calibrated-proxy-floor-unavailable` — B0 has not run, no calibrated policy exists, and fabricating one would be the exact failure §25.3 forbids |

### 9.2 Artifact binding

P5 reads `floor.decisionRef` through the bounded reader and requires:

- the artifact's recomputed SHA-256 equals `decisionRef.sha256` **and** equals `floor.decisionHash`;
- `decisionRef.kind === 'professional-readiness-decision'` and its owner scope equals the
  candidate's;
- the payload parses strictly as `ProfessionalReadinessDecisionV1`;
- `decision.candidateId === candidateId`;
- `decision.candidateRef` agrees with the authoritative `candidateRef` on `tenantId`,
  `workspaceId`, `ownerId`, `runId`, `artifactId`, and `kind` — **but not on `sha256`** (see §9.2.1);
- `decision.initialCanonicalRenderHash === canonicalRenderRef.sha256`;
- `decision.readyDefinitionVersion` is in the frozen `READY_DEFINITION_VERSIONS` allow-list;
- `decision.anchorSetHash` and `decision.ratingProtocolHash` are well-formed digests.

#### 9.2.1 Why the candidate digest is deliberately excluded — correction found during Task 4

The first draft of §9.2 required `decision.candidateRef` to be byte-identical to the authoritative
`candidateRef`. **That rule is unsatisfiable**, and building the evidence fixture proved it: the
candidate artifact carries `qualification.floor.decisionRef`, and the readiness decision carries
`candidateRef`. Both are content-addressed, so requiring digest equality demands that each artifact's
hash be an input to the other's.

The real lifecycle has no cycle. §17.3: a candidate is finalized, a human then attests, and "each
later human outcome is a separate content-addressed `professional-readiness-decision` artifact bound
to the exact candidate". The commit-time candidate is a later revision that carries the floor, so its
digest necessarily differs from the digest of the revision the human reviewed.

The binding is therefore made on the properties that are stable across a floor-only re-finalization
and that actually pin what the human saw:

- **`initialCanonicalRenderHash === canonicalRenderRef.sha256`** — the substantive binding. The
  attestation is about the rendered output, and two different candidates cannot share a canonical
  render hash without producing identical pixels.
- **`candidateId` plus full owner scope, run, artifact id, and kind** — logical identity, which a
  lineage violation elsewhere already forbids duplicating.

This keeps threat T8 closed: forging an attestation for a different candidate would require a
decision whose canonical render hash matches this candidate's, i.e. a decision that genuinely
describes this candidate's visual output. What is dropped is only the digest of a mutable-by-revision
wrapper, never the evidence of what was reviewed.

The anchor-set and rating-protocol **values** are deliberately unconstrained. §17.3 states a
`human-attested` floor "is never evidence in a confirmatory quality study", so requiring it to bind
a specific study anchor corpus would either invent a corpus F0 does not have or attach false
research authority to an operational gate.

### 9.3 Decision derived state

The decision passes §6.3's full mapping, and F0 narrows further: **only `decision === 'ship'` is
admitted**, with `initialReady === true`, `initialDisplayReady === true`, `passed === true`, and
`repairedCandidateRef === null`. A `repair`-derived pass describes a *different* candidate, which
must carry its own decision artifact bound to its own canonical render; admitting the parent's
decision would let a repaired verdict authorize committing the unrepaired candidate — precisely what
§17.3 forbids. This is a fail-closed narrowing, recorded as BA-7.

### 9.4 Three-way principal equality

```
floor.attestedBy === attendedInteraction.principalId === principal.principalId
```

All three must be equal. The attester is the human who was verified present for *this* action, not
merely a name recorded earlier. Violation throws `AttestationPrincipalMismatchError`.

### 9.5 Freshness and causality

With `attestedAt = Date.parse(floor.attestedAt)`, `interactionAt =
Date.parse(attendedInteraction.interactionAt)`, `now = Date.parse(nowIso)`, and the frozen constants
`MAX_ATTESTATION_AGE_MS = 24 h` and `MAX_CLOCK_SKEW_MS = 60 s`:

| Rule | Rejection |
|---|---|
| all three parse as finite contract datetimes | `attestation-timestamp-invalid` |
| `attestedAt <= now + MAX_CLOCK_SKEW_MS` | `attestation-in-future` |
| `now − attestedAt <= MAX_ATTESTATION_AGE_MS` | `attestation-stale` |
| `attestedAt <= interactionAt + MAX_CLOCK_SKEW_MS` | `attestation-after-interaction` — you attest, then you act; an attestation minted *after* the verified interaction was not what the human was present for |
| `interactionAt <= now + MAX_CLOCK_SKEW_MS` | `attended-interaction-in-future` |

---

## 10. Evaluation order and short-circuit policy

`qualifyCandidateForCommit` runs in this order. Stages 1–3 are fail-fast (a malformed input cannot
be meaningfully evaluated); stages 4–5 are **total** (all findings collected) so a rejection report
is complete:

1. **Resolve and verify** — read every artifact through the bounded reader; recompute and compare
   every SHA-256; assert owner scope; parse each strictly.
2. **Policy** — parse the context's `designDisciplinePolicy`; recompute `policyHash`; require it to
   equal the transported `qualification.policyHash` and the candidate's `disciplinePolicyHash`.
3. **Registry resolution** — resolve every policy check against the registry; compute effective
   actions; reject on any unknown detector.
4. **Tier A** — run all 15 invariant groups; collect findings.
5. **Tier B** — run every applicable detector; collect findings at derived severity.
6. **Derived state** — recompute §6.1/§6.2 and compare to the transported result; reject on any
   disagreement.
7. **Floor** — §9.
8. **Verdict** — if the runner's Tier A failure set is non-empty, throw
   `CandidateNotCommitEligibleError`; if any Tier B blocking finding remains, throw the same; else
   return the result of §4.

Stage 6 runs **after** 4 and 5 deliberately. Comparing the transported booleans first would let a
candidate that agrees with itself skip the real evaluation.

---

## 11. Threat model

| # | Adversary capability | Attack | Defence |
|---|---|---|---|
| T1 | authors the candidate artifact | set `tierA.passed = true` with a real failure present | §6.1 + stage 4 recompute; the runner's own result is authority |
| T2 | authors the candidate artifact | omit failures from `tierA.failures` entirely | same — the runner derives failures from artifacts, not from the list |
| T3 | authors the discipline policy | mark every check `diagnostic` | policy hash must equal the **context** artifact's, which P4c independently pins to the run projection's `policyHash`; a policy swap breaks that chain |
| T4 | authors the discipline policy | name a non-existent detector to make Tier B vacuous | §6.2 hard rejection on unknown detector |
| T5 | authors the discipline policy | claim `action: 'block'` with `maximumFalsePositiveRate: 1` on a real detector | irrelevant — blocking requires a *certificate* whose bound ≤ the policy's; a loose policy bound cannot manufacture calibration |
| T6 | authors a calibration certificate | claim `oneSidedUpperBound: 0.001` from 3 samples | §8.2 recomputes the bound from `(x, n, alpha)` and rejects a mismatch |
| T7 | authors the readiness decision | set `passed: true` with `decision: 'reject'` | §6.3 mapping |
| T8 | authors the readiness decision | attest a different candidate's decision | §9.2 candidate id + candidate ref + canonical render hash binding |
| T9 | holds a session for principal B | replay principal A's attestation | §9.4 three-way equality |
| T10 | holds a valid old attestation | reuse it days later | §9.5 age + ordering |
| T11 | controls the candidate's snapshot bytes | serve a snapshot different from the one placement froze | A2 hash re-verification + A8 `postPlacementSnapshotHash` and per-root subtree hash equality |
| T12 | controls the operation stream | mutate a pre-existing target node | A6 id-closure check |
| T13 | controls the candidate subtree | replace editable content with one flattened image | A14 |
| T14 | controls artifact sizes | exhaust memory with a huge artifact | every read is bounded by an explicit byte limit checked against `ref.byteLength` before the read; the ephemeral workspace is disposed in `finally` |
| T15 | observes error messages | probe for artifact existence across owners | §11.3 — public errors are stable and generic; artifact ids and cross-owner metadata are logged, never returned |

### 11.3 Information control

Public error messages are drawn from a fixed set and never embed an artifact id, another owner's
identifier, a hash, or a node id. Detailed findings — which *do* carry node ids, because they are
the candidate's own — are returned only inside the qualification report to the authenticated owner
of that candidate, and are logged with the request logger. `QualificationFindingV1.message` is
bounded and must not contain a `sha256:` digest or an artifact id; a schema refinement enforces it.

---

## 12. Bounded-authority notes — what F0 honestly cannot prove

Each note names the exact missing evidence and the phase that supplies it. None is a permissive
default: each is either a narrowed applicability or a fail-closed rejection.

| # | Clause | F0 state | Missing evidence |
|---|---|---|---|
| BA-1 | §17.1 "declared capability profile is valid" | the snapshot/resource codecs' closed enumerations *are* the effective capability bound in F0; there is no `CandidateCapabilityProfileV1` on the candidate view | the profile contract and its render-core parity fixtures (EXT-2 / §25.1) |
| BA-2 | §17.1 "cumulative replay including placement produces the exact qualified snapshot" | P5 proves canonical hash closure (`postPlacementSnapshotHash`) **and** per-root subtree hash equality by hydrating the qualified snapshot; it does not re-execute the operation stream against the frozen target, whose bytes are not members of the candidate graph | a `frozen-target-snapshot` artifact ref on the candidate, or a P3-owned replay attestation P5 may re-verify |
| BA-3 | §17.1 / §17.4 fallback and terminal accounting | P5 **defines** the strict `decision-manifest` payload (§5.5); producers must satisfy it | nothing — this note records that P5 authored a contract for an artifact kind P3 left opaque |
| BA-4 | §17.1 "navigation/state references resolve" | no navigation contract exists; A9 degrades to requiring the manifest's `gates: 'ok'` for deterministic required screen-or-state requirements | the F1 navigation/state contract |
| BA-5 | §17.2 target size | detector implemented, applicability empty, diagnostic-only | an interactive-role annotation on native nodes, plus the five §2.2 exceptions |
| BA-6 | §17.1 "canonical render completes without an unsupported critical capability" | P5 proves the render artifact exists, hash-matches, and is a valid non-empty PNG, and that the manifest reports `render: 'ok'` | a P3 render-report artifact enumerating attempted-but-unsupported capabilities |
| BA-7 | §17.3 `repair` path | F0 admits only `decision: 'ship'` | P7 (bounded source repair) and the repaired-candidate decision chain |
| BA-8 | §17.2 calibrated Tier B | 13 checks block on `deductive-exact` certificates; 4 remain diagnostic for want of a labelled corpus | a lineage-disjoint labelled corpus per detector, then a `sampled-clopper-pearson` certificate — the verifier already exists and is tested |

BA-8 is the direct answer to the plan map's open item 2 for P5's half: F0 does ship a **non-vacuous
calibrated blocking subset** (§27:5063), and it does so without inventing a corpus, because the
thirteen blocking detectors decide properties of frozen artifacts rather than estimating them.

---

## 13. Required proof

P5 is complete only when all of the following hold.

**Contracts and derived state**

- every contract rejects unknown keys, over-long strings, oversized arrays, non-finite numbers, and
  malformed digests;
- `policyHash` is recomputed and a claimed-but-wrong hash is rejected;
- the §6.1/§6.2/§6.3 mappings are covered exhaustively, including every contradictory combination;
- a property test asserts the derived-state validator is total over the generated contract space and
  that recompute-then-compare is idempotent.

**Tier A**

- one adversarial test per invariant A1–A14 that constructs an artifact violating exactly that
  invariant and asserts exactly that finding code;
- the runner is total: a candidate violating three invariants reports three findings;
- A2 catches an artifact whose bytes do not hash to its ref;
- A6 catches an operation touching a pre-existing id;
- A8 catches a snapshot whose root subtree hash differs from its placement binding;
- no second parser/interpreter is introduced — an architecture guard asserts P5 imports the shared
  `@repo/workspace` / `@repo/engine/serialization` entry points and defines no local snapshot or
  operation parser.

**Tier B and calibration**

- `clopperPearsonUpperBound` matches the closed form at `x = 0` for a table of `(n, alpha)`, is
  monotone in `x` and `n` (property tests), returns `1` at `x = n`, and rejects out-of-range input;
- a certificate whose claimed bound differs from the recomputed one is rejected;
- a `block` check whose registry entry has `calibration: null` is demoted to diagnostic, still runs,
  and still emits a `major` finding;
- a policy naming an unknown `checkId@detectorVersion` is rejected;
- each of the 13 blocking detectors has an adversarial fixture corpus asserting zero false positives
  on its declared applicability boundary, and the corpus hash matches its certificate;
- the contrast detector matches WCAG's worked values: black-on-white is `21:1`, `#767676`-on-white
  is `≥ 4.5:1`, `#777777`-on-white is `< 4.5:1`, and it returns *not applicable* through a gradient,
  image, translucent, or blended background chain.

**Floor**

- every §9.1 floor kind is handled, with `calibrated-proxy` and `not-evaluated` rejected;
- decision-hash, candidate-ref, candidate-id, and canonical-render binding failures each rejected;
- three-way principal equality, and each of the five §9.5 timing rules, rejected independently;
- `decision: 'repair'` rejected in F0 with its own code.

**Integration and wiring**

- the production module registers the real authority, and an architecture test asserts the
  production composition contains **no** `createUnavailableCandidateQualificationAuthority`
  registration and no default-pass adapter;
- an end-to-end test drives P4c's accept path against the production P5 adapter with a real
  candidate graph and proves a capability is issued only when Tier A, Tier B, and the floor all pass;
- P4c's existing suites stay green with the widened port;
- full server tests, `check-types`, `lint --max-warnings 0`, production build, and OpenAPI export
  pass; `git diff --check` is clean.

Passing unit suites alone does not close P5. The `IMPLEMENTED` → `COMPLETE / CLEAN` transition
happens in P4c Task 7, when the conformance suite runs against this production adapter and proves
the production composition registers no fake or default-pass authority.
