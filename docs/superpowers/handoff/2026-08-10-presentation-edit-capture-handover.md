# Handover — presentation and post-insert edit capture, finalization

Written 2026-08-10 for a session with no prior context. This is a stop-point caused by usage, not a
technical blocker. Read this document completely before touching the worktree.

---

## 0. Situation in one paragraph

The full frontier generation stack through deterministic layout is complete. The final
presentation/edit-capture plan has six tasks. Tasks 1–5 are committed. Task 6, the private server
recorder for content-free post-insert edit batches, is implemented in its exact 15-path scope and
has passed focused, affected, full-server, and outer-workspace verification. It is **not committed**
because the last scoped quality re-review was interrupted when this handoff was requested. Do not
infer a pass from the implementation report. The immediate job is to repeat that narrow quality
review, fix any finding if necessary, commit Task 6, then run the plan's final whole-slice review.

Estimated remaining work: roughly **5–10%** of this plan. No feature implementation should remain
unless the interrupted reviewer finds a concrete defect.

---

## 1. Workspace and repositories

- Worktree: `/Users/filipwnek/Projects/designer/.worktrees/frontier-design-generation`
- Superproject branch: `feat/f0-p3-canonical-materialization`
- Outer code/plan head before this handoff document: `0b2104e8f`
- Private server repository: `.private/glaze-server`
- Private server head: `d843c55`
- `apps/server` is a symlink to `.private/glaze-server/apps/server`.
- Local date/time zone at handoff: 2026-08-10, Europe/Warsaw.

Use the private helper when practical:

```bash
source scripts/sub-git.sh
sub_git .private/glaze-server <git arguments>
```

Git writes may require approval. Subagents must not run Git commands. The controller stages exact
paths, checks cached name-status and whitespace, and commits.

---

## 2. Read these in order

1. This handoff.
2. `.superpowers/sdd/2026-08-08-presentation-and-edit-capture/progress.md`
3. `docs/superpowers/plans/2026-08-08-presentation-and-edit-capture.md`
4. `docs/superpowers/specs/2026-08-08-presentation-and-edit-capture-design.md`
5. `.superpowers/sdd/2026-08-08-presentation-and-edit-capture/task-6-brief.md`
6. `.superpowers/sdd/2026-08-08-presentation-and-edit-capture/task-6-report.md`
7. Task 4 and Task 5 reports beside the Task 6 report when checking the vertical integration.

The `.superpowers/sdd/` ledger and reports are ignored working material and are not part of the code
commit. `docs/` is ignored by default even though selected documents are tracked; new handoff files
need `git add -f`.

---

## 3. Completed and committed work

### Private server

```text
d843c55 feat(frontier): publish diversity-only portfolios       Task 4
cfa286a feat(frontier): qualify product candidates without ranking  Task 3
978e8b6 feat(frontier): order presentations by diversity       Task 2
bf7ed40 feat(frontier): freeze product presentation contracts  Task 1
86dad88 fix(frontier): bind shared gate evaluation              prior layout/gate baseline
```

Task 4 passed final spec and quality review after several security hardening rounds. Fresh
controller verification before commit was 72 files / 893 tests, with server check-types, build, and
lint green.

### Outer repository

```text
0b2104e8f docs(frontier): add neutral authority refusal codes
834369c34 docs(frontier): include attended acceptance migration
0b3c85ea2 feat(workspace): capture post-insert edit summaries   Task 5
d36a1e760 docs(frontier): include edit ledger architecture seam
5a2ea82c6 docs(frontier): include eligibility logger wiring
e4de0b1c0 docs(frontier): include eligibility fixture migration
fc87676c6 docs(frontier): correct product eligibility plan scope
```

Task 5 passed final quality review and controller verification: focused 69/69, full workspace 652
passed plus 1 skipped, check-types and lint green, and OneAgent rules synchronized.

---

## 4. Current uncommitted Task 6 state

Task 6 is implemented in exactly these 15 private paths:

```text
apps/server/src/contracts/frontier-edit-capture/postInsertEditBatch.ts
apps/server/src/contracts/frontier-edit-capture/index.ts
apps/server/src/features/frontier-edit-capture/domain/frontier-edit-capture.errors.ts
apps/server/src/features/frontier-edit-capture/domain/ports/edit-capture-store.port.ts
apps/server/src/features/frontier-edit-capture/adapters/outbound/memory-edit-capture-store.adapter.ts
apps/server/src/features/frontier-edit-capture/application/record-post-insert-edit-batch.usecase.ts
apps/server/src/features/frontier-edit-capture/application/read-post-insert-edit-batches.usecase.ts
apps/server/src/features/frontier-edit-capture/frontier-edit-capture.module.ts
apps/server/src/features/frontier-edit-capture/index.ts
apps/server/src/main/compose.ts
apps/server/__tests__/contracts/frontier-edit-capture/postInsertEditBatch.test.ts
apps/server/__tests__/features/frontier-edit-capture/adapters/outbound/memory-edit-capture-store.adapter.test.ts
apps/server/__tests__/features/frontier-edit-capture/application/record-post-insert-edit-batch.usecase.test.ts
apps/server/__tests__/features/frontier-edit-capture/frontier-edit-capture.integration.test.ts
apps/server/__tests__/features/frontier-edit-capture/frontier-edit-capture.composition.test.ts
```

Implemented behavior:

- independent private parser for the exact content-free Task 5 wire descriptor and hash;
- current event-bound acceptance-decision and commit-receipt authority;
- exact principal/scope/run/kind/expiry/ref/hash/candidate/root-set closure;
- exact raw decision/receipt byte length and SHA-256 verification before decode/parse;
- intrinsic typed-array copy that ignores a hostile caller-owned iterator;
- atomic zero-based append per principal-scope/receipt/session;
- exact replay versus divergent idempotency conflict;
- detached, frozen, ordered, three-dimensionally isolated reads;
- singleton store plus scoped recorder/reader, no route and no compose-time IO;
- real offline presentation → non-first acceptance → native commit → Task 5 geometry edit → Task 6
  record/read journey;
- no frontier-run event append, no projection mutation, and no pick/order/acceptance-learning label.

Exact cross-repository contract hash:

```text
sha256:3b95c7621b1c27711e11bbf0779081631c9dafc90101c760b622b24dc738efbb
```

Latest implementer verification after all quality fixes:

- Task 6 focused: **53/53**.
- Private affected: **46 files, 577/577**.
- Full private server outside the Chromium sandbox: **3,469 passed, 5 skipped**.
- Outer workspace: **652 passed, 1 skipped**.
- Server check-types/build/lint: green.
- Workspace check-types/lint: green.
- Exact descriptor and hash equality: green.
- Original named mutations: **10/10 killed and restored**.
- Additional security mutations for raw bytes, iterator masking, typed-error reminting, and deps
  capture: killed and restored; see `task-6-report.md` for the exact table.
- Exact path, whitespace, merge-marker, forbidden-vocabulary, run-event-write, and catch audits:
  clean.

### Important review state

The initial Task 6 spec review returned **SPEC PASS** with zero findings.

The initial quality review found three issues, all subsequently fixed and verified by the
implementer:

1. decision/receipt raw bytes were not checked against ref length and digest;
2. hostile typed errors could be rethrown from the contract parser/reader;
3. outer `deps.*` receiver getters were read outside the sanitized capture boundary.

The fixes also added a regression for hostile `Uint8Array` iterator masking. A final scoped quality
re-review was started but **interrupted before returning a verdict** at the user's request. This is
the only missing per-task review gate.

---

## 5. Exact immediate next action

Dispatch a fresh, read-only reviewer for only the final Task 6 quality residuals. Do not reopen the
whole spec review.

Suggested reviewer instruction:

```text
Final scoped Task 6 quality re-review only. Verify:
1) exact raw decision/receipt byteLength and sha256 before decode/parse;
2) intrinsic Uint8Array copy ignores hostile iterator/subclass behavior;
3) parser, sealer, recorder, and reader remint fixed-message errors and never rethrow attacker/store
   owned typed errors;
4) outer deps, methods, and receivers are descriptor-captured once, preserve receiver, and are never
   reread after await;
5) the fixes do not regress current authority, atomic store, idempotency, or reader isolation.
Run minimal reproductions/tests. Do not edit files and do not run Git. Return QUALITY PASS or ranked
concrete findings with locations.
```

If it returns findings, use one bounded fix wave and one scoped re-review. If it returns
`QUALITY PASS`, continue directly to controller verification and commit.

---

## 6. Controller verification and Task 6 commit

Run from the assembled outer worktree unless a command states otherwise.

### Protocol equality

```bash
pnpm exec tsx -e "import { POST_INSERT_EDIT_BATCH_CONTRACT_HASH as workspaceHash } from './packages/workspace/src/operations/candidate/postInsertEditContract'; import { POST_INSERT_EDIT_BATCH_CONTRACT_HASH as serverHash } from './apps/server/src/contracts/frontier-edit-capture/postInsertEditBatch'; if (workspaceHash !== serverHash) throw new Error('post-insert edit contract drift')"
```

The sandbox may deny the `tsx` IPC socket with `listen EPERM`; rerun this exact command with
approval. Also compare canonical descriptor JSON, not only the hash, as recorded in the report.

### Focused and affected verification

```bash
pnpm --filter server test -- \
  __tests__/contracts/frontier-edit-capture/postInsertEditBatch.test.ts \
  __tests__/features/frontier-edit-capture/adapters/outbound/memory-edit-capture-store.adapter.test.ts \
  __tests__/features/frontier-edit-capture/application/record-post-insert-edit-batch.usecase.test.ts \
  __tests__/features/frontier-edit-capture/frontier-edit-capture.integration.test.ts \
  __tests__/features/frontier-edit-capture/frontier-edit-capture.composition.test.ts

pnpm --filter server test -- \
  __tests__/contracts/frontier-edit-capture \
  __tests__/features/frontier-edit-capture \
  __tests__/features/frontier-portfolio \
  __tests__/features/frontier-run

pnpm --filter server check-types
pnpm --filter server build
pnpm --filter server lint
pnpm --filter @repo/workspace test
pnpm --filter @repo/workspace check-types
pnpm --filter @repo/workspace lint
```

Inspect exact status and diff before staging. The private dirty set must be the 15 Task 6 paths plus
the inherited path listed in §8, and nothing else.

Stage only the exact 15 paths from §4, then:

```bash
git -C .private/glaze-server diff --cached --name-status
git -C .private/glaze-server diff --cached --check
git -C .private/glaze-server commit -m "feat(frontier): record post-insert edit summaries"
```

After the commit, update the ignored progress ledger with the resulting private commit id.

---

## 7. Final whole-slice work after Task 6 commit

Nothing below is optional; it is the plan's final gate.

1. Run complete packages from the assembled worktree:

   ```bash
   pnpm --filter server test
   pnpm --filter server check-types
   pnpm --filter server build
   pnpm --filter server lint
   pnpm --filter @repo/workspace test
   pnpm --filter @repo/workspace check-types
   pnpm --filter @repo/workspace lint
   pnpm --filter @repo/renderer test
   pnpm --filter @repo/renderer check-types
   pnpm --filter @repo/renderer lint
   ```

   Chromium tests can fail inside the macOS sandbox with `MachPortRendezvousServer: Permission
   denied`. The last approved full-server run passed outside that restriction. If reproduced,
   rerun the identical command with approval and record both outcomes.

2. Repeat the exact Task 5 ↔ Task 6 descriptor/hash equality command.

3. Run the product vocabulary audit from the plan and manually adjudicate every hit:

   ```bash
   rg -n "recommended|rankedCandidateRefs|leaderQuality|qualityMargin|qualityVector|floorKind" \
     apps/server/src/features/frontier-portfolio \
     apps/server/src/features/frontier-edit-capture \
     apps/server/src/features/frontier-run/application/present-frontier-portfolio.usecase.ts \
     packages/workspace/src/operations/candidate/postInsertEdit*
   ```

4. Run the privacy sentinel suite and serialize representative batches. Recursively scan for the
   exact prompt, thesis, text, paint, resource, variable, node-payload, pick, and
   presentation-order sentinels.

5. Confirm exact outer/private Git state, `diff --check`, and the private `.private/glaze` index
   entry. Do not stage inherited dirt.

6. Generate exact outer and private commit-range review packages. Dispatch one fresh whole-slice
   reviewer against the approved design, full plan, ledger, mutation evidence, protocol equality,
   vocabulary audit, and privacy sentinels. Required verdict: `FINAL REVIEW APPROVE` or ranked
   actionable findings.

7. Resolve final findings with at most one bounded final fix wave and one scoped re-review, as the
   plan requires.

8. Update `.superpowers/sdd/2026-08-08-presentation-and-edit-capture/progress.md` with exact command
   results, counts, skipped live tests, outer/private heads, contract hash, expected dirt, reviewer
   verdict, and any intentionally frozen research vocabulary.

No push or PR was requested in this session. Do not infer authorization to push.

---

## 8. Preserved dirt — never stage it

Outer expected dirt:

```text
 M .private/glaze-ai
 M .private/glaze-server
```

Private inherited untracked path:

```text
apps/server/.private/glaze-server/apps/server/src/features/frontier-qualification/frontier-qualification.module.ts
```

Also preserve the private `.private/glaze` working symlink/typechange and its existing index entry.
Never use broad staging. Never stage:

- outer `.private/glaze-ai`;
- outer `.private/glaze-server` pointer;
- private `.private/glaze` working change;
- private `apps/server/.private/`.

Before the Task 6 commit, the only additional private dirty paths should be the exact 15 paths in
§4.

---

## 9. Working method and stop conditions

- Continue `superpowers:subagent-driven-development`: implementer → spec review → quality review →
  bounded fix → scoped re-review.
- Task 6 spec review is already complete and passed; only repeat the interrupted quality re-review.
- Subagents may edit and test only when explicitly assigned; they do not perform Git operations.
- The controller performs fresh verification after review, exact staging, and commits.
- Use `apply_patch` for edits.
- Use `rg`/`rg --files` for searches.
- Do not weaken exact checks to satisfy fixtures. Repair fixtures when production authority is right.
- Treat comments and reports as assertions: record only behavior verified by execution.
- Stop only for a real scope expansion, missing authority, destructive action, or external approval.

The work is very close to complete, but it is not complete until Task 6 has `QUALITY PASS`, is
committed, and the final whole-slice reviewer returns `FINAL REVIEW APPROVE`.
