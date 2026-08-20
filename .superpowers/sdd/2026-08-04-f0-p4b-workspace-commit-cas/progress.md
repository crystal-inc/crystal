# SDD ledger — plan: docs/superpowers/plans/2026-08-04-f0-p4b-workspace-commit-cas.md

## Baseline

- Worktree: `/Users/filipwnek/Projects/designer/.worktrees/frontier-design-generation`
- Branch: `feat/f0-p3-canonical-materialization`
- Base: `e1cbb02bf` (`docs(workspace): design P4b commit CAS`)
- Design: `docs/superpowers/specs/2026-08-04-f0-p4b-workspace-commit-cas-design.md`
- Design acceptance: owner delegated remaining research/acceptance decisions to root; root accepted the
  dedicated out-of-Undo Yjs ledger root plus synchronous stable dependency-authority boundary after
  repository inspection, official Yjs documentation research, and a local installed-version probe.
- Execution mode: sequential root-agent TDD; no subagent delegation.
- P4a placement foundation: `COMPLETE / CLEAN` at `452906e8a`.
- Task 10 exact-PNG/macOS set and the worktree-scoped private AI pointer are pre-existing and excluded
  from P4b scope. They must remain unstaged and unmodified by every P4b commit.

## Task 1 — Strict commit, dependency, and receipt contracts

- Status: complete / clean
- Base: `e1cbb02bf`
- RED: focused suite failed 12/12 because the strict commit contract module and exports did not exist.
- Commit: `61f3bb968` (`feat(workspace): define candidate commit contracts`).
- GREEN: focused 28/28; full workspace 50 files / 506 passed + 1 skipped; workspace typecheck and
  lint pass with zero diagnostics; `git diff --check` pass.
- Contract evidence: exact closed capability/owner refs/dependency/read-state/receipt shapes;
  descriptor-safe bounded one-snapshot parsing; deep freeze; canonical ISO/digest/safe-integer
  rules; same owner/run/workspace scope; dependency kind-to-artifact mapping; exact sorted read-set
  correspondence; capability cannot outlive context/decision and decision hash equals its ref.
- Hash evidence: domain-separated fixed capability vector
  `sha256:b82422dedaeb6caf267627d08b045e94ad0daf53f2f9c4eadf7aea3b02d87fb9`,
  13 causal field mutations, and hostile descriptor/live-read proof with zero live reads.
- Five-axis review initially required frozen exported enum arrays, semantic dependency ref mapping,
  same-scope dependency enforcement, read-set-bound dependency-state hashing, decision self-binding,
  ref lifetime containment, and a real fixed vector. All were repaired before commit; final review
  has no Critical or Required finding.

## Task 2 — Relevant-target and placement-state fingerprints

- Status: complete / clean
- Base: `8ee1c7ff9`
- RED: focused unit suite failed 11/11 because the relevant-target and placement-state observers did
  not exist.
- Commit: `333f3b7b0` (`feat(workspace): fingerprint candidate commit state`).
- GREEN: focused 14/14; full workspace 52 files / 520 passed + 1 skipped; workspace typecheck and
  lint pass with zero diagnostics; `git diff --check` pass.
- Relevant-target evidence: ordered top-level roots, exact placement relation/anchor/host/gap,
  current anchor world bounds, or child parent-record/direct-child/layout/relation/anchor state.
  Anchor motion, root/sibling order, parent/layout, and relation mutations change the hash; unrelated
  subtree/root edits outside the slice remain eligible.
- Placement-state evidence: authorization, strict placement-binding hash, cumulative-operation hash,
  placement-suffix hash, relevant-target hash, and every bound root's identity/ordinal/subtree hash
  plus live collision state.
- Property evidence: fixed seeds `84103201` (60 finite anchor translations), `84103202` (60
  non-identity root permutations), and `84103203` (60 cumulative operation mutations), all pass.
- Five-axis review: correctness, readability, architecture, security, and performance clean; no
  Critical or Required finding. The implementation reuses P4a's canonical parsers and hashes and
  adds no mutation path.

## Task 3 — Durable out-of-Undo commit ledger

- Status: complete / clean
- Base: `6fdf26403`
- RED: focused suite failed at module resolution because no ledger or canonical root existed.
- Commit: `25718d834` (`feat(workspace): persist candidate commit receipts`).
- GREEN: focused 13/13; full workspace 53 files / 533 passed + 1 skipped; workspace typecheck and
  lint pass with zero diagnostics; `git diff --check` pass.
- Atomic/history evidence: one explicit Yjs transaction wrote candidate scene + receipt/nonce and
  emitted exactly one update; Undo removed only the scene node, Redo restored it, and both actions
  preserved the exact receipt and consumed nonce.
- Persistence/compatibility evidence: additive known `candidateCommits` root opens fresh and older
  v1 updates without a schema bump; exact canonical receipt replay survives encode/apply hydration.
- Integrity evidence: raw idempotency and nonce digests are domain-hashed as map keys; root fields,
  schema, maps, canonical JSON, receipt key, digest values, one-to-one nonce binding, entry count,
  per-receipt bytes, and aggregate bytes fail closed; checkpoints are owner-bound and one-use.
- Five-axis review initially identified missing receipt-to-nonce totality, forgeable/reusable
  checkpoint risk, and an under-proven byte-bound test. Repairs require every receipt to have exactly
  one nonce, track checkpoint identity in a WeakSet, consume checkpoints once, and cross the real
  4 MiB bound. Final review has no Critical or Required finding.

## Task 4 — Action origin and failure rollback registration

- Status: complete / clean
- Base: `5aea1f451`
- RED: four lifecycle tests failed because the runner exposed no action scope or rollback registrar;
  a fifth regression test then proved outbound Yjs updates were flushed before local commit cleanup
  had fully succeeded.
- Commit: `c90341c6d` (`feat(workspace): add action rollback lifecycle`).
- GREEN: focused atomic/action/network suite 58 passed + 1 skipped; full workspace 53 files / 539
  passed + 1 skipped; workspace typecheck and lint pass with zero diagnostics; `git diff --check`
  pass.
- Lifecycle evidence: the callback receives the exact frozen action origin and an active-only frozen
  rollback capability; registration closes when sync or async callbacks settle; retained and
  microtask-late registration fails; one-argument callbacks remain source compatible.
- Failure evidence: handlers run synchronously in LIFO order before scene rollback for body and
  commit-cleanup failures; one async/throwing handler cannot skip later handlers or scene rollback;
  the primary cause remains authoritative while immutable cleanup evidence and conservative
  `rolledBack: false` surface incomplete cleanup.
- Atomicity evidence: the outbound update buffer remains active through every reversible local
  commit step and flushes last. An injected tracked-origin cleanup failure now rolls back scene and
  sidecars with zero broadcaster sends.
- Five-axis review: correctness, API compatibility, capability confinement, cleanup complexity, and
  maintainability clean; no Critical or Required finding.

## Task 5 — Shared P4a prepare/revalidate/execute internals

- Status: complete / clean
- Base: `b3124f0ac`
- RED: four focused tests failed because no internal preparation/execution capability existed; a
  review regression then proved the first refactor changed the committed-event value observed by a
  caller-supplied runner.
- Commit: `f917395b7` (`refactor(workspace): share candidate execution stages`).
- GREEN: full candidate area 29 files / 323 passed; full workspace 54 files / 543 passed + 1
  skipped; workspace typecheck and lint pass with zero diagnostics; `git diff --check` pass.
- Parity evidence: public and internal paths share the same isolated workspace clone, operation
  executor, result/root/native-id mapping, action label, and second live validation of authority,
  source map, operations, resources, and target state. Existing public diagnostics and the
  caller-supplied runner's committed-event `undefined` value remain unchanged.
- Capability evidence: preparation returns a frozen identity-checked one-use handle with no exposed
  plan. Forged/reused handles fail; execute rebuilds a fresh plan and partial writes remain fully
  owned by the enclosing action rollback.
- Architecture evidence: the two helpers are package-internal direct-module exports and absent from
  both candidate and package public barrels; `applyCandidateOperations` remains the sole public
  candidate mutation entry at this checkpoint.
- Five-axis review: semantics, compatibility, package boundary, performance (still exactly two full
  validation passes), and maintainability clean; no Critical or Required finding.
- Task 6 follow-up: `849b99505` (`refactor(workspace): expose validated execution seam`) adds the
  synchronous package-internal `beforeExecute` boundary after the mandatory second validation and
  before the first target write. Focused parity tests and the subsequent full Task 6 workspace suite
  prove the public executor still has identical results, diagnostics, action events, and rollback.

## Task 6 — Authoritative commit CAS and receipt

- Status: complete / clean
- Base: `849b99505`.
- RED sequence: the commit module was initially absent; the first implementation then exposed a
  same-transaction stale-shadow failure (`invalid-root-binding` because placement could not read the
  root just inserted by the same outer Yjs transaction). A dedicated engine regression failed before
  the authoritative transaction-read repair. Subsequent RED tests exposed nonce-before-dry-run
  ordering, cross-workspace runners, accessor-backed command/resource/authority inputs, stale
  misclassification, cross-owner dependencies, replay-evidence tampering, public test seams, runner
  substitution between dry-run and commit, and the root `erasableSyntaxOnly` integration gate.
- Transaction evidence: `commitAcceptedCandidate` parses one closed resolved command, performs the
  mandatory P4a isolated dry run, serializes final CAS, executes the shared fresh-validation path,
  and writes nonce + receipt inside one explicit action-origin Yjs transaction. Both top-level and
  child-slot success emit exactly one Yjs update and one `Apply AI design` undo item.
- History/persistence evidence: Undo/Redo changes only the candidate scene; receipt and nonce remain
  durable. Replay while undone preserves Redo and returns the byte-identical receipt without an
  authority read, update, or undo growth. Encode/apply hydration preserves exact replay.
- CAS matrix: static operation/placement/binding/dependency hashes; workspace scope and expiry;
  relevant target, dependency state, and placement state; real anchor motion, page-root edits,
  child-order/layout edits, candidate-id collision outside the relevant slice, and unrelated edits
  on another page. Revoked/tombstoned/epoch-mismatched dependencies fail stale; throwing,
  malformed, async, or accessor-backed authority results fail unavailable and write nothing.
- Atomic-failure evidence: partial target execution, a ledger write that mutates then throws, and
  action commit-cleanup failure all restore visible scene, receipt, nonce, and undo/redo depths.
  Pre-execution rejection cases preserve exact encoded state and state vector; rollback after an
  injected post-write failure necessarily advances Yjs causal clocks while restoring logical state,
  which is the existing CRDT rollback invariant rather than a leaked commit.
- Concurrency evidence: identical concurrent calls serialize to one success + one exact replay;
  different keys sharing one nonce serialize to one success + one `capability-used` result, with one
  update, one undo item, and one dependency-authority read.
- Security/review repairs: command and immutable-resource descriptors are snapshotted without
  invoking accessors; dependency refs must share capability owner scope and lifetime; replay checks
  binding-derived roots, parent, and committed snapshot; test fault/clock seams are absent from the
  public barrel; canonical runner provenance prevents cross-document, subclass, shadowed-method,
  and dry-run-to-commit runner substitution. The public export also forced the ledger constructor
  into erasable TypeScript syntax so client/root builds remain valid.
- Engine evidence: transaction-aware SceneGraph node/hierarchy reads use live Y.Map state before the
  observer boundary and the structural-sharing shadow during observer fan-out. Full engine suite:
  210 files / 2,792 passed; the 10k-root batch regression remains well below the quadratic wall.
- GREEN: commit-focused 36/36; ledger + commit 49/49; full workspace 55 files / 581 passed + 1
  skipped; workspace typecheck and lint pass; root `pnpm check-types` passes all 18 tasks; full engine
  210 files / 2,792 passed; `git diff --check` pass.
- Five-axis review: correctness, API/architecture, security, performance, and maintainability have
  no open Critical or Important finding. Task 10's exact-PNG/macOS set and `.private/crystal-ai`
  pointer remain excluded and unstaged.

## Task 7 — Architecture guard, full verification, and closeout

- Status: complete / clean
- Base: `2f6027b0d`.
- Commit: `10e88efb789a1ca004431baafc87ab839b9d8479`
  (`fix(workspace): close P4b commit audit gaps`).
- Architecture evidence: six executable guards prove the two intended public candidate mutation
  boundaries, mandatory delegation to P4a prepare/execute, exclusive ledger-root ownership,
  exclusion from WorkspaceDoc Undo scope, absence of any browser/server request caller before P4c,
  and confinement of the direct-module test seam outside the public barrel.
- Whole-range RED/GREEN repairs:
  - the 2,049th valid receipt originally crossed the 2,048-entry bound and made its own ledger
    unreadable; entry and aggregate-byte preflight tests now reject before either map mutates;
  - an unrelated same-page edit passed the exact P4b target CAS but was then rejected by P4a's
    whole-page frozen hash and the bind-time post-placement hash; `candidate-place` now treats the
    frozen scene hash as provenance/execution input while the live commit records the actual page
    transition and preserves edits outside the exact CAS slice;
  - once live receipt hashes correctly diverged from frozen binder hashes, a valid-grammar mutation
    of only that evidence could replay; ledger schema 2 now stores a bounded canonical nonce binding
    over both receipt key and domain-separated receipt hash, so any receipt-field tamper fails closed
    without changing the normative public receipt shape.
- Capacity/integrity evidence: exact 2,048-entry boundary, real 8 MiB aggregate crossing, per-binding
  byte bound, canonical field set, one-to-one nonce/receipt totality, content-hash binding, hydration,
  Undo/Redo persistence, and rollback checkpoints all pass. Schema 1 populated ledgers existed only
  during F0 development and deliberately fail closed; fresh/older workspaces with an empty optional
  root initialize schema 2 on first successful commit.
- Unrelated-edit evidence: a same-page root-name edit made after dry-run remains present, the accepted
  candidate commits, `previousSnapshotHash` equals the exact edited live page, and
  `committedSnapshotHash` equals the exact final live page rather than the frozen binder proof.
- Fixed-seed property evidence rerun in the full suite: commit fingerprints `84103201`, `84103202`,
  `84103203` (60 runs/property) and placement invariants `84103169`, `84103170`, `84103171`
  (300 runs/property).
- Final GREEN matrix: architecture 6/6; commit 38/38; ledger 15/15; full workspace 56 files / 591
  passed + 1 skipped with zero type errors; workspace check-types PASS; workspace lint PASS with zero
  warnings; root `pnpm check-types` PASS 18/18 with zero cached tasks; `git diff --check` PASS.
- Whole-range specification/security/quality review: no open Critical or Important finding. The
  implementation matches the accepted P4b design and parent §10.9 authoritative-executor rule:
  exact live CAS remains inside the serialized action, failures write nothing, successful replay is
  durable/idempotent, and browser/request orchestration remains reserved for P4c.
- Scope evidence: the index is empty before the scoped Task 7 commit; every edit command in this task
  targeted only the six workspace Task 7 files and the two ledgers. The pre-existing Task 10 exact-PNG
  paths and `.private/crystal-ai` pointer remain unstaged and were never edited by P4b.

## P4b closeout

- Status: COMPLETE / CLEAN.
- Exact accepted implementation/review range:
  `e1cbb02bff8e8fdf3752749563e1098cd7cd6a12..10e88efb789a1ca004431baafc87ab839b9d8479`.
- Next phase: P4c server orchestration and authoritative resolved-object graph/capability issuance.
