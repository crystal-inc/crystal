# Phase F0 — completion audit

**Date:** 2026-08-05
**Spec:** `2026-07-25-frontier-design-generation-architecture-design.md` §27 Phase F0 (lines 5043–5075)
**Plan map:** `2026-07-26-f0-plan-map.md`

This audit walks §27's eleven F0 bullets and the exit sentence, and states for each what exists,
what verifies it, and what is genuinely missing. It does not grade on effort.

## Verdict

**F0 is NOT complete.** Nine of the eleven bullets are done. Two are blocked on things this work
cannot supply on its own: a paid provider call (money and credentials) and a macOS/Metal product
gate (disk plus a non-interfering proof path). The exit journey is consequently unproven end to end.

Everything claimed below is backed by a committed test. Server suite at audit time: **109 files,
982 tests, no type errors**; typecheck, `lint --max-warnings 0`, production build, and OpenAPI
export all pass.

---

## Bullet-by-bullet

### 1. Audit and integrate prerequisite platform work

**DONE** (as EXT-1, per binding decision D1 — extraction, not a merge). `packages/engine/src/serialization/`
and `packages/workspace/src/{snapshots,operations/candidate}/` are on the mainline, with `polygon`
/ `star` / `radialShape` covered. Evidence: `@repo/engine` 2792 tests, `@repo/workspace` 591 + 1
skipped.

### 2. Close the engine capability gap (EXT-2)

**IMPLEMENTED, PROOF UNCOMMITTED.** `alignSelf`, `wrap`, cross-axis distribution, and the resolved-
transform parity fixture exist in the preserved Task 10 / EXT-2 working set. That set is
deliberately uncommitted and was preserved untouched throughout this work. **Closing it requires
committing that set**, which is Task 10's business.

### 3. Minimal priced model call through the real server path, passing durable preflight

**BLOCKED — provider billing, not implementation.** Updated 2026-08-05 after the owner authorized
paid calls and pointed at the configured Kimi and Google credentials.

Measured, not assumed:

- the configured **Moonshot/Kimi key is rejected** by both `api.moonshot.cn` and `api.moonshot.ai`
  with `invalid_authentication_error`;
- the configured **Google key is valid** — `GET /v1beta/models` returns the model list — but a real
  `generateContent` call returns HTTP 429 `RESOURCE_EXHAUSTED`: *"Your prepayment credits are
  depleted."*

So the real server path reached the real provider and got a real answer; it stopped at the payment
boundary, not at a code fault. The adapter behaved correctly under it, classifying 429 as a
retryable `RateLimitError` rather than an empty completion.

The Google adapter's `complete` and `listModels` were implemented in this session (they were
`not implemented` skeletons), so the priced path now exists for both providers. Closing this bullet
needs **credits on the Google project, or a working Kimi key** — nothing else.

What exists:

- `ProviderPriceAnchorV1`: an independently signed price/version anchor with a derived hash;
- `runPricingPreflight`: refuses an anchor the server signed for itself, an unverifiable signature,
  a model absent from the anchor, a measured model version that disagrees with the anchor, and an
  empty measurement set;
- `PINNED_MODEL_PRICES` stays empty on purpose, so an unpriced model reports `unknown` rather than
  a confident `0.0000` (§23.6).

Once the account can bill, the remaining work is one measured smoke plus a signed anchor carrying
the provider's published rates.

### 4. Durable run, branch reservations, cumulative ledger, cancellation/recovery, owner-scoped reads

**DONE** (P2). Committed and heavily tested; the run event stream, CAS projection, paid-branch
reservation, and owner-scoped artifact reads are all exercised by the frontier-run suites.

### 5. Canonical snapshot/resources, shared executor, product-parity render, evaluator end to end

**DONE for web** (P3a, P3b Tasks 1–9). The macOS half is bullet 11's problem.

### 6. Placement authorization, binding, `candidate-place`, replay, stale rejection, capability, CAS, atomic commit, undo

**DONE** (P4a, P4b, P4c Tasks 1–7). P4c Task 7 closed in this session:
`candidate-commit-authorities.conformance.test.ts` proves production composition registers none of
the three fail-closed placeholders and resolves all three real authorities.

### 7. `DesignDisciplinePolicyV1`, the common Tier A runner, the calibrated blocking subset of Tier B

**DONE** (P5, `IMPLEMENTED`).

- frozen policy with a DERIVED hash — a policy cannot claim a hash it does not have;
- a total Tier A runner covering §17.1, with A1/A8/A10 proven by hydrating the qualified snapshot
  through the shared executor path;
- 17 Tier B detectors, **13 blocking** on `deductive-exact` certificates and 4 diagnostic for want
  of a labelled corpus;
- the exact one-sided Clopper–Pearson bound, with a certificate that cannot claim a number the data
  does not support.

### 8. Representation-neutral source-repair framework, fixture adapters, disabled for paid work

**DONE** (P7, `IMPLEMENTED`). All §10.6a families; the seven-path artifact discriminant; every hash
equality the prose states; model paths rejected under a non-model policy, so paid mode is disabled
by policy rather than by a code branch that could be flipped by accident.

### 9. Implement and calibrate the copy-risk policy substrate

**SUBSTRATE DONE, CALIBRATION HONESTLY CLOSED** (P6, `IMPLEMENTED`). Set-exact evidence validation,
the exact disjoint family partition, full outcome recomputation, and the two-blinded-reviewer
override with forbidden-set equality. F0 admits two paths: `not-applicable` with a proven-empty
governed-source set, and `safe` with a verified override. An automated `safe` is **rejected** —
its false-negative bound has never been established because no family-disjoint labelled precedent
corpus exists. This closes the plan map's open item 2 honestly rather than by relabelling fixtures
as calibration.

### 10. `human-attested` floor so an attended surface can accept and commit before B0

**DONE** (P5 Task 7 plus P4c Task 7). The floor binds the canonical render hash, requires three-way
principal equality, and enforces five freshness rules. The attended-interaction verifier is now real:
the server signs the exact `(principal, session, intent, time)` tuple, so a session cookie alone
verifies to nothing.

### 11. Cost display, terminal-state honesty, unknown usage, complete failure denominators

**DONE** (P2), with bullet 3's preflight now feeding it a verified table rather than constants.

---

## The exit sentence

> F0 exits only when a synthetic extension candidate can be created detached, legally placed into a
> frozen target, rendered in context, attested by an authenticated human, accepted, committed once,
> undone once, and rejected after relevant target drift — and when every capability declared by the
> frozen V1 profile has a committed render-core parity fixture.

| Step | State |
|---|---|
| created detached | ready — shared executor, proven by P3 |
| legally placed into a frozen target | ready — P4a/P4b, placement hash chain re-verified by P5 A7 |
| rendered in context | ready on web; macOS gate open |
| attested by an authenticated human | ready — real attended verifier plus the `human-attested` floor |
| accepted | ready — P4c acceptance with all three authorities real |
| committed once | ready — P4b CAS and single-use capability |
| undone once | ready — one labelled undo group, proven against a real `WorkspaceDoc` |
| rejected after target drift | ready — target-drift zero-write rejection is tested |
| every V1 capability has a parity fixture | **open** — lives in the uncommitted Task 10 / EXT-2 set |

**The journey has never been run as one test.** Every stage is independently proven, and all the
authorities it needs are now real rather than fail-closed, so wiring it is a genuine next task
rather than a blocked one. Until it runs, F0's exit is not demonstrated — §27 is explicit that
passing unit suites does not substitute for it.

---

## What is actually blocking F0

1. **Provider billing** (bullet 3). The Kimi key is invalid and the Google project has no
   prepayment credits. The code path is implemented and unit-covered; only the account state blocks
   the measured run.
2. **The macOS/Metal product gate** (bullets 2, 5, 11). Disk is no longer the blocker — 30 GiB was
   reclaimed from sibling worktrees' rebuildable Rust targets. What remains is a proof path that
   does not take over the owner's mouse, which the previous attempt was stopped for.
3. **The end-to-end exit journey**, which is unblocked but unwritten.

Nothing else in F0 is waiting on a decision.

---

## Bounded-authority notes carried forward

P5 records eight (design §12) and P6 five (design §9). The ones that matter most for anyone reading
a green suite and concluding more than it says:

- Tier B's similarity **scores** and copy-risk's similarity **scores** are transported arithmetic
  inputs; everything derived from them is recomputed, but the scores themselves await feature
  extractors.
- `calibrated-proxy` readiness and calibrated copy-risk precedent modality are both **closed**, not
  passing. B0 has not run and no precedent corpus exists.
- Reviewer attestations are service-signed, with reviewer identity bound through the authenticated
  session. Reviewer-held keys are later work.
- The conflicted-principal set is `{ run owner, accepting principal }` because the event stream does
  not yet record per-branch generator, retrieval-operator, or rater principals.
