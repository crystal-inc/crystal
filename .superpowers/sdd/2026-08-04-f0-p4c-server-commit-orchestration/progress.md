# P4c Server Commit Orchestration — Progress

## Status

`IN PROGRESS` — Tasks 1–6 complete and committed; Task 7 next.

## Accepted basis

- Design: `docs/superpowers/specs/2026-08-04-f0-p4c-server-commit-orchestration-design.md`
- Plan: `docs/superpowers/plans/2026-08-04-f0-p4c-server-commit-orchestration.md`
- P4a: `COMPLETE / CLEAN`
- P4b: `COMPLETE / CLEAN`

## Current task

- Task 7 — production P5/P6 authority conformance and P4 closeout (TDD).

## Scope guard

- `.private/crystal-ai` and the complete uncommitted Task10 exact-PNG set are unrelated and must remain
  untouched and unstaged.
- P4c implementation lives in `.private/crystal-server`; only the private-repository pointer, these
  P4c evidence documents, and the exact P4b architecture allow-list may change in the parent
  worktree.

## Research record

- AWS idempotent APIs: caller-provided token, same-token semantic replay, changed-intent conflict.
- W3C WebAuthn: user presence and verification are distinct; P4c uses an injected, intent-bound
  attended-interaction verifier rather than treating login as fresh user action.
- PostgreSQL explicit locking: production dependency stability uses short transaction-scoped locks
  in deterministic order, never a session lock held across user interaction.

## Verification log

- Task 1 red: missing commit contract module plus 10 reducer failures proved the pre-existing
  acceptance event admitted pre-terminal/stale/duplicate causality and had no commit audit member.
- Task 1 green, private server commit `40e669f`:
  - strict, bounded, deep-frozen acceptance-intent, attended-evidence, and browser commit contracts;
  - domain-separated acceptance-intent hashing;
  - exact closed acceptance and commit event fields;
  - terminal/context/manifest/recommendation/ref/expiry validation;
  - same-key/same-causality replay with changed-intent conflict;
  - exact acceptance → capability → decision → receipt causality;
  - post-terminal context/recommendation immutability.
- Targeted: 31/31 tests pass.
- Full server: 83 files, 599 tests pass (Chromium headless outside sandbox; no GUI interaction).
- Server typecheck, lint, and production build pass.
- Task 2 red: missing resolver/authority ports; subsequent regression proved that using accumulated
  projection comparison refs incorrectly mixed superseded recommendations into current authority.
- Task 2 green, private server commit `8daadec`:
  - bounded strict commit-view schemas for task/context/plan/comparison/recommendation/candidate;
  - event-head reproduction before any authorization decision;
  - exact current recommendation publication instead of accumulated historical projection refs;
  - owner/run/workspace/expiry/byte-bound checks through one authority reader;
  - plan/context/manifest/branch/lineage/source/operations/placement/source-map/materialization hash
    closure;
  - exact P5 qualification and P6 copy-risk fail-closed authority ports;
  - explicit future authoritative-workspace commit port with no browser fallback.
- Task 2 targeted: 25/25 tests pass.
- Full server after Task 2: 84 files, 612 tests pass (Chromium headless outside sandbox).
- Server typecheck, lint, and production build pass after Task 2.
- Task 3 red: missing attended verifier/entropy/acceptance use case and immutable accepted-decision
  contract.
- Task 3 green, private server commit `cbc004b`:
  - domain-separated, exact acceptance intent bound to run/candidate/recommendation/context epoch/
    principal/session/idempotency key;
  - fresh verifier output required before graph resolution;
  - canonical immutable acceptance artifact and P4b capability;
  - cryptographic capability ID/nonce source;
  - capability TTL capped by the earliest bound graph expiry;
  - authoritative workspace observation frozen into target/dependency/placement CAS hashes;
  - same-key semantic replay, changed-intent conflict, and CAS-race recovery with one event.
- Task 3 targeted: 29/29 tests pass.
- Full server after Task 3: 85 files, 621 tests pass (Chromium headless outside sandbox).
- Server typecheck, lint, and production build pass after Task 3.
- Task 4 red: the server had no authoritative `WorkspaceDoc` adapter; initial real-P4b integration
  also exposed a deliberately inconsistent decision hash in the fixture and the pre-P4c
  architecture guard rejected the new sole caller.
- Task 4 green, private server commit `ab5a312`:
  - explicit authoritative workspace registration with no browser/documents fallback;
  - workspace-scoped serialization followed by a stable dependency lease and synchronous reads;
  - registration revalidation after queued lease acquisition to fail closed on authority loss;
  - observation and final mutation delegate to the exact P4b fingerprint/interpreter boundary;
  - missing/ambiguous authority handling, target-drift zero-write rejection, exact receipt replay,
    and one undo group against a real `WorkspaceDoc`;
  - parent architecture guard allows only this adapter to call `commitAcceptedCandidate`.
- Task 4 targeted server: 23/23 tests pass; P4b interpreter/architecture: 44/44 tests pass.
- Full server after Task 4: 86 files, 627 tests pass (Chromium headless outside sandbox).
- Server typecheck, lint, and production build pass after Task 4.
- Task 5 red: both commit orchestration suites failed on the intentionally missing use case.
- Task 5 green, private server commit `8fd93d0`:
  - strict browser request parsing before any graph resolution or workspace effect;
  - exact event-bound capability, acceptance-intent, principal, decision, context, manifest, graph,
    canonical artifact, expiry, and P4b receipt causality validation;
  - fresh P5/P6 graph rederivation immediately before the authoritative workspace call;
  - canonical receipt publication plus one exact `candidate-committed` audit event;
  - bounded event-head CAS reconciliation that never repeats workspace work after receipt success;
  - stable, information-controlled request/capability/idempotency/stale/rejection/recovery errors;
  - injected recovery proof for append failure before write, response loss after durable append, CAS
    race, and receipt-store failure after document mutation.
- Task 5 targeted: 35/35 tests pass.
- Full server after Task 5: 88 files, 644 tests pass (Chromium headless outside sandbox).
- Server typecheck, lint, and production build pass after Task 5; P4b interpreter/architecture remains
  44/44 green.
- Task 6 red: the production module could not resolve the accepted-graph/accept/commit use cases and
  strict `/acceptCandidate` and `/commitCandidate` RPC operations were absent.
- Task 6 green, private server commit `948075d`:
  - process-lived workspace registry/adapter, entropy, and fail-closed auth/P5/P6 authority defaults;
  - request-scoped graph resolution, acceptance orchestration, and commit/recovery use cases;
  - strict closed acceptance and capability-only commit schemas with P4b-compatible receipt output;
  - authenticated principal injection from trusted transport context/request-scope DI only, never
    from browser payload;
  - stable 403 denial when authentication is unavailable and exact transport error mapping;
  - OpenAPI publication for both operations with required request bodies and required attended proof.
- Task 6 targeted contracts/module/routes: 24/24 tests pass.
- Full server after Task 6: 88 files, 652 tests pass with no type errors (Chromium headless outside
  sandbox; no GUI interaction).
- Server typecheck, lint, production build, OpenAPI export, and diff checks pass after Task 6.
