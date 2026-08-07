# Handover — autonomous run toward F6

**Date:** 2026-08-07
**Worktree:** `/Users/filipwnek/Projects/designer/.worktrees/frontier-design-generation`
**Owner instruction:** work autonomously to F6, full authority over decisions, Opus subagents, do not
stop. Decisions must be reasoned — research and read the codebase before choosing.

---

## 0. Read this before planning anything

**F2, F3 and F6 cannot be completed by writing code, and neither can F1.** Their content is
human-rated experiments. §25.0 prices the programme at ~4,000 paid generation runs and **over 10,000
professional judgments**, needing **≥18 contracted designers with sustained availability**. F1's own
outcome variable `Y[t,s,m,r]` is 1 only when a hash-bound `ProfessionalReadinessDecisionV1.passed` is
true — a human verdict — and §25.8 states outright that "there is no single unqualified human or
taste oracle".

So the honest scope of an autonomous run is: **build every phase's substrate so that the day a rater
panel exists, each study runs without writing code.** That is large, real, and the correct reading of
the instruction. What it is not is "reach F6", and no document produced by this work may imply a
phase passed when its study never ran.

Say this once to the owner, then get on with the work. Do not re-litigate it every turn.

---

## 1. Where the programme actually stands

**F0 — CLOSED** (`docs/superpowers/reviews/2026-08-06-f0-closure.md`). All nine exit clauses
satisfied. Two items carried, neither hidden:
- the minimal PRICED provider call (both reachable keys are subscription surfaces; see §4);
- the Appium Mac2 product journey (owner's standing no-desktop-takeover instruction).

**F1 — implementation complete, studies not run.** Bullets 1–4 done; the A0/A1/A2 harnesses,
all three representation arms, the compiler, the closed assignment, both corpora and Track A exist
and compose. Server suite: **1788 passing, 4 skipped, no type errors, lint clean**.

**F2–F6 — not started.**

Key documents:
- `docs/superpowers/specs/2026-07-25-frontier-design-generation-architecture-design.md` — the
  authoritative spec. §27 has the phase list; §25 the validation programme.
- `docs/superpowers/specs/2026-08-06-f1-authoring-representation-design.md`
- `docs/superpowers/plans/2026-08-06-f1-implementation.md` — includes the live A0 pilot record.
- `docs/superpowers/specs/2026-08-06-track-a-attended-surface-design.md`

`docs/` is **git-ignored** — stage with `git add -f`.

---

## 2. What F2–F6 need that IS implementable

Derived from §27 by separating "run a study" from "build what the study runs on".

### F2 — final generation path and project intelligence
- **context assembly (§11)** — automatic extraction, bounded retrieval with server-owned byte/token
  ceilings, deterministic ranking and tie-breaking, exact material refs, **omission manifests**,
  contextual renders. All buildable; all prerequisites of E2.
- **`FinalGenerationPathManifestV1`** — the signed freeze of every output-affecting field in §25,
  plus the predecessor/successor chain. This is the spine F3/F5 hang off; build it early.
- **diversity fingerprints** and the Tier C evidence shell on the existing Tier A/B substrate.
- **the multi-direction master-pool protocol**, which §27 requires be planned *without inspecting B1
  outcomes* — so building it now is not merely allowed, it is the required order.

### F3 — judge and allocator
- the **judge port** and its calibration-pool construction/labelling (pools are data + protocol);
- **B1 pool assignment** across N and breadth/depth shapes;
- **C1 replay over stored action trees** — needs the action tree to be stored, which is itself
  substrate worth building;
- the **C2 live allocator** behind a flag.
- §25.0's cheapest-killer-first order puts a **judge-feasibility probe** before B1's full pool
  construction: ~200 frozen candidate pairs scored by the intended judge against a small panel.
  `R-JUDGE-LIMIT` says the prior is unfavourable. That probe still needs a panel, but the harness for
  it does not.

### F4 — guarded refinement
- structured visual issues, local native patches, **immutable lineage**, and the blinded
  before/after acceptance machinery, all behind an experiment-only flag.

### F5 — frozen-path audit
- **the most implementable phase in the programme.** Verify the manifest predecessor/successor chain
  and every output-affecting hash in §25 — prompt, tool/schema, compiler, executor, converter,
  renderer, retry/rescue/fallback, build, feature flags. Mechanical, high-value, and it is what makes
  every earlier freeze checkable rather than asserted. Consider building it directly after F2's
  manifest.

### F6 — presentation and steering
- truthful progress, ephemeral native preview, and the bounded alternative rail **in the internal
  study surface only**;
- D1/D2 harnesses;
- the **contemporary-baseline eligibility census** for §25.9.

---

## 3. Decisions already taken, do not re-open

From the F1 work; each has its reasoning in the code or the plan doc.

- Frontier contracts are **server-private** (`apps/server/src/contracts/frontier-*`), never
  `packages/server/api-contracts`. A contract's contents describe the hypothesis under test.
- Bounds are **derived from engine limits**, and a capability profile may only TIGHTEN them, refused
  at parse time.
- A capability profile **may not declare a feature with no committed parity fixture**. Four are
  `unfixtured` today: `parent-overlay`, `responsive-variants`, `component-instance`,
  `native-fragment`.
- The study assignment binds the **MEASURED** model identity from the provider's own catalogue, never
  the requested one. A provider demonstrably answers to a model name it does not publish.
- A0's allowance is **denominated** (`usd` | `output-tokens`) and refuses at composition when the
  probed accounting cannot debit it.
- Blinding and A1/A2 pooling are **type-level impossibilities**, not conventions.
- Track A is built, **composed fail-closed, and deliberately unreachable** (no route; an architecture
  test asserts no shipping module imports it). §27 gates its ship on A1 producing a finalist.

---

## 4. Two open decisions — mine to take, reasoning recorded

The owner granted full authority. My reading, for the next session to execute or overturn with
reasons:

**A0 re-run configuration.** The pilot failed because `kimi-for-coding` is a reasoning model that
spent all 8,192 output tokens on `reasoning_content` and emitted no `content`. **Do both**: raise the
cap using `k3-256k` (which has the headroom), and teach the Moonshot adapter to read
`reasoning_content` separately so the split is visible before a run rather than diagnosed after.
Reasoning tokens are already carried on `TokenUsage`; reading the field is the remaining half.

**The model-patch cell on this provider.** Do **not** drop it — that would permanently degrade A0 to
a two-way comparison and lose the one cell §10.6a's bounded patch exists to test. Instead **implement
`generateObject` for the Moonshot adapter** via the endpoint's JSON response mode plus schema
validation. That keeps A0 three-way and removes a `not implemented` that will block other work later.
If the endpoint turns out to have no structured-output mode, fall back to prompted JSON with strict
parsing — and record that as a capability difference between arms, since it is one.

---

## 5. Standing constraints — these are binding

**Security and scope**
- **No desktop takeover.** No visible browser control, Computer Use, Appium/Mac2 interaction,
  AppleScript UI automation, or anything that moves/clicks/types in the owner's session. Headless
  Chromium and CLI-only tests are approved.
- The Kimi key lives at
  `/private/tmp/claude-501/-Users-filipwnek-Projects-designer/<session>/scratchpad/a0.env`, mode
  `600`, outside the repo. **Never** print it, echo it, or write it into any file under the repo. A
  fresh session must re-create it from the owner rather than assume the path survives.
- It is a **subscription** plan. Treat quota as scarce: pilot before scaling, never loop to retry,
  diagnose from recorded outcomes.

**Git**
- Two repos. `apps/server` is a symlink into `.private/glaze-server`. Use `sub_git` (source
  `scripts/sub-git.sh`). Commit inside the submodule first, then
  `git add -f .private/glaze-server <docs>` and `BUMP_SUBMODULE=1 git commit`.
- **Never** `git reset`, broad `checkout`, or blanket staging. Stage exact paths, inspect
  `--name-status` and `--check` before every commit.
- **Never stage** `.private/glaze-ai` or `apps/server/.private/`.

**Subagents**
- Always Opus.
- **Subagents must not run git commands.** Parallel committing agents corrupt each other's history.
  They write and test; the orchestrator commits between rounds.
- Give each agent explicit file ownership when several run at once, and name the files it must not
  touch.
- Tell every agent: **run `pnpm --filter server check-types` explicitly.** The test command's
  `Type Errors  no errors` line covers only `*.types.test.ts` and will NOT catch type errors in
  ordinary test files. This has already cost two commits with a broken `tsc`.

**Quality**
- Comments explain WHY, not what. English only, including all user-visible copy.
- Full-suite runs of `@repo/product` and `render-core`'s timing assertions are **flaky under parallel
  load on this machine**. Four times this session a "failure" vanished on a quiet re-run. Verify
  before attributing, and never widen a threshold to make a flake go away.

---

## 6. Method that has been working

Every substantive defect this session was found by one of three things, and none by reading code
alone:

1. **Building the thing that uses it.** The F0 exit journey found a cross-layer disagreement about
   which snapshot `nativeSnapshotRef` names. Track A found that no published-finalist artifact
   existed. Wiring the module found that compiler diagnostics never reached the repair stage.
2. **Running it for real.** The A0 pilot found a reasoning-model truncation that made "0/12 valid"
   a statement about our cap, not the representation.
3. **An independent agent building a neighbour.** The `native-dsl` arm found the control arm was
   biased *for* itself; the A2 agent found the same arm cannot honour its own capability declaration.

So: prefer building the consumer over auditing the producer, and prefer a small real run over a large
imagined one.

**The recurring failure class worth naming: a fixture that looks correct but makes the question
invisible.** It has appeared at least four times — a placement that placed nothing, a language
contract whose refs did not close, an image handle the codec would reject, an MVE fixture recording a
demoted arm as untested. When a test passes, ask what it would have caught.

---

## 7. Suggested first moves

1. Take the two decisions in §4 — they unblock A0 and remove a `not implemented`.
2. Build **`FinalGenerationPathManifestV1`** and the successor chain (F2). Everything in F3–F5 binds
   to it, and F5's audit is meaningless without it.
3. Build **F5's frozen-path audit** next, against that manifest. It is the most mechanical phase and
   it makes every earlier freeze checkable.
4. Then F2's context assembly (§11), which is the largest remaining implementable block.
5. Keep a running plan doc under `docs/superpowers/plans/` and record every decision with its
   reasoning, as the F1 plan does. A phase whose reasoning is not written down cannot be audited
   later, and §25's whole point is auditability.
