# F1 — fair authoring-representation study: design

**Date:** 2026-08-06
**Status:** design, not yet planned into tasks
**Predecessor:** F0, closed 2026-08-06 (`2026-08-06-f0-closure.md`)

F1's phase text (§27) is six bullets. This document decides how each is built, in what order, and —
where it matters most — what F1 **cannot** conclude with the resources that exist.

---

## 1. The finding that shapes this phase

§25.0's load table prices F1 at ~390 scored generation runs (A0 ~100, A1 ~290) and ~900 professional
judgments, inside a program needing **≥18 contracted designers with sustained availability**. Even
the declared MVE tier for A1 — 2 representations, 1 model family, 12 tasks, 1 plan replicate —
produces `ProfessionalReadinessDecisionV1.passed` verdicts, and those are human decisions under
§25.8's rating protocol.

So F1 splits along a sharper line than "implementation vs study":

| Part | Blocked by | Who can unblock |
| --- | --- | --- |
| Bullets 1–3 — representation, contracts, compiler, assignment | nothing | this work |
| Bullet 4 + A0 — calibration and repair-policy freeze | provider credits only | a payment |
| Bullets 5–6 — A1, A2, finalist selection | credits **and a rater panel** | recruitment |

**A0 needs no human ratings.** §25.0's cheapest-killer-first ordering puts it second, right after F0,
precisely because it is provider-only. That makes A0 the real F1 milestone this work can drive to,
and it makes the carried-forward priced-call bullet the single thing standing between the
implementation and a first genuine F1 result.

Everything past A0 needs people who do not exist yet. This document designs it anyway — a study whose
analysis is decided after seeing outputs is not a study — but it states the dependency rather than
letting it surface after the code is written.

---

## 2. What F1 inherits, and what it actually has to build

F0 already shipped four of the seven contracts F1's bullet 2 names. The delta is smaller than the
phase text reads, and the parts that remain are the creative kernel rather than the plumbing.

| Contract (§27 bullet 2) | State |
| --- | --- |
| placement | **done** — P4a/P4b, `createCandidatePlacementAuthorization` + `bindCandidatePlacement` |
| cumulative-replay | **done** — P4b, re-verified by P5's A7 hash chain |
| source-map | **done** — `DesignProgramSourceMapV1`, validated by P5 Tier A |
| discipline | **done** — `DesignDisciplinePolicyV1` with a derived hash (P5) |
| direction | **to build** — `DirectionHypothesisV1` (§10.3) |
| design-language | **to build** — `DesignLanguageContractV1` (§10.4) |
| compiler | **to build** — `DesignProgramCompiler` (§10.6) |

Plus bullet 1's `design-program-v1` (`DesignProgramV1`, §10.5) and bullet 3's closed assignment.

The source-map contract being already validated is worth stating plainly: P5's Tier A requires every
bound root to trace to exactly one `origin: 'generated'` source entry. The compiler does not get to
choose whether it emits a faithful source map — a candidate whose map does not close is already
rejected at qualification. F1 inherits that enforcement for free.

---

## 3. Where the contracts live

**Server-private, without exception.** `packages/server/api-contracts` is published from the public
`glaze` repo, and a contract's contents describe its feature's design. `DesignProgramV1` *is* the
proposed creative kernel: its node kinds, its capability profile, its bound keys, and the shape of
the study that judges it. Publishing it would hand over the hypothesis the whole program exists to
test.

So F1's contracts land in `apps/server/src/contracts/frontier-authoring/`, exactly as F0 put
`frontier-run`, `frontier-qualification`, and `frontier-copy-risk` there. That path is a symlink into
the private `glaze-server` submodule, so this is a two-repo change and the public tree learns
nothing.

The compiler and assignment layer follow into `apps/server/src/features/frontier-authoring/`.

**One deliberate exception to consider later, not now:** `CandidateOperation` already lives in
`@repo/workspace` and is public, because the workspace must execute it. The compiler emits that
existing public vocabulary. Nothing new becomes public.

---

## 4. `design-program-v1` — the representation

§10.5 specifies the type. The design decisions are about what the implementation must refuse.

### 4.1 It is a trust boundary, not a data class

A `DesignProgramV1` is model-authored. It arrives as untrusted bytes, exactly like
`CandidateOperation` does, and gets the same treatment F0 established in `parseCandidateOperations`:
exact keys, byte and depth budgets, deep freeze, and total validation before anything reads a field.

The bound keys are already enumerated — `CandidateBoundKeyV1` in §10.6 has 43 members covering
structure, scalars, and text volume. **Those bounds are the contract's teeth.** A representation
study where one arm can emit a 40,000-node program and another cannot is not measuring
representation quality; it is measuring who had a looser limit. Bounds are frozen per capability
profile before calibration and are part of what A1's "equal allowance" means.

### 4.2 The capability profile is the honesty mechanism

`CandidateCapabilityProfileV1` declares what an executor claims it can produce. §27's F0 text is
explicit about why this matters: until the engine gap closed, the profile "cannot honestly declare
those features and A1 would measure engine coverage rather than representation quality".

F0 closed that gap and committed the parity fixtures. F1's obligation is the converse: **the profile
must not declare a feature whose parity fixture does not exist.** The profile's `allowedFeatures`
list and the committed fixture corpus are two statements of the same fact, and they must be checked
against each other mechanically, not by reading both and believing them.

Concretely: a test that enumerates `allowedFeatures` and fails when any member lacks a committed
fixture. This is cheap, and it is the difference between the V1 profile being a claim and being a
fact.

### 4.3 Node kinds and what V1 refuses

The seven node kinds (§10.5) include `DesignNativeFragmentNodeV1` and
`DesignComponentInstanceNodeV1`. Both reference authorized project material rather than generating
it. That is the copy-risk boundary from P6 reappearing at authoring time: a fragment or instance is
only legal if the authorized context grants it, and P6's governed-source machinery already knows how
to decide that.

The compiler must therefore resolve those two kinds **against the authorized context only**, and a
reference the context does not grant is a compiler error, not a fallback to generation. §10.6 says
this directly: the compiler "never adds sections, content, images, decorative styling, or fallback
components that the program did not request."

---

## 5. The compiler

### 5.1 Its single authority

§10.6 is unusually specific and the reason is worth preserving in the implementation:

> The compiler has exactly one discipline-policy authority: `authorizedContext.designDisciplinePolicy`.
> It rejects the program unless `program.language.expectedDisciplinePolicyHash` equals that policy's
> hash; no caller-supplied policy object or model-authored ref may override it.

This is the same shape as P5's derived policy hash and P6's signing-secret refusal: the authority is
structural, not a check that a caller could pass around. The implementation must make the wrong thing
**unrepresentable** — the compiler takes the policy from the context bundle and has no parameter that
could carry another one.

### 5.2 Aesthetic neutrality is testable

"Aesthetic defaults belong in the generated or project-bound design language contract, not hidden in
the compiler." A compiler that quietly adds a default padding, a fallback colour, or a decorative
stroke would silently improve one arm of a representation study — and it would look like the
representation winning.

The test that catches this: compile a minimal program, and assert the emitted operations contain
**nothing** the program did not state. Not "looks reasonable" — an exact accounting. Any node,
paint, effect, or text run in the output must trace to a source node through the source map, which
P5's Tier A already requires anyway.

### 5.3 It reuses F0's executor, it does not become one

The compiler's output is `readonly CandidateOperation[]` plus a source map — the exact input
`applyCandidateOperations` already takes, and the exact artifact `bindCandidatePlacement` already
binds. F1 adds no execution path. That is what makes the three-arm comparison fair: every arm
converges on the same operations, the same placement, the same qualification, and the same render.

---

## 6. Closed server-owned assignment

Bullet 3: "expose every representation only through closed server-owned assignment."

### 6.1 What it protects

If a caller could pick its representation, the study would measure caller preference. Assignment must
be server-decided, recorded, and immutable — the same append-only, hash-chained model F0's run event
stream already uses.

### 6.2 It must bind the MEASURED model identity

F0 surfaced this at closing time and it lands squarely here. `runPricingPreflight` exists to catch a
provider silently moving a model under us, and the measured reality on the pinned endpoint is that
**a completion naming a model absent from the provider's published catalogue is accepted, answered,
and echoed back under that name.**

F1 selects "provisional qualified representation/model finalists". A finalist is a
(representation, model) pair. If the assignment records the model we *requested*, a finalist could be
selected on the strength of a model nobody can name, and §25.2's estimand — which "averages only over
the exact frozen tested model versions" — would be averaging over a fiction.

**Decision:** an assignment records the model identity as measured from the provider's own catalogue
at assignment time, alongside the requested one, and refuses to open a scored run when they disagree.
This is the preflight's existing guarantee moved to where the study consumes it.

### 6.3 Blinding and randomization

§25.2 requires blinded, randomized presentation. The assignment layer owns that: it holds the mapping
from candidate to arm, and nothing on the rating path may read it. This is the same separation P6
enforces for its two blinded reviewers, and the same primitive — an assignment artifact whose contents
are not visible to the party whose independence it protects.

---

## 7. A0 — the one study this work can actually run

A0 compares three recovery policies **inside** each representation, on disjoint calibration tasks,
under equal cost and deadline:

1. terminal rejection then a fresh realization under the actual remaining budget;
2. deterministic normalization only;
3. deterministic normalization plus at most one bounded source-repair patch (§10.6a).

Measured: first-pass validity, recovered validity, semantic-inventory preservation, changed bytes,
invalid repair, total attempts, time, cost.

**F0 already built the repair framework** (P7 — all §10.6a families, the seven-path artifact
discriminant, model paths rejected under a non-model policy). A0 is what selects which policy each
representation freezes for A1, and it may choose `disabled`.

Three properties the implementation must guarantee, because A0's whole value is that it precedes
scored work:

- **Security, authorization, unsupported-capability, copying-risk, and design-policy failures are
  never repairable.** P7 encodes this by policy rather than by a branch; A0 must not be able to
  reintroduce it.
- **The frozen policy is an input to A1, never an output of it.** "No scored A1 output may change the
  policy." The freeze is an artifact with a hash that A1's manifest binds.
- **Calibration data cannot enter the confirmatory set.** Disjointness is a property of the task
  corpus and must be enforced where tasks are assigned, not asserted in prose.

A0 costs provider money and zero designer time. It is the first thing to run once credits exist.

---

## 8. A1 / A2 — designed now, runnable later

A1's protocol is fully specified in §25.2 and this document does not restate it. What the
implementation owes it:

- **the frozen allowance.** Every model × representation cell gets the same unscored tasks,
  engineering hours, prompt/schema revisions, and provider-cost ceiling. The cost ceiling is
  machine-enforceable through F0's existing branch reservation ledger; the engineering-hours and
  revision allowances are not, and must be recorded as declared facts in the study manifest.
- **`Y[t,s,m,r]` is derived, never asserted.** It is 1 only when a separate, hash-bound
  `ProfessionalReadinessDecisionV1.passed` is true, and 0 for invalid, missing, abandoned, over-time,
  placement-invalid, or protocol-violating assignments. F0's `human-attested` floor already parses
  and hash-binds that decision; A1 reuses it rather than defining a second notion of ready.
- **terminal outcomes are retained.** "A discovered common-stratum mismatch is both a protocol
  violation and a failure; it cannot be hidden by rerouting." F0's run event stream is append-only,
  which is what makes this enforceable rather than aspirational.

A2 is a coverage study, not a quality one, and its results may not be pooled with A1's. The
implementation keeps them in separate manifests so that pooling is awkward rather than easy.

### 8.1 The MVE tier, and the claim it buys

§25.0's declared A1 MVE is: 2 representations (`native-dsl-v1-control` demoted to diagnostic), 1
model family, 12 tasks, 1 plan replicate. Its claim is **explicitly model-specific — no general
representation claim.**

"An MVE result is never silently upgraded." The study manifest must record which tier actually ran,
and the claim language must be derived from that record mechanically. A phase that ran MVE and later
describes itself in general terms is the failure mode this rule exists to prevent.

### 8.2 The optional fourth arm

§25.2 carries a curated-pattern-library arm, and is candid that rejecting the catalog on one internal
anecdote while citing catalog-based papers as support "is not a symmetric use of evidence". Under the
MVE tier this arm is the first thing dropped, **and dropping it is recorded as an untested hypothesis
rather than a settled question.** The implementation should make that record a required field, not a
remembered courtesy.

---

## 9. The floors, and `no winner`

F1 may end with no winner, and the design must make that a first-class outcome rather than an error
path. A global representation winner requires all four of §25.2's conditions, and F0 already supplies
the machinery for the first:

| Floor | Supplied by |
| --- | --- |
| professional readiness | P5's `human-attested` floor + `ProfessionalReadinessDecisionV1` |
| renderability | P3b canonical render + the committed parity corpus |
| placement | P4a/P4b, re-verified by P5 Tier A's A7 hash chain |
| copy-risk | P6, with its two honest F0 paths |
| editability | **not built** — §25.2's secondary endpoints name edit-task time, operation count, delete/rebuild ratio, and collateral breakage |

**Editability is F1's one genuinely new gate.** It is measured through designer edit tasks, so it
inherits the rater-panel dependency. Worth stating now because it is easy to read the floor list and
assume F0 covered it.

If no representation passes every floor, §27 is explicit: "the program stops or enters explicit
model/training remediation" — the F8 branch. That is a designed destination, not a failure of F1.

---

## 10. Execution order

Derived from §25.0's cheapest-killer-first rule, adapted to what is actually blocked:

1. **`DesignProgramV1` contract + bounds + capability-profile↔fixture consistency check.** Unblocked.
   Nothing downstream is meaningful without it, and the consistency check is what keeps the profile
   honest.
2. **`DirectionHypothesisV1` + `DesignLanguageContractV1`.** Unblocked. Small, and the compiler needs
   the language contract to resolve token refs.
3. **The compiler.** Unblocked, and the largest single piece. Its aesthetic-neutrality test is written
   with it, not after.
4. **Closed server-owned assignment**, binding measured model identity. Unblocked.
5. **A0 harness.** Buildable unblocked; *running* it needs credits.
6. **A0 run → freeze repair policies.** Needs credits. First real F1 result.
7. **A1/A2 harness + preregistration.** Buildable unblocked.
8. **A1/A2 run → finalists or `no winner`.** Needs credits **and a rater panel**.
9. **Track A ships** on the provisional qualified representation — or does not ship, if A1 returns
   `no winner`.

Steps 1–5 and 7 are this work's. Step 6 needs a payment. Steps 8–9 need people.

---

## 11. Bounded authority

Carried in the same spirit as P5's and P6's, so the next reader knows what this design deliberately
does not claim.

**BA-1.** F1's implementation cannot produce an F1 result. Building the harness is not running the
study, and this document must not be cited as evidence that any representation was evaluated.

**BA-2.** A0's repair-policy freeze is provider-only evidence. It says which recovery policy loses
least validity, and nothing about whether any representation produces good design.

**BA-3.** The MVE tier's claim is model-specific by construction. One model family cannot support a
representation claim, and §25.2 says so directly: "if only one family is accessible, the result is
explicitly model-specific."

**BA-4.** Editability has no F0 substrate. Any claim about it before designer edit tasks run is
unsupported, regardless of how clean the source map looks.

**BA-5.** The capability profile's honesty rests on the fixture corpus committed in F0
(`ef31dffe3`). If a feature is added to `allowedFeatures` without a fixture, A1 silently returns to
measuring engine coverage — the exact failure §27's F0 text warns about.

**BA-6.** The measured-identity binding in §6.2 is a mitigation, not a proof. It catches a provider
answering under an unpublished name; it does not establish that the model behind a published name is
stable over the study's duration.
