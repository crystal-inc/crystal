# F0 P4c Server Commit Orchestration — Implementation Plan

> Execute test-first, keep each task independently reviewable, and preserve the unrelated Task10
> working tree exactly.

**Goal:** Authorize one attended acceptance and commit its exact qualified candidate through P4b,
with owner-scoped single-use capability issuance, stable dependency authority, idempotent recovery,
and durable run causality.

**Architecture:** `glaze-server` owns artifact-graph resolution, attended authorization, capability
issuance, orchestration, and event recovery. `@repo/workspace` remains the only document mutation
authority. P5/P6 provide fail-closed qualification/copy-risk authorities before final P4 closure.

**Stack:** TypeScript, Zod, Vitest, fast-check where invariant domains benefit, Awilix,
`@repo/workspace`, append-only frontier-run event store.

---

## Task 1: Freeze orchestration contracts and event causality

**Files:**

- Create: `apps/server/src/contracts/frontier-run/candidate-commit.ts`
- Modify: `apps/server/src/contracts/frontier-run/index.ts`
- Modify: `apps/server/src/features/frontier-run/domain/events.ts`
- Modify: `apps/server/src/features/frontier-run/domain/reduce.ts`
- Modify: `apps/server/src/features/frontier-run/domain/frontier-run.errors.ts`
- Test: `apps/server/__tests__/contracts/frontier-run/candidate-commit.test.ts`
- Test: `apps/server/__tests__/features/frontier-run/domain/commit-events.test.ts`

1. Write failing strict-contract tests for acceptance intent, attended evidence, commit request, and
   exact event causality.
2. Write failing reducer tests for terminal eligibility, active scope, same-key replay, changed
   causality conflicts, and acceptance/commit audit immutability.
3. Implement minimal schemas, hashes, event union members, reducer validation, and typed errors.
4. Run targeted tests and typecheck.

## Task 2: Add bounded graph resolution and authority ports

**Files:**

- Create: `apps/server/src/features/frontier-run/domain/ports/attended-interaction-verifier.port.ts`
- Create: `apps/server/src/features/frontier-run/domain/ports/candidate-qualification-authority.port.ts`
- Create: `apps/server/src/features/frontier-run/domain/ports/copy-risk-authority.port.ts`
- Create: `apps/server/src/features/frontier-run/domain/ports/candidate-workspace-commit.port.ts`
- Create: `apps/server/src/features/frontier-run/application/resolve-accepted-candidate-graph.ts`
- Test: `apps/server/__tests__/features/frontier-run/application/resolve-accepted-candidate-graph.test.ts`

1. Write failing tests for owner scope, expiry, exact refs, context epoch, manifest, candidate rank,
   placement hash closure, qualification, copy risk, and byte bounds.
2. Implement narrow ports and strict artifact payload parsers without duplicating P5/P6 algorithms.
3. Implement one resolver that reads only refs derived from current events and already verified
   artifacts.
4. Run targeted tests and typecheck.

## Task 3: Implement attended acceptance and capability issuance

**Files:**

- Create: `apps/server/src/features/frontier-run/domain/ports/entropy.port.ts`
- Create: `apps/server/src/features/frontier-run/adapters/outbound/node-entropy.adapter.ts`
- Create: `apps/server/src/features/frontier-run/application/accept-frontier-candidate.usecase.ts`
- Test: `apps/server/__tests__/features/frontier-run/application/accept-frontier-candidate.usecase.test.ts`

1. Write failing tests for fresh intent-bound proof, principal/attester binding, TTL/expiry, exact
   capability hashes, retry recovery, changed-intent conflict, and CAS races.
2. Implement validation, canonical acceptance/capability writes, and atomic event publication.
3. Re-read after CAS conflict and return only an exact prior result.
4. Run targeted tests and typecheck.

## Task 4: Implement real workspace authority adapter

**Files:**

- Create: `apps/server/src/features/frontier-run/adapters/outbound/workspace-candidate-commit.adapter.ts`
- Test: `apps/server/__tests__/features/frontier-run/adapters/outbound/workspace-candidate-commit.adapter.test.ts`

1. Write failing integration tests against a real `WorkspaceDoc` and P4b for observation parity,
   stable synchronous dependency reads, serialization, zero-write stale failures, replayed receipt,
   and one undo group.
2. Implement explicit workspace/dependency registration and scoped lease ordering.
3. Delegate all final fingerprints and mutation to P4b; add no alternate executor.
4. Run server adapter tests plus the full P4b workspace suite.

## Task 5: Implement commit orchestration and recovery

**Files:**

- Create: `apps/server/src/features/frontier-run/application/commit-frontier-candidate.usecase.ts`
- Test: `apps/server/__tests__/features/frontier-run/application/commit-frontier-candidate.usecase.test.ts`
- Test: `apps/server/__tests__/features/frontier-run/application/commit-frontier-candidate.integration.test.ts`

1. Write failing tests for the strict request boundary, event-bound capability resolution,
   authentication/expiry, P4b diagnostics, receipt artifact publication, and same-key recovery.
2. Inject failures after workspace success and before/during event append; prove retries return the
   same receipt and produce one audit event.
3. Implement append reconciliation with bounded CAS retries and exact-causality checks.
4. Run targeted tests and typecheck.

## Task 6: Wire module and transport boundary

**Files:**

- Modify: `apps/server/src/features/frontier-run/frontier-run.module.ts`
- Modify: `apps/server/src/features/frontier-run/adapters/inbound/frontier-run.http.ts`
- Test: `apps/server/__tests__/features/frontier-run/frontier-run.module.test.ts`
- Test: `apps/server/__tests__/features/frontier-run/adapters/inbound/frontier-run.route.test.ts`

1. Write failing container-lifetime and HTTP schema tests.
2. Register process-lived stores/authority adapter and scoped use cases.
3. Expose only strict accept and commit operations with authenticated principal injection.
4. Verify OpenAPI export and transport error shaping.

## Task 7: P5/P6 conformance and P4 closeout

**Files:**

- Modify: P5/P6 production authority adapters and module wiring selected by their owning plans.
- Create: `apps/server/__tests__/features/frontier-run/application/candidate-commit-authorities.conformance.test.ts`
- Create: `.superpowers/sdd/2026-08-04-f0-p4c-server-commit-orchestration/progress.md`

1. Run the P4c authority conformance suite against production P5/P6 validators.
2. Prove no fake/default-pass authority is registered in production.
3. Run full server test/type/lint/build, P4a/P4b suites, root architecture guards, and diff checks.
4. Review the exact implementation range, repair findings, commit evidence, and mark P4
   `COMPLETE / CLEAN` only if every explicit exit condition passes.
