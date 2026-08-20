# P6 Copy-Risk Substrate — Progress

## Status

`IMPLEMENTED` — all eight plan tasks complete and committed.

## Accepted basis

- Design: `docs/superpowers/specs/2026-08-05-f0-p6-copy-risk-design.md`
- Plan: `docs/superpowers/plans/2026-08-05-f0-p6-copy-risk.md`
- Predecessors: P5 `IMPLEMENTED`; P4a/P4b `COMPLETE / CLEAN`; P4c Tasks 1–6 `COMPLETE`.

## Current task

- P6 is done, and P4c Task 7 closed alongside it. Next: P1, P7, Task 10 macOS gate, F0 exit journey, audit.

## Scope guard

- `.private/crystal-ai`, the Task 10 / EXT-2 set, and the pre-existing untracked
  `apps/server/.private/` symlink must remain untouched and unstaged.
- No GUI/mouse/keyboard automation. CLI and headless only.
- Disk was at 2.0 GiB free at P6 start — TypeScript only, no Rust builds.

## Design decisions taken during research

1. **F0 has two honest eligible paths, not one.** `not-applicable` with a proven-empty
   governed-source set, and `safe` carrying a verified two-blinded-reviewer override. A non-override
   `safe` over a non-empty source set needs a calibrated precedent modality F0 does not have, so it
   is rejected rather than waved through. The override path is the direct structural parallel to
   P5's `human-attested` floor: a human decides while the machine is uncalibrated.
2. **The forbidden-principal set is derived where its data lives.** §23.5 requires rederiving it
   from the signed run branch rather than trusting the assignment payload. The run branch is in the
   event stream, which P6 cannot read and P4c can — so P4c derives it and P6 enforces SET EQUALITY,
   which is exactly what the clause protects against. One new port input field.
3. **`mediumThresholds` is keyed by medium**, one threshold per medium applied to all three
   dimensions — the literal reading of the field name and its flat numeric type. Recorded so the
   choice is visible; a per-dimension refinement would be a policy-schema change.
4. **`bounded-parse` moves to `contracts/shared/`.** P6 is its genuine second consumer, and the
   module never depended on qualification. Reuse-down, not a bridge.

## Bounded-authority notes

Five, recorded in design §9 (BA-1 … BA-5): similarity scores are a transported arithmetic input for
want of feature extractors; the calibrated precedent modality stays closed for want of a corpus;
reviewer attestations are service-signed with identity bound through the authenticated session;
the forbidden set is `{ run owner, accepting principal }` until the event stream records per-branch
roles; tombstone propagation beyond rejecting a tombstoned source is not P6's to enforce.

## Verification log

- Task 1 green, private server commit `1215a7b`:
  - `bounded-parse` moved to `contracts/shared/boundedParse.ts` and its entry point renamed
    `parseBoundedArtifact`, since the name no longer belongs to qualification. The P5 suites staying
    green through the move was the regression signal.
  - the ten §23.5 families, strict and bounded, with two structural guarantees beyond the spec text:
    `CopyRiskPolicyV1.policyHash` is DERIVED and verified on parse, and an override is
    STRUCTURALLY impossible on `not-applicable`, `blocked`, and `abstained` — a blocked decision
    that tried to attach a human override fails to parse rather than relying on a validator rule
    someone could forget;
  - `permittedForSimilarityEvaluation` and `unanimousSafe` are pinned to literal `true`, and an
    override is a fixed-length pair, so "two reviewers" is a type rather than a count check;
  - a family result's member lists are non-empty by contract — one of the partition defects §23.5
    names is therefore unrepresentable.
- Task 1 targeted: 27/27 tests pass.
- Full server after Task 1: 103 files, 901 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
- Task 2 red: `domain/evidenceResolution` did not exist. Two further causal reds followed, both
  real properties of the fixture rather than test bugs:
  - signatures were being stamped BEFORE the serialization pass rewrote placeholder refs to their
    real digests, so every signature covered a payload that no longer existed. Signing moved after
    pointer rewriting.
  - `rewritePointers` silently UNDID any test perturbation of a reference field, because it
    replaced the mutated ref with the resolved one from the lookup table. Three tests were passing
    for the wrong reason until a `perturb` hook was added that runs after rewriting and before
    hashing.
- Task 2 green, private server commit `eb023a6`:
  - `resolveCopyRiskEvidence` reads, scope-checks, byte-bounds, re-digests, and strictly parses the
    whole graph itself — decision, policy, rights manifest, evidence, every source, result, family,
    attestation, and assignment — ignoring the payloads the commit path already parsed;
  - explicit fan-out ceilings, so a hostile evidence artifact cannot turn one commit into thousands
    of reads;
  - the decision must bind the authoritative candidate, policy, and context; the evidence must bind
    its decision's rights manifest and the authoritative render;
  - a deterministic HMAC service signature over `(signedPayloadHash, principalId)` — binding the
    principal INTO the signature is what stops one reviewer's signed decision being replayed under
    another reviewer's identity.
- Task 2 targeted: 15/15 tests pass.
- Full server after Task 2: 104 files, 916 tests pass, no type errors.
- Server typecheck and `lint --max-warnings 0` pass.
- Tasks 3-7 red: `setExactness`, `derivedOutcomes`, `override`, the orchestration, and the module
  did not exist. Four further causal reds, each a real property rather than a test bug:
  - `rewritePointers` did not recurse into OBJECTS inside arrays, so `governedSources[]`
    material refs kept placeholder digests forever and every rights comparison failed;
  - `perturb` ran before signing, so a test tampering with a signature had its value overwritten
    and the payload lost its hash entirely. It now runs last;
  - a "same reviewer twice" fixture produced ONE artifact, so duplicate-ref detection fired before
    the reviewer-distinctness rule. The test now builds two distinct artifacts naming one principal,
    which is the actual threat;
  - forcing `blocked` onto results whose metrics do not exceed is a derived-state LIE, not an
    eligibility case. The test now uses genuinely exceeding scores so the decision is internally
    consistent and eligibility is what refuses it.
- Tasks 3-7 green, private server commit `e5741f7`:
  - set-exactness over artifact IDENTITY: governed-source set equality, rights match on id, family
    and material set, one-result-per-source, and an exact disjoint family partition. Counting would
    let a well-chosen omission and a well-chosen duplicate cancel out;
  - every threshold, `exceeded` flag, source outcome, family outcome, and the decision outcome
    recomputed from the frozen policy — only the similarity SCORE is transported (design BA-1);
  - the full override chain, whose load-bearing step is SET EQUALITY of the declared conflicted set
    against the authoritative one. A subset check would let a forged assignment shrink the set until
    the generator no longer appeared in it;
  - HMAC service signatures binding the principal INTO the signature, so one reviewer's decision
    cannot be replayed under another's identity;
  - the module refuses to COMPOSE without a signing secret rather than failing at commit — an
    unverifiable override is exactly the self-declaration section 23.5 forbids.
- P6 targeted: 50/50 tests pass.

## P4c Task 7 — closed alongside P6

- Private server commit `f99fb29`:
  - a real `signed-attended-interaction-verifier`: the server signs the exact
    `(principal, session, intent, time)` tuple when it observes the human act, so a session cookie
    alone, or a proof collected for a different candidate, verifies to nothing. This was the last
    fail-closed placeholder blocking the F0 exit journey;
  - `candidate-commit-authorities.conformance.test.ts` proves production composition registers NONE
    of the three unavailable placeholders, resolves all three real authorities, accepts only an
    intent-bound server-signed proof, rejects replay across intent/session/principal, and refuses to
    compose an authority whose secret is absent.
- Full server after P4c Task 7: 107 files, 957 tests pass, no type errors; typecheck,
  `lint --max-warnings 0`, and OpenAPI export pass. `@repo/workspace` 591 pass + 1 skipped.
