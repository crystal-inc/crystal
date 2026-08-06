# Phase F0 — completion audit

**Date:** 2026-08-05
**Spec:** `2026-07-25-frontier-design-generation-architecture-design.md` §27 Phase F0 (lines 5043–5075)
**Plan map:** `2026-07-26-f0-plan-map.md`

This audit walks §27's eleven F0 bullets and the exit sentence, and states for each what exists,
what verifies it, and what is genuinely missing. It does not grade on effort.

## Verdict

**F0 is one bullet from complete.** Ten of eleven are done, the exit journey runs end to end, and
the V1 parity-fixture set is committed.

What is left is bullet 3, the minimal PRICED provider call, and it is blocked on money rather than
implementation — the owner deprioritized it on 2026-08-06. Two live provider arms were proven in
that session and neither substitutes for it, for the same structural reason: both are subscription
surfaces that open no per-token account to settle against.

One F0 clause remains unexercised rather than unbuilt: the Appium Mac2 product journey. Its harness,
spec and baseline are now committed and its engine layer measures green; running it needs the
owner's desktop session, which their standing no-takeover instruction reserves.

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

**DONE.** The engine half (`alignSelf`, `wrap`, cross-axis distribution) was already on the
mainline. The preserved Task 10 / EXT-2 working set turned out to be the parity half, and the owner
authorized committing it on 2026-08-06: `ef31dffe3` lands the `v2-autolayout-resolved` fixture pair,
the render-core roundtrip and export changes, the product `frontier-render` e2e-fixture bridge, and
the `candidate-render.exact-png` spec with its `web-chromium-wasm` baseline.

Verified before committing, not after: renderer 1493, render-core `fixtures_roundtrip` 10,
`cargo test --features metal` 791, e2e framework 304, `e2e` and `@repo/product` typechecks clean.

### 3. Minimal priced model call through the real server path, passing durable preflight

**BLOCKED — provider billing, not implementation.** Updated 2026-08-05 after the owner authorized
paid calls and pointed at the configured Kimi and Google credentials.

**The Kimi key supplied 2026-08-06 does NOT close this bullet either.** Measured: it authenticates
only against `api.kimi.com/coding`, is rejected 401 by both `api.moonshot.cn` and `api.moonshot.ai`,
and that host exposes no balance endpoint (404) while both metered hosts do. It is a coding-PLAN
key — structurally the same as the arm below, with token counts reported but no per-token account to
settle against. Admitting it would be the relabelling this audit refuses elsewhere.

**The D5 Claude Code arm does NOT close this bullet, and must not be read as closing it.** That arm
is live-proven as of 2026-08-06 — `claude-code-cli.live.test.ts` drives the real binary, gets `OK`
back, and reads real usage off the envelope — but it is quality-only by declaration
(`opensPaidBranches: false`), its tokens are spent on the operator's subscription, and the observed
cost is deliberately kept out of `CompletionResponse`. A bullet asking for a PRICED call through our
provider path cannot be satisfied by an arm defined to open no paid branch. What the live test does
buy is a guard the recorded-envelope unit suite cannot give: if the CLI changes the fields the
adapter parses, that now fails loudly instead of silently reporting absent usage.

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

## A defect the live keys exposed

Chasing bullet 3 with a real key surfaced something worth more than the bullet.

`runPricingPreflight` takes identities "measured by actually asking the provider", and its whole
point is to catch a provider silently moving a model under us. **Both priced adapters' `listModels()`
returned a hardcoded frozen constant** — no network call — and nothing in production called it. So
the anchor comparison was unfalsifiable: a constant cannot disagree with itself.

It is not a theoretical gap. Measured against the pinned endpoint on 2026-08-06:

- its published catalogue is `kimi-for-coding`, `kimi-for-coding-highspeed`, `k3-256k`, `k3`;
- `MOONSHOT_PINNED_MODEL` is `kimi-k2.5`, which is **absent** from it;
- a completion naming `kimi-k2.5` is nevertheless **accepted, answered, and echoed back** under that
  name, with usage reported for it.

A price table keyed on that name would settle a cost against a model the provider never listed —
precisely the substitution §25.1's anchor exists to refuse, happening today. `listModels()` now
fetches and maps the provider's own catalogue, refuses a catalogue it cannot parse rather than
falling back to the constant, and `moonshot-llm.live.test.ts` pins the finding against the real
endpoint. The unit test that asserted "lists exactly the pinned model" was asserting the defect; it
now asserts the measurement.

Google's `listModels()` has the same shape and the same gap. It is left alone here rather than
changed blind: its catalogue call was verified working in the previous session, but no assertion
about its published identities has been measured, and inventing one would repeat the mistake.

## The macOS/Metal gate, measured

Disk was the blocker; it is gone. Run 2026-08-06 on this machine:

| Suite | Result |
|---|---|
| `cargo test --features metal` (render-core) | **791 passed, 0 failed** — native-host parity, goldens, effects, text budgets, images, cache eviction, sampling, exports |
| `pnpm --filter native test:macos` | **116 passed** |
| `cargo test` (apps/native/src-tauri) | **58 passed** |

One caveat recorded rather than swept up: a first full run failed
`per_pass_timing_attributes_work_to_the_right_pass` on `Σ per-pass µs * 2 >= total`, by 0.8%
(3292 vs 6636). It is load-sensitive, not a regression — the run overlapped a live CLI test, and the
assertion passed 6/6 in isolation and in a second full run on a quiet machine. The threshold is
exactly 50%, so it has no headroom under concurrent load. Left alone deliberately: the neighbouring
`src/render/effects/*.rs` belong to the preserved Task 10 / EXT-2 working set, and widening a timing
bound is how a real attribution regression gets hidden.

**Still open, and not by disk:** the V1 parity-fixture set (uncommitted, Task 10's) and the Appium
Mac2 product journey (the owner asked for no desktop takeover; that instruction stands).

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
| every V1 capability has a parity fixture | ready — committed as `ef31dffe3`, baseline under `candidate-render.exact-png.e2e.snapshots/` |

**The journey now runs end to end.** `f0-exit-journey.integration.test.ts`
builds ONE artifact set against a real `WorkspaceDoc` — real placement authorization, real binding,
real run event stream — and drives it through acceptance. Reaching a capability proves P4c's graph
resolution, P5's Tier A over the qualified snapshot, P6's copy-risk closure, and the
attended-interaction verifier all accept the same bytes. That is what no focused suite could show.

The commit half now runs too: the candidate's roots land in that same `WorkspaceDoc`, a replayed
request is the idempotent no-op the receipt promises rather than a second insert, one `Cmd+Z` takes
the whole commit back, and a document that drifted under the capability is refused with nothing
applied. **F0's exit criterion is demonstrated.**

---

## What is actually blocking F0

1. **Provider billing** (bullet 3). The Kimi key is invalid and the Google project has no
   prepayment credits. The code path is implemented and unit-covered; only the account state blocks
   the measured run.
2. **The macOS/Metal product gate** (bullets 2, 5, 11). Disk is no longer the blocker — 30 GiB was
   reclaimed from sibling worktrees' rebuildable Rust targets. What remains is a proof path that
   does not take over the owner's mouse, which the previous attempt was stopped for.
Nothing else in F0 is waiting on a decision.

---

## Corrections the journey forced

### The commit replayed against the wrong scene

P4c fed the candidate's OWN post-placement snapshot into `commitAcceptedCandidate` as the immutable
resource context. That context is where `applyCandidateOperations` derives its protected-node
backstop, so every node the candidate's creation operations declare read as a collision with an
existing one — the commit could not have succeeded for any real candidate.

The three layers each had it right in isolation, which is why no focused suite caught it:

- `candidate.nativeSnapshotRef` IS the post-placement scene — the materialization use case stores
  exactly `outcome.snapshotBytes` there, so P5's A8 is correct to hash against it;
- the immutable context IS the frozen source — `assertAuthority`'s parameter is named
  `frozenNodeIds` and documented as "the id set of the frozen source snapshot", and the
  materialization adapter, which replays the same operations, passes the frozen pair;
- P4c was the only layer holding both and handed over the wrong one.

The port field is now `frozenSnapshot`, named for what it must be, so the substitution cannot recur
silently. P4c resolves those bytes from the materialization event's `inputRefs.frozenSnapshotRef`
(`frozenResourcesRef` was already pinned to the candidate's bundle) and **requires them to hash to
`task.target.snapshotHash`** — until now the task named its target by digest alone and nothing in
the graph produced bytes for it. The focused fixture had been carrying a placeholder digest there;
it now carries a real hashed snapshot, and an unbound one is a new rejection case.

### Two P5 rules

Both were wrong and are now fixed, both found only because the journey placed a candidate
for real:

1. **The floor's candidate binding could not use `artifactId`.** Design 9.2.1 had already dropped
   `sha256` to break the candidate↔decision cycle, but kept `artifactId` — and the artifact store
   DERIVES that id from the content digest, so it reintroduced the same cycle. Identity now rests on
   owner scope, run, kind, `candidateId`, and the canonical render hash. Threat T8 is unchanged.
2. **Tier A's A8 compared a pre-placement hash against a post-placement scene.** `expectedRootHash`
   is computed by the binder BEFORE it derives the placement operations, so the two can only agree
   when nothing was actually placed — which is exactly what the P5 fixture did, so the check passed
   for the wrong reason. That comparison is removed; P4b verifies those hashes at attach time, where
   they mean something, and A4 still requires every bound root to exist as a root of the qualified
   snapshot.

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
