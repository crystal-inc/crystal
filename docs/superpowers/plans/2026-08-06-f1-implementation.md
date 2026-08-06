# F1 — implementation plan

**Date:** 2026-08-06
**Design:** `docs/superpowers/specs/2026-08-06-f1-authoring-representation-design.md`

Covers only F1's **unblocked** half — the design's execution steps 1–5 and 7. Steps 6, 8 and 9 need
provider credits and a rater panel and are not planned here.

## Status: the unblocked half is COMPLETE

All three rounds landed. Server suite at completion: **1367 passing, 4 skipped, no type errors,
lint clean at `--max-warnings 0`**. What remains of F1 needs provider credits (A0's run) and a rater
panel (A1/A2), neither of which code can supply.

| Task | Commit |
| --- | --- |
| T1 bound registry + capability profile | `e7bee8c` |
| T2/T3/T4 program, direction, language, assignment | `20099fb` |
| T5 compiler | `f212fd7` |
| T6/T7 A0 harness + A1/A2 preregistration | `d49086d` |

### Round 4 — what A0 actually needed

The design said A0 waited only on credits. That was wrong, and only checking found it:
`A0AttemptPort` existed as an interface with no implementation, `frontier-authoring` had no adapters
at all, and P7 had no deterministic normalizer for `design-program-v1`. A0 could not have run with a
full wallet.

| Task | Commit |
| --- | --- |
| T9 attempt adapter, observed accounting, calibration corpus | `6453e26` |
| T8 deterministic normalizer + bounded model patch | `83fee7a` |
| repair-sequence correction | `079cb53` |

**A0 is now runnable on a subscription key.** The allowance is token-denominated, provider accounting
is derived from real responses rather than configured, and cost records as `unknown` — never `0`.

### The defect the round surfaced

§10.6a specifies repair as "deterministic normalization **followed by** at most one bounded model
patch", and P7's artifact carries three refs to express exactly that sequence. But
`validateRepairArtifact` forced the patch's base to be the RAW input, making the sequence
unrepresentable — with no rationale comment, and covered only as a table row. Two consequences:
A0's cell 3 was "normalization OR patch" rather than §25.2's "normalization PLUS patch", so the study
would have compared something other than what it claimed; and a fenced payload with a deeper fault
could never reach the model patch, losing a whole class of recoverable source.

Fixed: the patch base is now whatever the artifact's own chain names — the normalized source when one
exists, the input otherwise. The rule's real purpose is preserved and now stated: the base must be a
source THIS ARTIFACT names. Every hash equality P7 states was re-verified against the new flow and
none was loosened.

### What the rounds found that the design did not anticipate

**Three independent analyses converged on the same undeclarable set.** `FEATURE_EVIDENCE` marked
`component-instance`, `native-fragment` and `responsive-variants` `unfixtured` on render-parity
grounds; the compiler independently refused the same three as *not expressible* in the closed
`CandidateOperation` set, with a construction argument (`createInstance` inserts at the document root
and takes the default variant, so a nested instance with variant properties cannot be said). Two
different questions, one answer — good evidence the V1 profile is drawn in the right place.

**P7's repair artifact accounts only for the repair stage**, which is free by construction on a
`disabled` cell — so an A0 ceiling debited from the artifact alone would never be reached. The
attempt record therefore carries realization usage from the port and reports TOTALS, with any
unmeasured half making the total absent rather than smaller.

**The MVE fixture demonstrated the bug it was written to encode.** §25.0 demotes
`native-dsl-v1-control` "to diagnostic", which is not dropping it; the manifest's two-state model
recorded the demoted control as an untested hypothesis, stating something false about work that was
done. Fixed with a third state whose abuse is closed by requiring a positive assignment count — a
cell with no data has no diagnostic reading, so it is a drop.

## Done

- **T1 — bound registry + capability profile.** `e7bee8c`. 43 bound keys derived from
  `NATIVE_SCENE_SNAPSHOT_LIMITS`, widening refused at parse time, feature→evidence map with four
  features marked `unfixtured` and therefore undeclarable by a V1 profile.

## Rounds

Tasks inside a round are independent and run in parallel. Nothing commits inside a round — a
recorded hazard is that parallel committing agents corrupt each other's history — so each round ends
with a single serialized commit and a full-suite verification.

### Round 1

- **T2 — `DesignProgramV1` node tree** (§10.5). The seven node kinds, screens, viewports, responsive
  variants, declared states, decision records. Bounded parse enforcing the T1 registry: every count
  and scalar in the tree is checked against `resolveCandidateBounds(profile.tightenedBounds)`, not
  against ad-hoc literals.
- **T3 — `DirectionHypothesisV1` + `DesignLanguageContractV1`** (§10.3, §10.4). Including the
  generated-token union, typography/spacing/radius/elevation/imagery/component-usage rules, and the
  `expectedDisciplinePolicyHash` field the compiler will bind against.
- **T4 — closed server-owned assignment** (§27 bullet 3). Server-decided, append-only, immutable.
  Binds the **measured** provider model identity alongside the requested one and refuses to open a
  scored run when they disagree. Blinding: nothing on the rating path may read the arm.

### Round 2

- **T5 — the compiler** (§10.6). `DesignProgramV1` → `readonly CandidateOperation[]` +
  `DesignProgramSourceMapV1` + diagnostics. Single discipline-policy authority from the context
  bundle, structurally unable to accept another. Aesthetic neutrality proven by exact accounting:
  every emitted node, paint, effect and run traces to a source node.

### Round 3

- **T6 — A0 harness** (§25.2). Three recovery policies per representation, equal cost and deadline,
  the eight measures. Security / authorization / unsupported-capability / copy-risk / design-policy
  failures never repairable. The frozen policy is an artifact with a hash A1 binds.
- **T7 — A1/A2 harness + preregistration.** Frozen allowance per cell, `Y[t,s,m,r]` derived from a
  hash-bound `ProfessionalReadinessDecisionV1`, terminal outcomes retained, MVE tier recorded as a
  required field, dropped fourth arm recorded as an untested hypothesis.

## Two integration findings for Round 3, verified 2026-08-06

**P7's policy modes are A0's three cells, exactly.** `disabled` / `deterministic-only` /
`deterministic-plus-one-model-patch` map 1:1 onto A0's "terminal rejection then fresh realization" /
"deterministic normalization only" / "normalization plus at most one bounded patch". T6 selects and
freezes among policies that already exist rather than defining new ones, and P7's seven-path artifact
discriminant is where A0's per-attempt measures (first-pass validity, recovered validity, changed
bytes, invalid repair) are read from.

**A0's cost control has no home yet.** §25.2 requires "equal maximum cost and deadline" per cell, but
F0's branch reservation ledger is denominated in USD only (`reservedCostUsd`). On a metered provider
that is fine. On a subscription arm — which is what both currently available keys are — there are no
dollars to reserve, and the honest equal-allowance control is a TOKEN ceiling. T6 must either
require a metered provider or add a token-denominated reservation; it must not silently compare
cells under an unenforced allowance.

## Open defect, verified 2026-08-06 — the compiler's image handle is unvalidated

`resolveDesignValues.ts` emits `{ type: 'image', imageHash: material.nativeHandle }` directly, and no
compiler test passes the compiled result through `parseNativeSceneSnapshot`. The codec requires a
40-character lowercase hex hash; the shared `_compilerFixtures.IMAGE_MATERIAL.nativeHandle` is
`'image-hero'`, which is not one.

So a candidate carrying an image fill would compile cleanly and fail at MATERIALIZATION — after the
provider was already paid for it. That is the exact failure the bound registry was derived from
engine limits to prevent, reappearing as a handle-format problem rather than a size one.

Two fixes, both owed:
1. the compiler validates a material's `nativeHandle` against the codec's handle grammar before
   emitting it, and reports a diagnostic rather than a materialization-time surprise;
2. at least one compiler test pushes emitted operations through the snapshot codec, so "the compiler
   accepted it" stops being weaker than "the engine can hold it".

Found by the `native-dsl-v1-control` arm while building legal fixtures for itself.

## Rules for every task

- Contracts land in `apps/server/src/contracts/frontier-authoring/`, features in
  `apps/server/src/features/frontier-authoring/`. Server-private, never the public package.
- Follow F0's conventions: `parseBoundedArtifact` for untrusted input, derived hashes via
  `hashCanonicalJsonValue`, errors as named classes, `superRefine` for structural cross-field rules.
- Tests colocate under `apps/server/__tests__/features/frontier-authoring/`.
- **No git operations.** No `git add`, `git commit`, `git reset`, `git checkout`.
- Verify with `pnpm --filter server test`, `check-types`, `lint` before reporting.
