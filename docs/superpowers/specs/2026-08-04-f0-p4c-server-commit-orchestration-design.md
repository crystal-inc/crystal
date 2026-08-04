# F0 P4c Server Commit Orchestration — Design

**Status:** accepted for autonomous execution on 2026-08-04

**Parent architecture:** `2026-07-25-frontier-design-generation-architecture-design.md` §10.9, §21.5–21.6

**Predecessors:** P4a placement foundation and P4b workspace commit CAS (`COMPLETE / CLEAN`)

## 1. Decision and scope

P4c is the server-owned authorization and recovery layer between a durable, terminal frontier run
and P4b's authoritative workspace mutation. It owns:

- resolving the accepted candidate's complete immutable artifact graph from the run event stream;
- authenticating an attended user action before acceptance;
- validating active context, manifest, exact refs, placement, qualification, and copy-risk gates;
- persisting an immutable acceptance decision and one short-lived owner-scoped capability;
- accepting only `{ schemaVersion, capabilityRef, commitIdempotencyKey }` at the commit boundary;
- invoking P4b through an authoritative workspace port while the dependency view is stable;
- publishing a content-addressed receipt and durable run causality after a successful mutation;
- recovering the same response after a lost response, append race, or retry.

P4c does not add a second document interpreter, trust browser-supplied graph objects, replace the P5
qualification validator, replace the P6 copy-risk validator, or pretend that the current skeletal
documents feature is a production workspace authority. P4b remains the only mutation implementation.

The user delegated the remaining research and design decisions. This document records acceptance;
no additional design checkpoint is required.

## 2. Research decisions

Three primary-source findings shape the design:

1. AWS recommends a caller-provided idempotency token, treating the same token with different intent
   as a conflict and returning a semantically equivalent response on retry. Recording the token and
   mutation should be atomic when they share a store. P4b supplies that atomicity inside the
   workspace; P4c never retries a mutation under a new key and reconciles the event store afterward.
   See [Making retries safe with idempotent APIs](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/).
2. WebAuthn distinguishes user presence from user verification. P4c therefore asks an injected
   verifier for a fresh, server-verifiable attended-interaction result bound to the exact intent; it
   does not equate an authenticated session with a recent human action or mandate one browser
   credential technology. See [Web Authentication Level 2](https://www.w3.org/TR/webauthn/).
3. PostgreSQL transaction-level locks are released at transaction end, while session advisory locks
   outlive rollback and require explicit release. A production dependency adapter must therefore use
   a short transaction/row lock or transaction-level advisory lock in consistent dependency order;
   it must not hold a session lock or a database transaction while waiting for the user. See
   [PostgreSQL explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html).

## 3. Trust boundaries and public use cases

### 3.1 Acceptance

The attended acceptance use case accepts only identifiers and proof material:

```ts
interface AcceptFrontierCandidateInput {
  readonly principal: AuthenticatedPrincipal;
  readonly runId: string;
  readonly candidateArtifactId: string;
  readonly acceptanceIdempotencyKey: string;
  readonly attendedInteraction: {
    readonly sessionId: string;
    readonly proof: unknown;
  };
}
```

The server derives every ref, payload, and hash. The attended verifier receives an intent hash over
the principal, run, current recommendation, candidate, context epoch, and acceptance key. It returns
an immutable `VerifiedAttendedInteractionV1` containing the exact principal, session, interaction
time, and proof hash. The use case requires a configured maximum age, verifies the clock is a
contract timestamp, and rejects future or stale interactions.

The same principal plus acceptance key and same intent returns the prior decision and capability.
The same scoped key with changed intent is a typed conflict. Artifact writes before a lost event CAS
may leave unreachable content-addressed objects; they never grant authority because only event-bound
refs are resolvable.

### 3.2 Commit

The browser-facing commit contract is strict and closed:

```ts
interface CandidateCommitRequestV1 {
  readonly schemaVersion: 1;
  readonly capabilityRef:
    OwnerScopedArtifactRefV1<'candidate-commit-capability'>;
  readonly commitIdempotencyKey: string;
}
```

The request cannot carry operations, resources, acceptance, dependency observations, placement
state, target hashes, or a replacement capability payload. P4c resolves the capability only through
the run's events, authenticates its owner scope and expiry, and resolves its acceptance graph from
the exact event that issued it.

## 4. Complete graph validation

One `AcceptedCandidateGraphResolver` performs bounded, hash-verified reads and returns a deep-frozen
resolved graph. It rejects before capability issuance unless all of the following hold:

- the run is `succeeded` or `partial`, has one durable recommendation, and its event stream hashes
  to the current projection head;
- task, plan, recommendation, comparisons, candidate lineage, and all bound refs share the exact
  run/tenant/workspace/owner, active context ref, context epoch, and final manifest hash;
- the requested candidate ref occurs exactly once in the recommendation's ranked candidates;
- candidate `operationsRef`, `placementBindingRef`, `copyRiskDecisionRef`, `nativeSnapshotRef`,
  `nativeResourceBundleRef`, and `dependencyReadSetRef` are the exact refs later placed in the
  acceptance artifact;
- the task's host-authored authorization, placement binding, cumulative operation artifact, source
  snapshot, resources, source map, and dependency read set parse through their owning strict
  contracts and close the P4a/P4b hash chain;
- the frozen discipline policy hash equals context, candidate, and acceptance values;
- the P5 qualification authority rederives Tier A/Tier B pass state and admits only a ready
  `human-attested` or ready `calibrated-proxy` floor; a human attestation resolves to the exact
  candidate and canonical render and its attester equals the verified accepting principal;
- the P6 copy-risk authority rederives the exact current decision and admits only `safe` or verified
  `not-applicable`, with every evidence authorization/tombstone epoch still current;
- P4c's authoritative workspace observation recomputes the relevant-target, dependency-read-set,
  dependency-state, and placement-state hashes that will be frozen in the capability.

P5 and P6 plug in through fail-closed authority ports during their implementation. P4c tests use
strict deterministic fakes only to isolate orchestration; P4 is not declared globally green until
the production P5/P6 adapters and their conformance suites replace those fakes.

## 5. Durable acceptance and capability

The immutable acceptance artifact is the normative `PortfolioAcceptanceDecisionV1` plus an
`attendedInteraction` evidence block containing the verified session, interaction time, intent hash,
and proof hash. The normative fields are unchanged.

The capability is the exact P4b `CandidateCommitCapabilityV1`. P4c derives:

- `decisionHash`, operation, placement-operation, placement-binding, dependency-read-set,
  dependency-state, relevant-target, and placement-state hashes from resolved authoritative data;
- `portfolioContextEpoch`, context ref, manifest hash, and decision ref from the current event head;
- `capabilityId` and `singleUseNonceHash` from injected cryptographic entropy;
- `expiresAt` as `min(now + configured TTL, every bound artifact expiry)`.

The acceptance event carries the acceptance idempotency key, intent hash, decision ref, and
capability ref in one run-event CAS. Reducer validation requires a terminal eligible run, exact
active recommendation/context/manifest scope, unique key semantics, and immutable duplicate replay.
The projection's existing `acceptanceDecisionRefs` remains the public accepted-decision list.

## 6. Authoritative workspace boundary

P4c depends on one `CandidateWorkspaceCommitPort`, not on the unfinished documents application:

```ts
interface CandidateWorkspaceCommitPort {
  observe(input: ResolvedWorkspaceCommitInput): Promise<WorkspaceCommitObservationV1>;
  commit(input: ResolvedWorkspaceCommitInput): Promise<CommitAcceptedCandidateResult>;
}
```

The concrete workspace adapter owns the `WorkspaceDoc`, logical page, and current dependency
projection. `observe` uses the same P4b fingerprint functions as `commit`. `commit` acquires a
workspace-scoped serialization lease, then a stable dependency lease in sorted dependency-hash
order, supplies P4b a synchronous `readCurrent`, and keeps that view unchanged until P4b returns.
P4b then performs its final target/dependency/placement CAS and atomic receipt write in the one
workspace action. Failure releases the lease and applies zero candidate operations.

The process-local adapter used in F0 integration tests is a real `WorkspaceDoc`/P4b adapter, not a
mutation mock. Production wiring must register the authoritative workspace instance and dependency
authority explicitly; an absent registration returns a typed unavailable error and never falls back
to the browser or skeletal document runtime.

## 7. Recoverable distributed outcome

Workspace receipt persistence and the run event stream are separate durability domains. P4c uses a
recoverable two-step protocol:

1. Resolve the capability event and check whether a matching `candidate-committed` event already
   exists. If yes, authenticate and return its exact receipt.
2. Call the workspace port with the caller's unchanged commit idempotency key. P4b returns the same
   receipt if this mutation already succeeded.
3. Store the canonical receipt as `candidate-commit-receipt`.
4. Append `candidate-committed` with the capability ref, acceptance decision ref, receipt ref,
   idempotency key, and receipt hash under run-event CAS.
5. On projection conflict or response loss, reread the event stream. Return the matching event if
   present; otherwise retry only the event append against the new head. Never reissue a capability
   and never call P4b with a different key.

The event reducer permits this audit append only after an eligible terminal run and only for a
capability issued by a prior acceptance event. It enforces same-key/same-causality replay and rejects
the same key or capability with different causality. It does not change the terminal generation
state or recommendation.

This is intentionally not described as one distributed transaction. P4b's durable idempotency
receipt is the recovery record that makes the second store convergent.

## 8. Failure taxonomy and information control

P4c adds stable application errors for:

- invalid acceptance/commit contract;
- attended interaction missing, stale, mismatched, or unverifiable;
- acceptance idempotency conflict;
- candidate graph invalid or stale;
- candidate unqualified;
- copy-risk blocked or stale;
- capability missing, expired, foreign, used, or changed;
- authoritative workspace/dependency service unavailable;
- workspace candidate stale;
- commit idempotency conflict;
- receipt publication/recovery failure.

Authorization failures expose no artifact existence or cross-owner metadata. Internal diagnostics are
logged with the request logger; public errors use stable generic messages. All reads are bounded,
all versioned payloads are strict, and every hash comparison uses the owning canonicalizer.

## 9. Required proof

P4c is complete only when tests demonstrate:

- strict request and event contracts, unknown-field rejection, canonical hashes, and bounded reads;
- no capability from a recommendation alone, a stale context, mismatched manifest/ref, failed
  qualification, unsafe copy risk, or an unattended/stale interaction;
- acceptance retry returns the same refs and changed intent conflicts;
- the browser request cannot replace any resolved graph member;
- unrelated workspace edits remain eligible while every P4b-relevant drift fails with zero writes;
- concurrent commits serialize and one capability cannot create two commits;
- response loss after workspace mutation recovers the same receipt and appends exactly one durable
  causality event;
- event CAS races do not repeat document effects or lose another event;
- real `WorkspaceDoc` integration creates one undo group and exact receipt evidence;
- module wiring is process-lived for workspace/event/artifact state and fails closed when production
  authority is absent;
- full server tests, typecheck, lint, build, P4b workspace tests, and architecture guards pass.

## 10. Explicit exit condition

P4c implementation may close before P5/P6 only as `IMPLEMENTED / GATED`. P4 becomes
`COMPLETE / CLEAN` only after the production qualification and copy-risk authorities pass the P4c
conformance suite and the authoritative document bridge is wired. No fake adapter, ignored test,
or manually injected boolean can satisfy the F0 exit gate.
