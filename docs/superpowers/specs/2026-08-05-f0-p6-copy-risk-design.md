# F0 P6 Copy-Risk Substrate — Design

**Status:** accepted for autonomous execution on 2026-08-05

**Parent architecture:** `2026-07-25-frontier-design-generation-architecture-design.md` §11.4,
§17.3, §23.5, §27 Phase F0

**Predecessors:** P5 `IMPLEMENTED`; P4a/P4b `COMPLETE / CLEAN`; P4c Tasks 1–6 `COMPLETE`

**Plan:** `docs/superpowers/plans/2026-08-05-f0-p6-copy-risk.md`

---

## 1. Decision and scope

P6 is the server-owned **copy-risk authority**: the only component allowed to decide whether a
candidate's provenance and similarity evidence permits a commit. P4c consumes it through the
existing `CopyRiskAuthorityPort` and refuses to issue a commit capability without it.

P6 owns the ten §23.5 contract families, the set-exact evidence validator, the derived-outcome
recomputation, the two-blinded-reviewer override verifier, and the production adapter behind P4c's
port.

P6 does **not** own: feature extraction, retrieval, precedent curation, qualification (P5), commit
orchestration (P4c), or workspace mutation (P4b).

### 1.1 The one non-negotiable rule, restated for provenance

§23.5: "The validator recomputes metric thresholds, `exceeded` flags, source outcomes, and family
outcomes from the exact policy; transported booleans are not trusted." And: "A literal
self-declaration of independence is insufficient."

Everything P6 can derive, it derives. Everything it cannot derive in F0 is named in §9 as a
bounded-authority note and **fails closed**, never defaults open.

---

## 2. What F0 can and cannot honestly decide

This is the load-bearing section. §23.5 describes a fully calibrated similarity system; F0 has no
feature extractors and no curated precedent corpus (the plan map's open item 2). Rather than fake
either, P6 splits the contract into the part that is decidable from frozen artifacts and the part
that needs evidence F0 does not have.

**Fully decidable in F0** — implemented, enforced, tested:

- every contract's shape, bounds, and canonical hashes;
- **set-exactness**: the governed-source set, one-result-per-source, and the family partition;
- **derived outcomes**: `exceeded` from `(score, threshold)`, source outcome from its metrics,
  family outcome from its members — all recomputed from the exact policy;
- cross-artifact binding: same policy, context, candidate-render, and rights-manifest refs
  everywhere, all owner-scoped;
- `not-applicable` eligibility: an empty governed-source set, proven rather than asserted;
- the complete two-blinded-reviewer override chain, including forbidden-set equality;
- fail-closed behavior for `blocked`, `abstained`, staleness, and missing evidence.

**Not decidable in F0** — fails closed with a typed error naming the missing evidence:

- the similarity **scores** themselves. P6 recomputes `exceeded` from a transported score, but it
  cannot recompute the score without the structure/visual/content feature extractors (BA-1);
- therefore an **automated `safe`** — a `safe` decision with no override, resting on the automated
  similarity path over a non-empty governed-source set — requires a calibrated precedent modality
  that F0 does not have. It is rejected (BA-2).

### 2.1 The two eligible F0 paths

| Decision | F0 eligibility |
|---|---|
| `not-applicable` with a proven-empty governed-source set | **eligible** — nothing was governed, so nothing could be copied |
| `safe` with a verified two-blinded-reviewer override | **eligible** — humans in the loop, exactly as `human-attested` bridges P5's floor before B0 |
| `safe` with no override over a non-empty governed-source set | rejected: `copy-risk-calibration-unavailable` |
| `blocked`, `abstained` | rejected, and may not carry an override (§23.5) |

The override path is the direct structural parallel to P5's `human-attested` floor, and the spec
blesses that pattern for exactly this situation: a human decides while the machine is uncalibrated.
This gives F0 two honest routes to a committable candidate — and the exit journey uses the first,
since a synthetic candidate has no precedents.

---

## 3. Placement

Server-private, mirroring P5's shape.

```text
apps/server/src/
├── contracts/
│   ├── shared/boundedParse.ts        MOVED here from frontier-qualification — two consumers now
│   └── frontier-copy-risk/
│       ├── index.ts                  barrel
│       ├── policy.ts                 CopyRiskPolicyV1 (+ derived policyHash)
│       ├── rights-manifest.ts        CopyRiskRightsManifestV1
│       ├── source-evidence.ts        CopyRiskSourceEvidenceV1
│       ├── results.ts                CopyRiskSourceResultV1 + CopyRiskFamilyResultV1
│       ├── review.ts                 CopyRiskReviewAssignmentV1 + CopyRiskReviewerAttestationV1
│       ├── evidence.ts               CopyRiskEvidenceV1
│       └── decision.ts               CopyRiskDecisionV1
└── features/frontier-copy-risk/
    ├── frontier-copy-risk.module.ts
    ├── domain/
    │   ├── frontier-copy-risk.errors.ts
    │   ├── evidenceResolution.ts     bounded, hash-verified, strictly parsed graph
    │   ├── setExactness.ts           governed-source set, per-source results, family partition
    │   ├── derivedOutcomes.ts        exceeded / source outcome / family outcome recomputation
    │   ├── override.ts               two-blinded-reviewer verification
    │   ├── eligibility.ts            which outcomes F0 admits, and why
    │   └── ports/signature-verifier.port.ts
    ├── application/authorize-candidate-copy-risk.ts
    └── adapters/outbound/
        ├── copy-risk-authority.adapter.ts       implements P4c's port
        └── hmac-signature-verifier.adapter.ts   service signatures over the server secret
```

`bounded-parse` moves to `contracts/shared/` because P6 is its genuine second consumer. That is
reuse-down, not a bridge: the module never depended on qualification in the first place.

---

## 4. Port change

`CopyRiskAuthorityInput` gains exactly one field:

```ts
readonly forbiddenPrincipalIds: readonly string[]
```

§23.5 requires the validator to "rederive the forbidden set from the signed run branch and rater
assignments and require set equality rather than trusting the assignment payload". The run branch
lives in the event stream, which P6 cannot read — P4c can, and already holds the projection and the
authenticated principal. So the **derivation** lives where the data is and P6 **enforces equality**,
which is exactly what the clause protects against.

P6 otherwise resolves and re-verifies everything itself from `(decisionRef, policyRef, contextRef,
candidateRef, canonicalRenderRef, reader)`, ignoring the already-parsed `decision` and `policy`
payloads P4c passes. Same independence rule as P5: a defect in the orchestration layer's parsing
must not become a copy-risk pass.

The result is unchanged: `{ decisionHash, policyRef, outcome: 'safe' | 'not-applicable' }`.

---

## 5. Contracts

All ten §23.5 families, made strict and bounded, with two derivations added:

- **`CopyRiskPolicyV1.policyHash` is derived**, exactly as P5's discipline policy: it equals
  `hashCanonicalJsonValue(policy_without_hash)`, is recomputed on parse, and a claimed-but-wrong
  hash is rejected. Two byte-different policies can never share an identity.
- **`CopyRiskDecisionV1` keeps its discriminated shape.** `not-applicable` and `blocked`/`abstained`
  carry `override: null` structurally; only `safe` may carry the two-reviewer override, and the
  override's `unanimousSafe` is the literal `true`.

`mediumThresholds: Readonly<Record<string, number>>` is keyed by **medium**, one threshold per
medium applied to all three dimensions — the literal reading of the field name and its flat numeric
type. A per-dimension refinement would be a policy-schema change, recorded here so the choice is
visible rather than assumed.

---

## 6. Set-exact evidence validation

§23.5 is explicit that this is set-exact, not count-based. The validator enforces, in order:

1. **Governed-source set equality.** `evidence.sourceEvidenceRefs`, as a set of artifact identities,
   equals the complete set derived from the bound rights manifest's `governedSources`. No omission,
   no extra, no duplicate.
2. **Rights match.** Each resolved source-evidence payload matches exactly one `governedSources`
   entry by `sourceEvidenceId`, `sourceFamilyId`, and `authorizedMaterialRefs` (as a set), and that
   entry's `permittedForSimilarityEvaluation` is `true`.
3. **One result per source.** `perSourceResultRefs` has exactly one member per source ref, matched
   by the result's own `sourceEvidenceRef`. No source without a result, no result without a source,
   no two results for one source.
4. **Exact disjoint family partition.** Every family result's `memberSourceRefs` are non-empty,
   pairwise disjoint across families, and their union equals the source set exactly; the same holds
   for `memberResultRefs`; every member's `sourceFamilyId` equals the family's; no unknown source,
   no empty family, no family-id mismatch.
5. **Uniform binding.** Every source and family result carries the same `policyRef`, `contextRef`,
   and `candidateRenderRef` as the evidence artifact, and all are owner-scoped to the principal.
6. **`not-applicable` emptiness.** All three sets — sources, per-source results, family results —
   are empty, and the evidence binds the candidate's exact context revision and rights-manifest ref.

Each rule has its own error code and its own adversarial test.

---

## 7. Derived outcomes

Recomputed from the exact policy, never read from the artifact:

| Derived value | Rule |
|---|---|
| `metric.threshold` | equals `policy.mediumThresholds[task.medium]` for every dimension |
| `metric.exceeded` | equals `metric.score > metric.threshold` |
| dimensions present | exactly one metric per `'structure' \| 'visual' \| 'content'`, no duplicates |
| `sourceResult.outcome` | `'blocked'` iff any metric exceeded; otherwise `'safe'`. A transported `'abstained'` is honored only when the evidence itself is incomplete (§8) and never manufactured |
| `familyResult.outcome` | `'blocked'` if any member is blocked; `'abstained'` if any member abstained and none is blocked; otherwise `'safe'` |
| `familyResult.aggregationVersion` | equals `policy.sourceFamilyAggregationVersion` |
| decision `outcome` | `'blocked'` if any family blocked; `'abstained'` if any abstained; `'safe'` only when every family is safe; `'not-applicable'` only under §6.6 |

Splitting one precedent into several evidence objects therefore cannot dilute similarity: the family
aggregation is recomputed, and the partition is exact.

---

## 8. The two-blinded-reviewer override

An override is verified, not accepted. All of the following must hold:

1. the decision's `outcome` is `safe` and `override` is present with `unanimousSafe: true`;
2. the policy's `overridePolicy.kind` is `'two-blinded-reviewers'`;
3. exactly **two** attestation refs, distinct as artifact identities, and **both present in
   `evidence.reviewerAttestationRefs`** — an override cannot name evidence the evidence artifact
   does not carry;
4. each attestation resolves, hash-verifies, and parses; its `candidateRenderRef` equals the
   candidate's canonical render;
5. each attestation's `decision` is `'safe'`;
6. the two `reviewerPrincipalId` values are **distinct**;
7. each attestation's `assignmentRef` resolves to a server-authored assignment for the exact
   `candidateId` and `contextRef`, whose `reviewerPrincipalId` equals the attestation's;
8. each assignment's `forbiddenPrincipalIds`, as a set, **equals** the authoritative set P4c derived
   (§4) — not a superset, not a self-declared list;
9. neither reviewer appears in that forbidden set;
10. both the assignment's and the attestation's `signature` verify against their
    `signedPayloadHash`, and that hash equals the canonical hash of the payload without its
    signature fields.

A failure at any step is a typed rejection naming the step, never a downgrade to a non-override
`safe`.

---

## 9. Bounded-authority notes

| # | Clause | F0 state | Missing evidence |
|---|---|---|---|
| BA-1 | §23.5 similarity metrics | `exceeded`, source outcomes, and family outcomes are all recomputed; the `score` itself is a transported arithmetic input because F0 has no structure/visual/content feature extractors | the three feature extractors and their pinned versions |
| BA-2 | §23.5 calibrated precedent modality | a non-override `safe` over a non-empty governed-source set is REJECTED; `calibrationSetHash`/`holdoutSetHash`/`maximumFalseNegativeRateForOverClosePairs` are carried, shape-checked, and bound, but no corpus exists to satisfy them | a family-disjoint labelled precedent corpus, then a `sampled-clopper-pearson` certificate through P5's existing verifier |
| BA-3 | §23.5 signed reviewer attestations | both assignment and attestation are **service**-signed over the server secret; the reviewer's identity is bound through the authenticated session, exactly as P5's `human-attested` floor binds its attester | reviewer-held signing keys and a key registry |
| BA-4 | §23.5 forbidden-set rederivation | F0's run event stream records no per-branch generator, retrieval-operator, or rater principal, so the authoritative set is `{ run owner, accepting principal }` | per-branch principal and rater-assignment records in the run event stream |
| BA-5 | §23.5 tombstone propagation SLO | tombstone refs are carried and a decision naming a tombstoned source is rejected; propagation through retrieval indexes, cached bundles, and derived embeddings is not P6's to enforce | the retrieval and embedding subsystems |

BA-2 is the honest answer to the plan map's open item 2 for P6: the substrate and all deterministic
conformance machinery ship, the corpus-dependent modality stays closed, and the exact evidence that
would open it is named. The verifier that would consume that evidence already exists and is tested,
in P5's `domain/calibration/`.

---

## 10. Threat model

| # | Attack | Defence |
|---|---|---|
| T1 | omit an inconvenient source from the evidence set | §6.1 governed-source set equality against the rights manifest |
| T2 | split one precedent across several evidence objects to dilute similarity | §6.4 exact family partition + §7 family aggregation recomputed |
| T3 | report `exceeded: false` on a score above threshold | §7 recomputation |
| T4 | claim a threshold the policy does not set | §7 threshold equality against `mediumThresholds` |
| T5 | swap in a laxer policy | derived `policyHash` + P4c's binding of the policy ref to the candidate's qualification binding |
| T6 | author an override as the generator or the committer | §8.8 forbidden-set equality with the authoritative set + §8.9 membership check |
| T7 | use one reviewer twice | §8.6 distinct principals + §8.3 distinct attestation identities |
| T8 | forge an assignment declaring a conveniently small forbidden set | §8.8 requires SET EQUALITY with P4c's derivation, not a subset relation |
| T9 | attach an attestation the evidence artifact does not carry | §8.3 membership in `evidence.reviewerAttestationRefs` |
| T10 | reuse an attestation for another candidate or render | §8.4 + §8.7 exact candidate/context/render binding |
| T11 | commit `blocked` or `abstained` with an override | contract shape forbids `override` on those outcomes; eligibility rejects them anyway |
| T12 | claim `not-applicable` while sources exist | §6.6 emptiness proven against the rights manifest, not asserted |

---

## 11. Required proof

- every contract rejects unknown keys, oversized collections, malformed digests, and a
  claimed-but-wrong `policyHash`;
- one adversarial test per §6 rule and per §7 derived value;
- one adversarial test per §8 override step;
- `not-applicable` accepted only with a proven-empty governed-source set;
- non-override `safe` over a non-empty source set rejected with the calibration error;
- `blocked` and `abstained` rejected, and rejected again when they carry an override;
- the production module registers the real authority and an architecture guard asserts
  `createUnavailableCopyRiskAuthority` is absent from production composition;
- P4c's existing suites stay green with the widened input;
- full server test, `check-types`, `lint --max-warnings 0`, build, and OpenAPI export pass.

P6 closes as `IMPLEMENTED`. Its `COMPLETE / CLEAN` transition happens in P4c Task 7, together with
P5's.
