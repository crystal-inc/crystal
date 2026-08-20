# P5 Qualification Substrate — Progress

## Status

`IMPLEMENTED` — all nine plan tasks complete and committed.

Not `COMPLETE / CLEAN`: that transition belongs to P4c Task 7, which runs the authority conformance
suite against this production adapter alongside the P6 copy-risk authority.

## Accepted basis

- Design: `docs/superpowers/specs/2026-08-04-f0-p5-qualification-design.md`
- Plan: `docs/superpowers/plans/2026-08-04-f0-p5-qualification.md`
- Predecessors: P2 `COMPLETE`; P3a/P3b Tasks 1–9 `COMPLETE`; P4a/P4b `COMPLETE / CLEAN`;
  P4c Tasks 1–6 `COMPLETE`, Task 7 gated on this work.

## Current task

- P5 is done. Next in the F0 sequence: P6 copy-risk substrate, then P4c Task 7 closeout.

## Scope guard

- `.private/crystal-ai` and the complete uncommitted Task 10 / EXT-2 exact-PNG set are unrelated and
  must remain untouched and unstaged.
- P5 implementation lives in `.private/crystal-server`; only the private-repository pointer and these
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

## Design corrections found during execution

1. **Design 9.2 required an unsatisfiable binding (found in Task 4).** The first draft required the
   readiness decision's `candidateRef` to be byte-identical to the authoritative `candidateRef`.
   Building the evidence fixture proved that impossible: the candidate carries
   `qualification.floor.decisionRef` and the decision carries `candidateRef`, so digest equality
   would require each artifact's hash to be an input to the other's. The real lifecycle has no
   cycle — the human attests a finalized candidate, and the commit-time candidate is a later
   revision carrying the floor. The binding now uses `initialCanonicalRenderHash` (what the human
   actually saw) plus `candidateId` and full owner/run/artifact identity, and deliberately excludes
   the digest. Threat T8 stays closed; only the digest of a revision-mutable wrapper is dropped.
   Recorded as design 9.2.1.

3. **Tier A hydration was refactored into a shared scene view (Task 6).** Tier A hydrated the
   snapshot internally, and Tier B needs the same hydrated graph for world geometry and text.
   Hydrating twice per commit is wasteful and would have invited a second geometry implementation,
   so `openQualifiedScene` now opens ONE isolated view that both runners consume; the caller owns
   `dispose()`. `runTierA(evidence, scene)` replaced `runTierA(evidence)`.
4. **A whole class of silently-passing detector tests was found and closed (Task 6).** Text scenes
   failed hydration on a missing font, which leaves `graph` null — every world box collapses to
   zero and every text sample disappears, so geometry and contrast detectors "passed" by never
   running. The fixture now builds a resource bundle that closes over the scene, and the Tier B
   test helper asserts `view.failure === null` so this can never silently recur.

5. **The port RESULT was not widened after all (Task 8).** The design proposed adding
   `tierAPassed`/`tierBPassed` literal-true fields plus `readinessDecisionHash`,
   `evaluatedCheckIds`, and `blockingCheckIds`. Wiring it showed the two booleans are pure ceremony
   (the throw-or-return contract already makes `false` unrepresentable) and that P4c consumes none
   of the other three — its acceptance artifact has no slot for them. Widening a port with fields
   no caller reads is surface, not evidence. Only the INPUT widened (two identifier refs, which
   existing fakes ignore); the richer evidence is returned by P5's own orchestration type and
   logged by the adapter.
6. **Evidence resolution belongs in `domain/`, not `adapters/` (Task 8).** It was first placed under
   `adapters/outbound/`, and `eslint-plugin-boundaries` correctly rejected `application -> adapters`.
   The resolver holds no I/O of its own and receives the reader as an injected port, so it is
   validation logic; it moved to `domain/evidenceResolution.ts`. The architecture guard found this,
   which is what it is for.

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
- Task 4 red: `adapters/outbound/artifact-graph-reader.adapter` did not exist. A second causal red
  followed once the fixture ran: `parseCandidatePlacementAuthorization` DERIVES `authorizationHash`
  from the payload, so a fixture inventing a digest was rejected by the real contract — the fixture
  now computes it with `hashCandidatePlacementAuthorizationPayload` exactly as production does.
- Task 4 green, private server commit `fb76e09`:
  - `resolveQualificationEvidence` resolves the whole graph from
    `(candidateRef, taskRef, contextRef, canonicalRenderRef, reader)` and consumes NO object the
    orchestration layer parsed;
  - every artifact is scope-checked, run-checked, byte-bounded BEFORE the read, length-checked, and
    re-digested with `sha256Bytes` against its own reference;
  - candidate lineage, canonical render, discipline policy hash, qualification policy hash, and
    frozen target are each cross-checked against the authoritative anchors;
  - the discipline policy is re-derived from the context artifact, so a policy claiming a hash it
    does not have is rejected at resolution time;
  - the resolved evidence is deep-frozen, so no detector can mutate what it was handed.
  - a shared `_evidenceGraph` fixture builds a genuinely hash-consistent artifact graph through the
    REAL engine snapshot codec, resource-bundle codec, and workspace placement contracts, so an
    upstream shape change breaks the fixture instead of silently invalidating every P5 test.
- Task 4 targeted: 18/18 tests pass, including proof that an oversized artifact is rejected before
  the read is attempted (asserted via the fixture's read log).
- Full server after Task 4: 96 files, 774 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
- Task 5 red: `domain/tier-a/runner` did not exist. Three further causal reds followed, each a real
  fact about the upstream contracts rather than a test bug:
  `NativeSceneNodeComponentsSnapshot.fills` is a `FillComponent` (`{ fills: Fill[] }`), not an
  array; `parseCandidatePlacementBinding` already rejects a non-permutation of placement ordinals;
  and `parseCandidateOperations` rejects a hand-written `updateComponent` patch that is not a
  `{ component, value }` full-component patch.
- Task 5 green, private server commit `701133d`:
  - a TOTAL Tier A runner — every invariant group runs and every failure is collected, so a
    rejection names all of a candidate's defects rather than the first;
  - A1/A8/A10 proven by hydrating the qualified snapshot into an ISOLATED ephemeral workspace
    through the shared `createCandidateImmutableResourceContext` ->
    `createWorkspaceFromNativeSnapshot` -> `hashCandidateRootSubtree` path, disposed in `finally`.
    P5 introduces no second snapshot parser, operation interpreter, or placement replayer;
  - A3 source-map completeness plus fan-out, A4 duplicate/orphan/cycle/root integrity, A5 operation
    and created-root bounds, A6 protected-node closure, A7 the full placement hash chain recomputed
    rather than compared, A8 canonical replay closure, A9 required-state gate evidence, A11 a
    genuine non-degenerate PNG check, A12 unhandled fallbacks and terminal accounting, A13 fail-
    closed source repair, A14 the flattened-image substitute rule;
  - A2's residual half: references the candidate carries but P5 never dereferences must still lie
    inside the same owner scope and run.
- Task 5 targeted: 24/24 tests pass, one adversarial test per invariant plus a totality test proving
  three independent violations report three findings.
- Full server after Task 5: 97 files, 798 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
- Task 6 red: `domain/color`, `domain/tier-b/*` did not exist. Six further causal reds followed,
  each a real fact about the engine's contracts rather than a test bug: `imageHash` is a 40-char
  hex content hash (not a `sha256:` digest); `cornerRadius` is a distributed `CornerValue`
  (`{ kind: 'uniform', value }`), never a bare number; gradient stops require stable ids;
  `createNode` supplies DEFAULT fills, so a "no visible payload" fixture must zero them
  explicitly; a placement binding needs a real post-placement digest; and — the important one —
  `createWorkspaceFromNativeSnapshot` enforces font closure, so a text scene without its fonts
  fails hydration and silently disables the detectors under test.
- Task 6 green, private server commit `15b6a5c`:
  - `openQualifiedScene` — one isolated hydration shared by Tier A and Tier B, caller-disposed;
  - WCAG 2.2 colour arithmetic implemented verbatim, pinned at both canonical boundaries
    (#767676/#777777 at 4.5:1 and #949494/#959595 at 3:1) and at the `0.04045` threshold that
    distinguishes WCAG 2.2 from WCAG 2.0;
  - geometry from `@repo/engine/geometry` and typography from the engine's own `scanTextStyles`
    applied to a single-node scene view — no second world-transform implementation, no second
    ProseMirror walk;
  - 17 detectors: 13 blocking on `deductive-exact` certificates, 4 diagnostic for want of a
    labelled corpus. Every count is scoped to candidate-created nodes, so a busy host document
    can never fail a candidate;
  - contrast applicability narrowed until the composite is DECIDABLE — an opaque solid text colour
    over an opaque solid background, with gradient, image, translucent, blended, and effect-bearing
    chains all resolving to not-applicable rather than to a guess;
  - `resolveTierBChecks` rejects an unknown `checkId@detectorVersion` outright, and a demoted check
    STILL RUNS at `major` severity rather than going silent.
- Task 6 targeted: 35/35 tests pass (15 colour + 23 detector + 12 registry, minus overlap).
- Full server after Task 6: 100 files, 848 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
- Task 7 red: `domain/floor/humanAttestedFloor` did not exist; a second red exposed that the
  evidence fixture overwrote the readiness decision's derived bindings AFTER `mutate` ran, so a
  test could not perturb them — the fixture gained `patchReadinessDecision` and `patchFloor` hooks
  applied at the right point in the build order.
- Task 7 green, private server commit `1bcbf09`:
  - `not-evaluated` and `calibrated-proxy` floors are both REJECTED — B0 has not run, so there is
    no calibrated proxy to trust and nothing is fabricated in its place;
  - the decision artifact is re-read, re-digested, and re-parsed by the floor verifier itself;
  - the SUBSTANTIVE binding is `initialCanonicalRenderHash` — the attestation is about the rendered
    output, and two candidates cannot share a canonical render hash without identical pixels;
  - candidate identity is bound on id plus full owner/run/artifact identity but deliberately NOT on
    digest (design 9.2.1), with a test proving a differing digest is accepted and a differing
    artifact id is not;
  - three-way principal equality between attester, verified attended principal, and authenticated
    request principal;
  - five independent freshness rules, including "you attest, then you act" — an attestation minted
    after the verified interaction was not what the human was present for;
  - F0 admits only an unrepaired `ship` decision, so a repaired verdict can never authorize
    committing the unrepaired parent.
- Task 7 targeted: 19/19 tests pass, one per rejection plus the accepted-digest-drift case.
- Full server after Task 7: 101 files, 867 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
- Task 8 red: the production container resolved the fail-closed placeholder, and no orchestration
  entry point existed. A second causal red came from the architecture guard: `application` may not
  import `adapters`.
- Task 8 green, private server commit `4a5e268`:
  - `qualifyCandidateForCommit` runs the documented stage order, with the transported-boolean
    comparison LAST so a candidate that merely agrees with itself cannot skip the real evaluation;
  - an unimplemented detector fails closed before any work is done on its behalf;
  - the ephemeral scene is disposed in `finally` on every path;
  - the production adapter returns only what the commit path consumes and logs the rest, so the
    commit boundary does not widen to carry node ids and check ids;
  - `registerFrontierQualificationModule` runs AFTER `registerFrontierRunModule` and replaces its
    placeholder — with a comment saying why the order matters.
- Task 8 targeted: 4/4 composition tests pass, including a source-level guard that
  `createUnavailableCandidateQualificationAuthority` never appears in production composition, and
  an end-to-end qualification of a real candidate graph through the composed authority.
- Full server after Task 8: 102 files, 871 tests pass, no type errors.
- Server typecheck, `lint --max-warnings 0`, production build, and OpenAPI export pass.
- Upstream suites P5 consumes: `@repo/workspace` 56 files / 591 pass + 1 skipped;
  `@repo/engine` 210 files / 2792 pass.
- Task 9 review of the exact P5 range found one real hardening gap and closed it, private server
  commit `5070c75`: Tier A and Tier B findings were constructed as plain objects, so the
  finding contract's information-control refinement — which forbids an artifact digest in a message
  — did not apply to them. Both paths now build findings THROUGH `parseQualificationFinding`, and
  offender lists are bounded at 256. A structural guarantee replaces a test that had to remember to
  check every code path; three tests pin it, including one over a many-failure candidate.
- Final verification: server 102 files, 874 tests pass, no type errors; typecheck,
  `lint --max-warnings 0`, production build, and OpenAPI export all pass; `git diff --check` clean
  in both repositories.
