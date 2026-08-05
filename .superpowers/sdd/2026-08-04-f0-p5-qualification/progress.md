# P5 Qualification Substrate — Progress

## Status

`IN PROGRESS` — Tasks 1–3 complete and committed; Task 4 next.

## Accepted basis

- Design: `docs/superpowers/specs/2026-08-04-f0-p5-qualification-design.md`
- Plan: `docs/superpowers/plans/2026-08-04-f0-p5-qualification.md`
- Predecessors: P2 `COMPLETE`; P3a/P3b Tasks 1–9 `COMPLETE`; P4a/P4b `COMPLETE / CLEAN`;
  P4c Tasks 1–6 `COMPLETE`, Task 7 gated on this work.

## Current task

- Task 4 — evidence resolution: bounded, hash-verified, strictly parsed artifact graph (TDD).

## Scope guard

- `.private/glaze-ai` and the complete uncommitted Task 10 / EXT-2 exact-PNG set are unrelated and
  must remain untouched and unstaged.
- P5 implementation lives in `.private/glaze-server`; only the private-repository pointer and these
  P5 evidence documents may change in the parent worktree.
- No GUI/mouse/keyboard automation. CLI, in-process Fastify injection, and headless runners only.

## Research record

- WCAG 2.2 SC 1.4.3 — 4.5:1 normal, 3:1 large scale ("18 point or 14 point bold"); relative
  luminance `L = 0.2126 R + 0.7152 G + 0.0722 B` with the sRGB linearization threshold **`0.04045`**
  (WCAG 2.1/2.2, not WCAG 2.0's `0.03928`), divisor `12.92`, offset `0.055`, divisor `1.055`,
  exponent `2.4`; contrast ratio `(L1 + 0.05) / (L2 + 0.05)` with `L1` the lighter.
  Sources: `https://www.w3.org/TR/WCAG22/`,
  `https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html`.
- WCAG 2.2 SC 2.5.8 — 24×24 CSS px with five verbatim exceptions (Spacing, Equivalent, Inline, User
  Agent Control, Essential); the Spacing exception is the 24 CSS px diameter circle centred on each
  undersized target's bounding box, non-intersecting with another target or another undersized
  target's circle. A static native snapshot carries no interactive-role annotation, so the F0
  detector ships diagnostic-only with an empty applicability set.
  Source: `https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html`.
- WebAuthn Level 3 — user presence, user verification, and consent are distinct; an authenticated
  session is not a fresh human action. P5's complementary obligation is three-way principal equality
  between the floor's attester, the verified attended interaction, and the authenticated request
  principal. Source: `https://www.w3.org/TR/webauthn-3/`.
- NIST exact binomial limits — the one-sided upper `100(1−α)%` limit solves
  `BINCDF(x; p_u, n) = α`. `BINCDF` is strictly decreasing in `p`, so the limit is computable by
  deterministic bisection with no inverse-beta or F-quantile dependency. A raw observed rate is
  never promoted to a calibration bound. Sources:
  `https://www.itl.nist.gov/div898/software/dataplot/refman1/auxillar/propconf.htm`,
  `https://itl.nist.gov/div898/software/dataplot/refman2/auxillar/exacbici.htm`.
- NIST AI RMF 1.0 — a measurement claim must name its method, data, and validity bound; the
  calibration certificate contract carries all three.
  Source: `https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.100-1.pdf`.

## Design decisions taken during research

1. **`CandidateQualificationResultV1.policyHash === DesignDisciplinePolicyV1.policyHash`.** The spec
   names one policy in qualification scope and §17.2's blocking rules *are* that policy's `checks`
   with `action: 'block'`. No second "qualification policy" artifact is invented.
2. **Handover gap 1 resolved without loosening P4c.** P4c's commit view keeps its deliberately loose
   `z.unknown()` finding arrays (structural bounding only); P5 re-parses the same object with the
   strict `CandidateQualificationResultV1` schema. Two layers, two questions.
3. **Handover gap 2 resolved by two identifier fields, not by transported verdicts.** The port gains
   `taskRef` and `contextRef` — the same shape `CopyRiskAuthorityInput` already carries — and P5
   resolves, hash-verifies, and strictly parses every other artifact itself. It consumes no object
   P4c parsed.
4. **Handover gap 3 resolved: P5 owns a strict `decision-manifest` payload contract**
   (`CandidateDecisionManifestV1`). An open manifest would make §17.1's unhandled-fallback invariant
   vacuous.
5. **Handover gap 5 resolved by an `effectiveAction` derivation.** A policy check blocks only when
   its registry entry carries a calibration certificate whose one-sided upper bound satisfies the
   policy's `maximumFalsePositiveRate`; otherwise it is demoted to diagnostic but still runs. A
   policy naming an unknown detector is a hard rejection, never a skip.
6. **Handover gap 6 honored: `calibrated-proxy` stays unavailable.** No B0 holdout exists, so the
   floor kind is rejected outright rather than fabricated. F0's path is `human-attested` only.
7. **F0 ships a non-vacuous calibrated blocking subset without inventing a corpus.** Thirteen
   detectors carry `deductive-exact` certificates — they decide properties of frozen artifacts
   rather than estimating them, with applicability narrowed until the property is decidable. Four
   detectors that genuinely need a labelled corpus remain diagnostic. The
   `sampled-clopper-pearson` verifier is fully implemented and tested so the moment a corpus exists
   the promotion is a data change, not a code change.

## Bounded-authority notes

Eight clauses F0 cannot fully prove are recorded in design §12 (BA-1 … BA-8), each naming the exact
missing evidence and the phase that supplies it. None is a permissive default: each is a narrowed
applicability or a fail-closed rejection.

## Verification log

- Task 1 red: `@/contracts/frontier-qualification` did not exist, so both contract suites failed to
  collect. A second causal red followed once the modules existed: zod v3 rejects a `ZodEffects`
  branch inside `z.discriminatedUnion`, so the calibration certificate's cross-field rule had to
  move onto the union rather than onto one member.
- Task 1 green, private server commit `6151964`:
  - eight strict, bounded, deep-frozen contracts (discipline policy, finding, qualification result +
    absolute floor, professional readiness decision, decision manifest, generation requirement,
    detector calibration certificate) plus their shared bounded-clone entry point;
  - `DesignDisciplinePolicyV1.policyHash` is DERIVED and verified by `superRefine`, so a policy
    claiming a hash it does not have — or a body edited under a previously valid hash — is rejected;
  - finding messages are refused when they embed an artifact digest (information control);
  - typed tier findings replace P4c's deliberately loose `unknown[]` without loosening P4c;
  - the strict `decision-manifest` payload P5 owns (handover gap 3) with closed fallback stages and
    exhaustive terminal accounting.
- Task 1 targeted: 48/48 tests pass.
- Full server after Task 1: 90 files, 700 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
- Task 2 red: `@/features/frontier-qualification/domain/derived-state` did not exist, so both the
  unit suite and the property suite failed to collect.
- Task 2 green, private server commit `1db1637`:
  - three total classifiers (`recomputeTierAState`, `recomputeTierBState`,
    `recomputeReadinessDecisionState`) that return every violation rather than the first, plus
    `assertDerivedState` as the single throwing edge;
  - Tier B's `passed` conjunct for "every applicable blocking detector passed" comes from the
    RUNNER's own outcomes, never from the transported findings, so omitting a finding cannot buy a
    pass;
  - the §17.3 readiness mapping in full: `initialDisplayReady` derived from ship + initialReady +
    anchor non-inferiority, reject/abstain forced to fail every readiness boolean, a ship decision
    forbidden from carrying repair evidence, an estimated-but-unexecuted repair barred from passing,
    a repair decision barred from making the unrepaired parent display ready, and an unknown anchor
    result barred from passing;
  - nine feature error classes with stable codes and generic public messages;
  - the thrown message names fields and rules only — a property test asserts no violation detail
    ever carries a digest.
- Task 2 targeted: 33/33 tests pass (28 unit + 5 property).
- Full server after Task 2: 92 files, 733 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
- Task 3 red: neither `calibration/clopperPearson` nor `calibration/certificate` existed, so all
  three calibration suites failed to collect.
- Task 3 green, private server commit `e433a18`:
  - the exact one-sided Clopper–Pearson upper limit solved by deterministic bisection on NIST's
    defining equation `BINCDF(x; p_u, n) = alpha` — no inverse-beta, no F-quantile, no dependency,
    so the number that lets a detector reject a candidate is auditable line by line;
  - log-space binomial pmf with a Lanczos log-gamma and log-sum-exp accumulation; the cheaper tail
    is summed, so a realistic small failure count costs `x + 1` terms rather than `n`;
  - a sample outside the exact-bound domain is REJECTED, never approximated;
  - `certificateSatisfies` recomputes the claimed bound and rejects a certificate that cannot
    reproduce its own number — the raw observed rate is systematically below the one-sided limit and
    is explicitly proven insufficient by a test;
  - `effectiveAction` is the only way a check acquires blocking authority: `block` in the policy plus
    a satisfying certificate. No certificate, a mismatched one, or one whose bound exceeds the
    policy limit all demote to diagnostic — the detector still runs and still reports.
- Task 3 targeted: 23/23 tests pass (18 unit + 5 property).
  Closed-form oracle `x = 0 ⇒ p_u = 1 − alpha^(1/n)` reproduced to 12 decimals across
  `n ∈ {1 … 100000}` and `alpha ∈ {0.5 … 0.001}`; the defining equation reproduced to 9 decimals by
  an independent direct binomial sum; monotonicity in `x`, `n`, and `alpha` proven by property test.
- Full server after Task 3: 95 files, 756 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
