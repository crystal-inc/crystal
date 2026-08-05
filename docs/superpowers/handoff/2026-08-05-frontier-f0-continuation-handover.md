# Frontier Design Generation F0 — continuation handover (supersedes 2026-08-04)

**Prepared:** 2026-08-05, Europe/Warsaw
**Worktree:** `/Users/filipwnek/Projects/designer/.worktrees/frontier-design-generation`
**Active objective:** autonomously bring the whole Frontier Design Generation Phase F0 to actual,
spec-compliant completion with TDD, independent review, full verification, and no weakened or
invented authority.

This supersedes `2026-08-04-frontier-f0-continuation-handover.md`. Everything that handover said
about P4a/P4b/P4c Tasks 1–6, the preserved Task 10 / EXT-2 working set, and the operational rules
still holds. What changed: **P5 is now `IMPLEMENTED`.**

## 1. Resume summary

P5 is complete and committed across nine plan tasks. The correct next sequence is:

1. design and implement **P6** (copy-risk substrate);
2. run the real P5/P6 authority conformance suite and close **P4c Task 7** / P4;
3. complete the remaining F0 work — **P1**, **P7**, and the open macOS product half of **Task 10**;
4. wire the synthetic **end-to-end F0 exit journey**;
5. run a requirement-by-requirement **F0 completion audit**.

Do not replace P6 with deterministic pass fakes, transported booleans, or permissive production
defaults. P4c still fails closed until the real P6 adapter is registered — which is correct.

## 2. Exact repository state

### Parent worktree

- Branch: `feat/f0-p3-canonical-materialization`
- HEAD: `985bf90a4` — `feat(frontier): close P5 qualification substrate`
- Working tree: intentionally dirty ONLY with the pre-existing `.private/glaze-ai` pointer and the
  complete Task 10 / EXT-2 set — **25 entries, byte-identical to the 2026-08-04 handover.**

P5 parent commits, oldest first:

```text
a67ab9f20 docs(frontier): accept P5 qualification design
7637214a0 feat(frontier): record P5 qualification contracts
aad011f4a feat(frontier): record P5 derived-state validator
c7df6e3ec feat(frontier): record P5 calibration authority
cf0f8b11c feat(frontier): record P5 evidence resolution
af03ebda7 feat(frontier): record P5 Tier A runner
79f644ac1 feat(frontier): record P5 Tier B detectors
a5e1243c6 feat(frontier): record P5 human-attested floor
70a978ca3 feat(frontier): record P5 production authority wiring
985bf90a4 feat(frontier): close P5 qualification substrate
```

### Private server repository

- Path: `.private/glaze-server`, branch `main`, HEAD `5070c75`
- Working tree clean except a **pre-existing** untracked `apps/server/.private/glaze` symlink dated
  2026-07-29. It is not P5's and must not be staged.
- Parent pointer matches HEAD exactly.

P5 private commits, oldest first:

```text
6151964 feat(frontier-qualification): add strict qualification contracts
1db1637 feat(frontier-qualification): recompute qualification derived state
e433a18 feat(frontier-qualification): verify detector calibration evidence
fb76e09 feat(frontier-qualification): resolve verified qualification evidence
701133d feat(frontier-qualification): run fail-closed Tier A invariants
15b6a5c feat(frontier-qualification): run calibrated Tier B detectors
1bcbf09 feat(frontier-qualification): verify the human-attested readiness floor
4a5e268 feat(frontier-qualification): register the production qualification authority
5070c75 fix(frontier-qualification): build findings through their contract
```

### Private AI repository

Unchanged from the previous handover: branch `codex/f0-ai-engine-contract-sync`, HEAD
`7a12cac`, internally clean, parent pointer intentionally dirty. **Do not stage, reset, or absorb
it.**

## 3. What P5 delivers

Authority: `docs/superpowers/specs/2026-08-04-f0-p5-qualification-design.md`,
`docs/superpowers/plans/2026-08-04-f0-p5-qualification.md`,
`.superpowers/sdd/2026-08-04-f0-p5-qualification/progress.md`.

- eight strict, bounded, deep-frozen contracts; `DesignDisciplinePolicyV1.policyHash` is derived and
  verified, so a policy cannot claim a hash it does not have;
- a total derived-state validator implementing §6.1/§6.2/§6.3 including the full §17.3 readiness
  mapping;
- the exact one-sided Clopper–Pearson bound by deterministic bisection on NIST's defining equation,
  with `certificateSatisfies` recomputing every claimed bound — a raw observed rate is proven
  insufficient by test;
- evidence resolution that reads, re-digests, and strictly parses the whole graph itself, consuming
  no object P4c parsed;
- a total Tier A runner covering §17.1, with A1/A8/A10 proven by hydrating the qualified snapshot
  through the SHARED executor path (no second interpreter);
- 17 Tier B detectors — **13 blocking** on `deductive-exact` certificates, 4 diagnostic for want of
  a labelled corpus — every count scoped to candidate-created nodes;
- the `human-attested` floor with three-way principal equality and five freshness rules;
  `calibrated-proxy` is rejected outright because B0 has not run;
- the production authority registered in `composeContainer`, with a source-level guard that the
  fail-closed placeholder is gone.

**Verification at closeout:** server 102 files, 874 tests pass, no type errors; typecheck,
`lint --max-warnings 0`, production build, and OpenAPI export pass. Upstream suites P5 consumes:
`@repo/workspace` 56 files / 591 pass + 1 skipped; `@repo/engine` 210 files / 2792 pass.

### Design corrections recorded during execution

Six, all in the ledger's "Design corrections found during execution" section and in the design where
they change a contract. The two worth knowing before touching P6:

1. **Content-addressed artifacts cannot bind each other by digest.** The readiness decision and the
   candidate reference each other, so digest equality is unsatisfiable. The binding uses
   `initialCanonicalRenderHash` plus logical identity instead (design §9.2.1). **P6 will hit the
   same shape** with its decision/evidence artifacts — check for the cycle before writing the rule.
2. **A failed hydration silently disables every geometry and text detector.** Text scenes without
   their fonts fail resource closure, `graph` goes null, world boxes collapse to zero, and detectors
   "pass" by never running. The Tier B test helper now asserts `view.failure === null`. Any P6 test
   that leans on a hydrated scene needs the same guard.

## 4. Where P6 plugs in

- Port: `.private/glaze-server/apps/server/src/features/frontier-run/domain/ports/copy-risk-authority.port.ts`
- Current call: `.../application/resolve-accepted-candidate-graph.ts` (already passes `contextRef`,
  `decisionRef`, `decision`, `policyRef`, `policy`, `qualificationBinding`, `reader`, `nowIso`)
- Fail-closed placeholder: `.../adapters/outbound/unavailable-commit-authorities.adapter.ts`
- Production wiring: `.../frontier-qualification.module.ts` is the pattern to copy — register the
  module AFTER `registerFrontierRunModule` in `src/main/compose.ts` so it replaces the placeholder.

**Reuse from P5, do not re-author:** `contracts/frontier-qualification/bounded-parse.ts` (bounded
clone + freeze + shared scalar schemas), `domain/calibration/*` (the Clopper–Pearson bound and the
certificate authority are already general — P6's precedent-corpus calibration is exactly the
`sampled-clopper-pearson` path), `domain/derived-state.ts`'s violation/assert shape, and the
`_evidenceGraph` fixture.

**Known unresolved spec issue (carried forward):** F0 demands P6 calibration but no F0 bullet
creates the curated precedent corpus. Implement the full substrate and the deterministic
conformance/calibration machinery, keep any corpus-dependent modality fail-closed, and record
exactly what labelled evidence would make it eligible. Do not call fixtures a production
calibration.

## 5. Remaining F0 status

| Slice | State | Remaining |
|---|---|---|
| EXT-1 | complete | final whole-F0 regression only |
| EXT-2 | implemented, proof in the preserved Task 10 set | commit/close Task 10 + macOS product gate |
| P1 | partial skeleton; price table intentionally empty | plan, one real priced server path, signed anchor, durable preflight, measured smoke |
| P2 | committed and heavily tested | final P1 reconciliation proof + whole-F0 audit |
| P3 | P3a + P3b Tasks 1–9 complete | Task 10 macOS half and closeout |
| P4 | P4a/P4b complete; P4c Tasks 1–6 complete | P6 conformance and P4 closeout (Task 7) |
| **P5** | **`IMPLEMENTED`** | its `COMPLETE / CLEAN` transition happens inside P4c Task 7 |
| P6 | not planned/implemented | full copy-risk substrate and honest calibration state |
| P7 | not planned/implemented | fixture adapters, seven-path discriminant/hash validation, deterministic normalization; paid/model patch mode disabled |

F0 exits only when a synthetic extension candidate is created detached, legally placed into a frozen
target, rendered in context, attested by an authenticated human, accepted, committed once, undone
once, and rejected after relevant target drift — and every frozen V1 capability has its required
parity artifact. Passing unit suites alone does not prove this exit.

## 6. Operational rules — unchanged and still binding

- **No GUI/mouse/keyboard automation.** No visible browser control, Computer Use, Appium/Mac2
  interaction, or AppleScript UI automation. Headless Chromium and CLI-only runs are approved and
  have been used successfully throughout.
- Prefer in-process Fastify injection, headless runners, Rust tests, and direct APIs.
- Always stage **exact paths**; inspect `git diff --cached --name-status` and
  `git diff --cached --check` before committing. Never `-A`, never `-u`, never `.`.
- Never `git reset --hard`, broad checkout/revert, or blanket staging.
- Parent submodule-pointer commits use `BUMP_SUBMODULE=1 git commit …` after staging only the exact
  pointer plus its evidence ledger. `docs/` and `.superpowers/` are gitignored, so evidence commits
  need `git add -f`.
- Run git inside a submodule through `source scripts/sub-git.sh; sub_git .private/glaze-server …`.
- **Never stage** `.private/glaze-ai`, the Task 10 / EXT-2 set, or `apps/server/.private/`.
- Check `df -h /System/Volumes/Data` before anything that builds. Rust/Metal targets are the large
  reclaimable artifacts; do not start a build under ~2 GiB free.

## 7. Fast resume checklist

```text
cd /Users/filipwnek/Projects/designer/.worktrees/frontier-design-generation
git status --short                          # expect exactly 25 entries
git rev-parse HEAD                          # expect 985bf90a4
git -C .private/glaze-server rev-parse HEAD # expect 5070c75
df -h /System/Volumes/Data
```

Then read, in order: this handover; `docs/superpowers/plans/2026-07-26-f0-plan-map.md`; the P5
design + ledger (for the reusable machinery and the six recorded corrections); the P4c design §4 and
§10 (for the exit condition P6 must satisfy); architecture spec §11.4, §23.5 and §17.3.

The first implementation action is the P6 design and plan. The first code action is a causal failing
P6 contract test, not production wiring.
