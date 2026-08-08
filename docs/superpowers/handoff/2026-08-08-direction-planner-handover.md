# Handover — the direction-planner plan, mid-execution

Written 2026-08-08 for a session with **no prior context**. Read this file top to bottom before
touching anything. It is written to be sufficient on its own; every other document it names is
optional depth, not a prerequisite.

---

## 0. The one-paragraph situation

The frontier design-generation programme **pivoted from research to product** earlier today. The
research apparatus is frozen. The product goal is one vertical: **a prompt becomes editable native
nodes on the canvas**, and the first missing piece is a **direction planner** — the thing that turns
one prompt into several *structurally distinct* design directions a human can choose between. There
is an approved spec, an approved plan, and a subagent-driven-development loop **currently mid-flight
at Task 2 of 5**. Your job is to finish the loop, then write and execute the four plans that follow.

You have full decision authority. The owner's standing instruction is: **work continuously, commit
when warranted, do not stop to ask.**

---

## 1. Read these, in this order

| # | Path | Why |
|---|---|---|
| 1 | this file | state, constraints, method |
| 2 | `.superpowers/sdd/2026-08-08-direction-planner/progress.md` | **the ledger — the authoritative record of what is done.** Trust it and `git log` over anything else, including this file, if they disagree |
| 3 | `docs/superpowers/plans/2026-08-08-direction-planner.md` | the plan under execution (666+ lines, 5 tasks) |
| 4 | `docs/superpowers/specs/2026-08-08-product-generation-path-design.md` | the product spec, 16 decisions, supersedes the research programme's §25 |
| 5 | `docs/superpowers/research/2026-08-08-*.md` | six notes grounding the spec's decisions (~5,100 lines). Read on demand, not upfront |

`docs/` is **git-ignored**. Stage anything there with `git add -f`. That is deliberate and is why
these documents are local-only.

---

## 2. Where execution stands, exactly

Branch: `feat/f0-p3-canonical-materialization` (superproject). All code lives in the **private
submodule** `.private/glaze-server`, surfaced at `apps/server`.

Submodule commits for this plan, **all pushed to `origin/main`**:

```
b3df54d  fix(frontier): validate the diversity refusal threshold and pin its boundary   ← Task 2 fix round 1
bfb9f61  feat(frontier): refuse a direction set that differs only in palette            ← Task 2
2c171a6  docs(frontier): stop the reseal comments claiming single-cause failures        ← Task 1 (my own fix)
83fb710  docs(frontier): correct the reseal mechanism and drop its false necessity claim
9f85c0f  test(frontier): cover the direction set's envelope strictness and parse hardening
0f0a22a  feat(frontier): the direction set, paired with its language contract           ← Task 1
```

Measured state at `b3df54d`: **40/40 tests in the plan's scope**; full server suite **2323 passed /
5 skipped / 0 failed**; `check-types` 0; `lint` 0.

| Task | State |
|---|---|
| 1 — `DirectionSetV1` artifact | **COMPLETE**, closed after 2 fix rounds |
| 2 — structural diversity screen | implemented, reviewed (spec 7/7, quality changes-needed), **fix round 1 applied at `b3df54d`** — the **scoped re-review of that fix round was never run** |
| 3 — frozen planner policy | **not started.** Brief generated and my plan text already pre-flighted and amended (four defects fixed — see §6) |
| 4 — planner port + LLM adapter | not started |
| 5 — realizer consumes a direction | not started |

### THE IMMEDIATE NEXT ACTION

Dispatch the **scoped re-review of Task 2's fix round 1**. Everything it needs already exists:

- diff: `.superpowers/sdd/2026-08-08-direction-planner/task-2-fix1.diff` (426 lines, `bfb9f61..b3df54d`)
- the implementer's fix report: the appended section of `.superpowers/sdd/2026-08-08-direction-planner/task-2-report.md`

Four findings were dispatched and the implementer reports all four fixed. **Verify by execution, not
by reading** (see §5):

- **F1 (Important)** — the threshold was unvalidated and its boundary unpinned: `NaN` gave
  `distinct: true` while recording `threshold: NaN` and reporting success, and flipping `>` to `>=`
  left all 36 tests green. Fix renamed `maxStructuralOverlap` → `refuseAtOverlap`, compares `>=`,
  and throws `DirectionDiversityThresholdInvalidError` for non-finite or out-of-`[0,1]` input.
  Verify: restore `>` and confirm a *boundary* row fails; delete the validation and confirm exactly
  the intended test fails; confirm `refuseAtOverlap: 1` refuses literal duplicates and nothing else;
  confirm the new error class really matches the seven sibling `frontier-*` domains it claims to
  follow, that `QualificationCalibrationInvalidError` is the closest analogue, and that
  `httpStatus = 500` matches `SourceRepairMisconfiguredError`.
- **F2 (Minor)** — an over-claiming clause removed. Confirm the replacement is *true*, not merely
  weaker, and that no new comment in the diff overstates the code.
- **F3 (Minor)** — `Object.freeze(byField)` now asserted. Delete the freeze; exactly that test must fail.
- **F4 (Minor)** — the unreachable `union === 0 ? 1 :` branch removed, replaced by a comment stating
  the algebra. Verify the algebra and that nothing can now divide by zero, **including
  empty-vs-nonempty**, which the early return does not cover.

Also adjudicate the concern the implementer raised rather than hid: inverting the parameter's sense
moved the degenerate configuration from `1` to `0`, because every pair reaches overlap ≥ 0, so
`refuseAtOverlap: 0` refuses even pairwise-disjoint structure. Their argument is that this is honest
where the old `threshold: 1` was plausible-and-silent. **I agree with that reasoning, and Task 3
should bound the value the policy publishes** — see §6(e), which is not yet in the plan.

The re-review is round 1's second half, so on a clean verdict Task 2 closes and you proceed to
Task 3. Fix rounds are capped at 5 per task.

---

## 3. The method being followed

`superpowers:subagent-driven-development`, exactly as its skill describes. Per task:

1. `scripts/task-brief <plan> <N>` → a brief file. **Pre-flight the brief yourself before
   dispatching** (this has paid for itself every single time — see §6).
2. Dispatch **one** implementer subagent. Never two in parallel. Record BASE (`rev-parse HEAD`) first.
3. Hand the reviewer a **diff file**, never inline diff text — generate it with `sub_git … diff -U10 BASE..HEAD`
   redirected to a uniquely named file under the plan's workspace.
4. Task review must return **two** verdicts: spec compliance and quality.
5. Fix loop: rounds 1–3 resume the same implementer (`SendMessage` with its agent id); rounds 4–5 a
   fresh implementer on a stronger model. Each round is one fix dispatch + one scoped re-review.
6. Append to the ledger after every step.

Workspace for this plan: `.superpowers/sdd/2026-08-08-direction-planner/` (git-ignored). It holds the
ledger, briefs, reports, review packages, diffs. **Another plan's directory is not yours.**

Skill scripts live at
`/Users/filipwnek/.claude/plugins/cache/claude-plugins-official/superpowers/6.2.0/skills/subagent-driven-development/scripts/`.

Model choice: the owner's standing preference is **Opus for every subagent** — never haiku or sonnet,
regardless of what the skill's cost guidance suggests.

**The plan carries assertion CONTRACTS, not test code.** Implementation code appears in full; test
*intent* appears as "must assert / must break it" rows with exact fixture data, and the implementer
writes the assertions in a tool that runs them. This is deliberate: in the previous plan I wrote
finished test code I had never executed and four of four Important findings traced to it. Do not
regress to writing test code in plans.

---

## 4. The dominant defect class — read this before writing anything

Across Tasks 1 and 2 there were **eleven defects and every one was a comment or record claiming more
than the code provides. Zero were in implementation.** Concrete instances:

- a helper's doc claimed zod skips `superRefine` whenever a base parse fails — true for a *missing*
  key, false for an *extra* key (`unrecognized_keys` is dirty, not aborted);
- the same doc claimed the helper was *necessary*; neutering it left the suite green with every
  mutation still isolating;
- "resealing would change nothing" for a top-level extra key — a probe showed 1 issue without it and
  2 with it;
- "an adjacent-pair scan misses (0,2)" and "a three-way duplicate set would pass" — false; an
  adjacent scan reports 2 offending pairs and still refuses. The set that actually slips through has
  its duplicates **first and last**;
- `AESTHETIC_FIELDS` listed 2 of 9 fields while its comment claimed the split was "explicit rather
  than implied by omission";
- "with no false accusations" — unprovable at any threshold below 1.

Two of those were mine in the *plan text*, and one was mine in the *ledger*, which I then had to
correct. The rule now binding every dispatch:

> **A comment that explains WHY must be verified the same way an assertion is.** If you write that
> some safeguard is necessary, that a failure has one cause, or that removing something changes
> nothing — make that edit, run the suite, and only then write the sentence. If you cannot prove it,
> do not write it.

A counterfactual traced by *reading* is a hypothesis. Three of us — implementer, reviewer, and me —
propagated one wrong claim before an empirical check settled it.

---

## 5. Method lessons worth carrying (each cost something)

- **A fixture chosen to be maximally different is the worst probe for a leak**, because the leak has
  nothing to add. Two *different* palettes each contribute one unshared token, so an
  aesthetic-leak assertion scored identically whether or not aesthetics leaked. It bites only when one
  side's aesthetic **equals** the other's. Same shape: symmetry over four disjoint lists is vacuous,
  since 0 is symmetric under any lopsided denominator.
- **Compute one fixture by hand before trusting an acceptance row.** Task 2's plan contained two
  mutually-masking errors (a max-vs-mean measure and an impossible threshold assertion) that made an
  acceptance criterion unsatisfiable; neither was visible without arithmetic.
- **Verify symbol existence and type assignability with the tool, not from memory.** `ProviderId`'s
  brand is optional so a plain `string` is assignable; `ModelId`'s is required so its cast is
  load-bearing. I checked that with `tsc` rather than asserting it.
- **A test over prose is a change detector wearing a guarantee's clothes.** Never assert what a doc
  comment says.
- **Mutation attribution should be reported as measured, not tuned.** A mutation breaking several
  tests is a fact about coupling; adjusting the mutation to look clean hides it.

---

## 6. Task 3 is pre-flighted — four amendments already in the plan, one still owed

Already fixed in `docs/superpowers/plans/2026-08-08-direction-planner.md`:

(a) the policy field renamed `maxStructuralOverlap` → `refuseAtOverlap`, matching Task 2.
(b) acceptance criterion 5 no longer demands "a test asserts the field's doc says it comes from
`listModels()`". The contract enforces **presence** and nothing more — no schema can tell a measured
model name from an invented one — and the measurement obligation moves to Task 4, pinned there
against a real `listModels()` response.
(c) the `as ProviderId` cast dropped (verified unnecessary); `as ModelId` kept and documented as a
**typing bridge across a required brand, not a verification**.
(d) `StableCodeSchema` added to the Interfaces line; the hash helper matches Task 1's style.

**(e) STILL OWED, from Task 2's closing concern:** the pure diversity module accepts the whole unit
interval because its own semantics are total, but `refuseAtOverlap: 0` refuses every set including
pairwise-disjoint structure. **The policy contract is the right place to exclude the useless end** —
bound it to a positive value rather than `UnitIntervalSchema` as written, with the reason recorded.
Do this when you brief Task 3.

---

## 7. Standing constraints — all still binding

**Security / scope**
- **No desktop takeover.** No visible browser control, no Computer Use, no Appium/Mac2 interaction,
  no AppleScript UI automation.
- The Moonshot/Kimi API key lives at **`~/.config/glaze/a0.env`, mode 600, outside any repository**.
  Never print, echo, or write it into a file under the repo. It is a **subscription** surface, not
  metered, so it cannot close the priced-provider gate. (It appeared in an earlier transcript; rotate
  if that transcript ever leaves the machine.)
- Treat provider quota as scarce: pilot before scaling, never loop to retry.

**Git**
- `apps/server` is a **symlink into `.private/glaze-server`**. Editing under `apps/server` commits to
  that private repo, not to `glaze`. Always: `source scripts/sub-git.sh` then
  `sub_git .private/glaze-server <cmd>` — the helper strips exported `GIT_DIR` so a hook context
  cannot make git operate on the superproject.
- **Do not stage the submodule pointer.** `.githooks/pre-commit` unstages a pointer bump and aborts
  if it was the only staged change. Pushing the private repo's `main` dispatches
  `.github/workflows/bump-server-submodule.yml`, which opens the bump PR on its own.
- **Never** `git reset`, a broad `checkout`, or blanket staging. Stage exact paths; inspect
  `--name-status` and `diff --cached --check` before every commit.
- Never stage `.private/glaze-ai` or `apps/server/.private/`. Both currently show as modified/untracked
  and should be **left alone**.
- **Subagents must not run git commands** — let them write and test; you commit between rounds.
  (Parallel committing subagents have corrupted each other's commits in this repo before.)
- Commit messages: title only, no body, **no `Co-Authored-By`**.

**Verification gotcha that has bitten repeatedly**
- `pnpm --filter server test` prints `Type Errors  no errors` — that line covers **only
  `*.types.test.ts`** and the command can exit non-zero while printing it. Always run
  `pnpm --filter server check-types` **explicitly**, and capture exit codes directly rather than
  through a pipe (`grep -c` and `tail` mask them).

---

## 8. What comes after this plan

Four further plans, in dependency order, each named in the plan's scope check and none yet written:

1. `2026-08-08-per-section-realization.md` — decompose realization per section with per-step validation.
2. `2026-08-08-gate-repair-edge.md` — Tier A/B gate findings currently feed nothing; wire them into a
   bounded repair loop with **detailed** feedback (research: detailed beats binary by ~24 points, and
   generate-check-repair moved human pass rate 23.4% → 89.6%).
3. `2026-08-08-layout-solver.md` — deterministic geometry after generation.
4. `2026-08-08-presentation-and-edit-capture.md` — order candidates by **diversity with no quality
   claim**, and capture **edits, not picks**.

Three spec decisions constrain that work and are not up for rediscovery:

- **No automated quality ordering, ever.** Judges sit at ~50% on close pairs, and below a
  selector-quality threshold of ≈0.567 diverse candidates are *actively harmful*. A human picks.
  **Never add an aesthetic scorer** — aesthetic alignment dropped unconventional-instruction
  following from 96.5% to 38.1%.
- **Collect edits, not picks.** Ranking feedback on UI designs agrees at 49.2% (chance), and training
  on it made the generator worse than its own baseline.
- **Determinism is not available.** 1,000 temperature-0 requests produced 80 unique completions
  (batch composition), so durability **records** model outputs rather than replaying them. And the
  Moonshot coding surface rejects any temperature but its own, so sampling is a frozen-policy field,
  absent by default.

## 9. Loose ends outside this plan

- Ledger item: fix the double re-export in `apps/server/src/features/frontier-authoring/index.ts`
  (`./compiler` exported both explicitly and via `export *`).
- The F3 judge-port SDD loop is **suspended at Task 2 of 5** with the reason recorded in
  `.superpowers/sdd/2026-08-08-f3-judge-port/progress.md`. It belongs to the frozen research
  apparatus — do not resume it.
- `samplingDiversityAndRefinementPolicyHash` bundles policies settled by different research phases,
  so a freeze in one invalidates another's evidence. Reported, not fixed; irrelevant to product work
  but do not "tidy" it.
