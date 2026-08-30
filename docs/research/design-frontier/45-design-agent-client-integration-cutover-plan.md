# Design Agent v0.2 Client Integration and Product Cutover Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the development-only one-stream/one-candidate draft client with the complete production Design Agent v0.2 experience: request-local evidence, replayable streaming, truthful presence, stable LocalScene checkpoints, commands, review/approval/conflict/rollback UI, and server-owned canonical commit.

**Architecture:** A new `design-agent` feature consumes the shared `frontierRun` v2 contract directly through the existing oRPC link. A framework-free run session owns connection/replay/reducer/checkpoint projection and outlives the chat panel. React is a thin external-store binding. The client renders immutable server checkpoint artifacts into an owner-scoped `LocalScene`; it never applies a candidate to `WorkspaceDoc`. After a server `COMMIT_PERSISTED` event, the overlay remains until local document collaboration observes the exact authoritative transaction receipt/revision, then hands off without a visual gap.

**Tech Stack:** TypeScript 5, React, `useSyncExternalStore`, oRPC SSE, Zod shared contracts, Zustand/editor stores, LocalScene, Web Crypto, Vitest, fast-check, Testing Library, WebdriverIO E2E.

**Spec:** [`40-greenfield-no-context-implementation-design.md`](40-greenfield-no-context-implementation-design.md)

## Global Constraints

- Plans 42–44 define the wire protocol, server lifecycle, checkpoint artifact, decision state, and canonical receipt; the client does not fork or reinterpret them.
- The browser sends `workspaceId`, optional `projectId`, prompt, request-local evidence, current document/page/revision targeting, selection, gestures, constraints, autonomy, and user-facing preferences. It never sends actor authority or chooses the generation model/provider.
- Existing selections and gestures are preserved in the request so the server profile gate can return `NEEDS_CONTEXT`; the client never silently empties them to force greenfield.
- One durable run survives panel close, task switch, stream loss, and React remount. Disposing a view closes only its subscription/overlay ownership; it does not cancel the server run.
- Presence/heartbeat, semantic checkpoint, and canonical commit are visibly and semantically distinct.
- `lastSeenRunSequence` and `lastAcknowledgedRunSequence` track only replayable preview/durable events; presence has a separate connection-local ordinal and never advances the ACK watermark.
- A replayable run-sequence gap closes the stream and resumes from the last acknowledged replayable sequence/snapshot; presence ordinal loss does not. Reconnect never calls `start` again or repeats provider work.
- Only dependency-closed server checkpoint artifacts enter LocalScene. Invalid/incomplete/newer failed checkpoints leave the last-good preview visible and report diagnostics.
- The client never imports or calls `commitAcceptedCandidate`, `commitDesignAgentTransaction`, `applyDraftCandidate`, `applyPreparedDraftCandidate`, or any direct candidate-to-WorkspaceDoc writer.
- No false “design changes every second” promise: visible presence begins immediately and repeats at 750 ms; semantic preview changes publish whenever a validated dependency-closed checkpoint exists.
- Motion is out of scope. Status transitions use text, icons, opacity, and stable layout without introduced animation.
- The normal product route after cutover is `frontierRun` v2 only; `frontierDraft.generate` and its local duplicated contract are absent from the production bundle.

---

## File Structure

### New client feature — `packages/client/product/src/features/design-agent`

- Create `contract.ts` — type-only re-exports from the root `@repo/api-contracts` package; no unsupported subpath import or local schema mirror.
- Create `designRunGateway.ts` — typed start/command/snapshot/ACK/checkpoint/event transport.
- Create `eventStream.ts` — ordered stream, gap detection, backoff, resume, and cancellation.
- Create `designRunReducer.ts` — pure client projection of shared events/snapshots.
- Create `designRunSession.ts` — long-lived external-store state machine.
- Create `designRunDependencies.ts` — product wiring/accessors.
- Create `runRequest.ts` — exact request construction from current workspace/editor state.
- Create `evidenceUpload.ts` — request-local evidence upload and completion.
- Create `checkpointArtifact.ts` — strict artifact fetch/hash/owner/materialization validation.
- Create `checkpointProjection.ts` — owner-scoped LocalScene projection and last-good retention.
- Create `canonicalHandoff.ts` — observes authoritative receipt/revision before overlay removal.
- Create `useDesignRun.ts` — thin React binding.
- Create `index.ts` — public surface.
- Create `ui/DesignRunPanel.tsx`
- Create `ui/DesignRunStatus.tsx`
- Create `ui/DesignRunControls.tsx`
- Create `ui/DesignRunReview.tsx`
- Create `ui/DesignRunCandidates.tsx`
- Create `ui/DesignRunValidation.tsx`
- Create `ui/DesignRunConflict.tsx`
- Create `ui/DesignRunDetails.tsx`
- Create `ui/DesignEvidencePicker.tsx`

### Existing product integration

- Create `packages/client/product/src/features/editor/core/workspace/workspaceRealtimeClient.ts`
- Create `packages/client/product/src/features/editor/core/workspace/workspaceHead.ts`
- Create `packages/client/product/src/features/editor/core/workspace/WorkspaceRealtimeProvider.tsx`
- Modify `packages/client/product/src/features/editor/core/workspace/WorkspaceDocContext.tsx`
- Modify the editor-route workspace open/close lifecycle to mount the authenticated realtime provider once per document.
- Modify `packages/client/product/src/features/editor/ai-chat/AiChatSpace.tsx`
- Modify `packages/client/product/src/features/editor/ai-chat/index.ts`
- Modify `packages/client/product/src/features/editor/ui/ai/AiChatInput.tsx`
- Modify `packages/client/product/src/features/editor/templates/primary/Layout.tsx`
- Modify `packages/client/product/src/features/e2e-fixtures/reset.ts`
- Modify `packages/client/product/scripts/assert-production-dev-boundaries.ts`
- Delete `packages/client/product/src/features/live-draft/contract.ts`
- Delete `packages/client/product/src/features/live-draft/draftGateway.ts`
- Delete `packages/client/product/src/features/live-draft/liveDraftRun.ts`
- Delete `packages/client/product/src/features/live-draft/useLiveDraft.ts`
- Delete `packages/client/product/src/features/live-draft/liveDraftDependencies.ts`
- Delete `packages/client/product/src/features/live-draft/applyDraftCandidate.ts`
- Delete or move every remaining `live-draft` helper into `design-agent` only when a migrated test proves it is still needed.

### Server evidence upload and authenticated cutover integration

- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/application/prepare-request-evidence-upload.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/application/complete-request-evidence-upload.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/domain/ports/request-evidence-object-store.port.ts`
- Create `.private/crystal-server/apps/server/src/features/frontier-run/v2/adapters/outbound/s3-request-evidence-object-store.adapter.ts`
- Modify `.private/crystal-server/apps/server/src/features/frontier-run/v2/adapters/inbound/frontier-run-v2.http.ts`
- Modify `.private/crystal-server/apps/server/src/features/frontier-run/frontier-run.module.ts`
- Modify `.private/crystal-server/apps/server/src/main/compose.ts`

### Production authentication and browser credential transport

- Create `.private/crystal-server/apps/server/src/features/auth/adapters/outbound/postgres-user-repository.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/auth/adapters/outbound/postgres-session-store.adapter.ts`
- Modify `.private/crystal-server/apps/server/src/features/auth/adapters/outbound/oidc-identity-provider.adapter.ts`
- Create `.private/crystal-server/apps/server/src/features/auth/adapters/inbound/auth-browser.http.ts`
- Create `.private/crystal-server/apps/server/src/features/auth/domain/session-cookie.ts`
- Create `.private/crystal-server/apps/server/src/features/auth/domain/csrf.ts`
- Create `.private/crystal-server/apps/server/src/features/auth/application/create-browser-session.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/auth/application/verify-session.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/auth/application/refresh-session.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/auth/application/sign-out.usecase.ts`
- Modify `.private/crystal-server/apps/server/src/features/auth/auth.module.ts`
- Create `.private/crystal-server/apps/server/src/platform/http/authenticate-request.ts`
- Modify `.private/crystal-server/apps/server/src/platform/http/server.ts`
- Modify `.private/crystal-server/apps/server/src/shared/config/env.ts`
- Create `packages/client/product/src/features/auth/authSession.ts`
- Create `packages/client/product/src/features/auth/AuthBoundary.tsx`
- Create `packages/client/product/src/features/auth/SignInSurface.tsx`
- Modify `packages/client/product/src/shared/api/rpcLink.ts`
- Modify `packages/client/product/src/shared/api/ApiProvider.tsx`
- Modify `packages/client/product/src/ProductApp.tsx`

### Tests

- Create matching unit/DOM tests under `packages/client/product/__tests__/features/design-agent/`.
- Create `packages/client/product/__tests__/features/design-agent/invariants/transportArchitecture.invariants.test.ts`.
- Create `packages/client/product/__tests__/features/design-agent/invariants/noClientCanonicalWrite.invariants.test.ts`.
- Modify `packages/client/product/__tests__/editor/ai-chat/AiChatSpace.dom.test.tsx`.
- Remove the superseded `packages/client/product/__tests__/features/live-draft/` suite after each retained invariant is migrated.
- Create `e2e/specs/design-agent/prompt-to-design.e2e.ts`.
- Create `e2e/specs/design-agent/reconnect-control.e2e.ts`.
- Create `e2e/specs/design-agent/commit-rollback.e2e.ts`.
- Modify `e2e/config/specCatalog.ts`, `e2e/config/suites.ts`, CLI suite-tree/selection files, and their closed-registry expectation tests.

## Stable Interfaces Produced

```ts
export interface DesignRunSessionV2 {
  getState(): DesignRunViewStateV2
  subscribe(listener: () => void): () => void
  start(input: StartDesignRunInputV1): boolean
  command(command: DesignRunUiCommandV1): boolean
  retryConnection(): void
  disposeView(): void
}

export interface DesignRunGatewayV2 {
  locateResumable(workspaceId: string, documentId: string, signal: AbortSignal): Promise<ResumableRunLocatorResultV1>
  start(request: RunRequestV1, signal: AbortSignal): Promise<RunAcceptedV1>
  command(runId: string, command: RunCommandV1, signal: AbortSignal): Promise<CommandReceiptV1>
  snapshot(runId: string, signal: AbortSignal): Promise<RunSnapshotV1>
  acknowledge(runId: string, throughSequence: number, signal: AbortSignal): Promise<AcknowledgeResultV1>
  readCheckpoint(runId: string, checkpointId: string, signal: AbortSignal): Promise<CheckpointArtifactV1>
  events(runId: string, afterSequence: number, signal: AbortSignal): AsyncIterable<RunEventV1>
}
```

### Task U0: Authenticated Browser `WorkspaceDoc` Collaboration and Head Authority

**Files:** `workspaceRealtimeClient.ts`, `workspaceHead.ts`, `WorkspaceRealtimeProvider.tsx`, `WorkspaceDocContext.tsx`, editor-route lifecycle, tests.

**Interfaces:**
- Consumes: Plan 44's authenticated document bootstrap/realtime protocol, the local `WorkspaceDoc`, session credentials, server state vector/update sequence.
- Produces: one converged browser document plus an observable authoritative `{ serverSequence, stateHash }` head and design-agent receipt stream.

- [ ] **Step 1: Write sync, head, and lifecycle tests**

Start from an IndexedDB-only local document, authenticate, hydrate the verified server snapshot, exchange state vectors/ordered updates, and prove two browsers plus two server instances converge. Cover reconnect from `serverSequence`, compaction fallback, duplicate update identity, offline local edits, session revocation, document switch, provider unmount/remount, and a server design-agent commit receipt arriving without a client candidate write.

- [ ] **Step 2: Implement the authenticated document-sync client**

Use the normal Plan-44 document collaboration WebSocket/HTTP bootstrap, not the run SSE link. The bootstrap returns document ID, generation, snapshot/update digest, state vector, `serverSequence`, and canonical `stateHash`; every subsequent accepted server update advances a gap-free document sequence and supplies the resulting hash. Send opaque session cookies and CSRF/subprotocol proof as defined by Plan 45 auth; reject cross-document/generation frames, sequence gaps, invalid hashes, unauthenticated refresh, and protected-root violations.

- [ ] **Step 3: Make local persistence a cache, not authority**

Open the existing IndexedDB `WorkspaceDoc` first for fast local rendering, but mark the authoritative head unavailable until server bootstrap/reconciliation succeeds. Queue permitted human edits through the collaboration client with stable update identities. Never derive a server sequence from IndexedDB or treat local state-vector equality as canonical confirmation.

- [ ] **Step 4: Expose exact head and receipt accessors**

`workspaceHead.ts` exposes an external-store snapshot containing document generation, latest verified server sequence/hash, connectivity, and the last observed design-agent transaction receipt/revision. It emits only after the corresponding Yjs update is applied to the same `WorkspaceDoc` used by the renderer. `runRequest` and `canonicalHandoff` consume this accessor; neither reads an inferred revision from UI state.

- [ ] **Step 5: Wire one provider per open document**

The editor route owns `WorkspaceRealtimeProvider` for the entire document lifetime. Chat/panel mounts cannot create or destroy collaboration. Switching documents drains the old client, removes its listeners, opens the new `WorkspaceDoc`, reconciles it, and only then publishes its authoritative head.

- [ ] **Step 6: Verify and commit**

Run: `pnpm web:test -- editor/core/workspace/workspaceRealtimeClient editor/core/workspace/workspaceHead && pnpm web:check-types && pnpm server:test -- documents/realtime`

```bash
git add packages/client/product/src/features/editor/core/workspace packages/client/product/__tests__/editor/core/workspace
git commit -m "feat(workspace): synchronize authoritative document state"
```

**Completion criterion:** before any design run starts, the product has a real authenticated canonical head; after commit, the exact authoritative receipt can arrive through the same document path and be observed by the renderer. IndexedDB is only a cache and never fabricates server authority.

### Task U1: Shared Transport, Request Builder, and Request-Local Evidence

**Files:** `contract.ts`, `designRunGateway.ts`, `runRequest.ts`, `evidenceUpload.ts`, `DesignEvidencePicker.tsx`, shared contract additions from Plan 42, tests.

**Interfaces:**
- Consumes: shared `frontierRunContractV2`, current editor/workspace state, local files/explicit reference choices.
- Produces: a strict `RunRequestV1` and `RequestEvidenceRefV1[]` accepted by `start`.

- [ ] **Step 1: Write architecture and request-preservation tests**

```ts
it('imports the wire schema only from @repo/api-contracts', () => {
  expect(scanFeatureImports()).not.toContainLocalZodWireSchema()
})

it('preserves selection, active page, workspace revision, and gestures', () => {
  expect(buildRunRequest(editorWithSelection())).toMatchObject({
    workspaceId: 'workspace-1',
    documentId: 'document-1',
    destination: { pageId: 'page-1' },
    observedDocumentHead: { serverSequence: 12, stateHash: expect.any(String) },
    selectedEntityIds: ['node-1'],
    gestureInputs: expect.any(Array),
  })
})

it('never includes actor or model/provider fields', () => {
  expect(buildRunRequest(blankEditor())).not.toHaveAnyKeys(['actor', 'actorId', 'model', 'provider'])
})
```

- [ ] **Step 2: Implement the typed gateway on the one existing RPC link**

Reuse the existing root `apiClient: ContractRouterClient<typeof apiContract>` and its `apiClient.frontierRun` namespace. Gateway methods map one-for-one to `locateResumable`, `prepareEvidenceUpload`, `completeEvidenceUpload`, `start`, `command`, `snapshot`, `acknowledge`, `readCheckpoint`, and `events`; no unsupported package subpath, feature-local RPC client/link, second **run-control** WebSocket, or event schema is introduced. The separate U0 Yjs collaboration transport is the existing document plane explicitly allowed by the frozen spec. A package-export test proves `@repo/api-contracts` root is the only import path required.

- [ ] **Step 3: Build the exact start request from accessors**

Read current workspace/document IDs, active destination page/parent/placement request, U0's latest verified collaboration server sequence plus canonical state hash, requested scope, selection store, pending design gestures, protected entities, user constraints, requested diversity/explanation/latency/autonomy, client capabilities, and completed request-local evidence. These are client observations for staleness/profile classification, never authoritative commit fences; M captures the real server safety snapshot. If required workspace/document identity or U0 authoritative head is unavailable, refuse locally with a typed actionable state; do not invent IDs.

- [ ] **Step 4: Complete request-local upload transport**

Extend the shared `frontierRun` contract with authenticated `prepareEvidenceUpload` and `completeEvidenceUpload` unary procedures. Plan 44's concrete S3 service mints owner/run-request-scoped, checksum/content-type/size-bound PUT grants and publishes an immutable `RequestEvidenceRefV1` only after server verification. Upload bytes never traverse SSE and incomplete/expired uploads cannot enter `RunRequestV1`.

Implement the two v2 use cases and inbound handlers in the server files listed above. Preparation authorizes the authenticated principal against the workspace and records an expiring upload intent; completion verifies object existence, checksum, size, media type, quarantine scan/policy state, owner/request binding, and idempotently promotes the artifact metadata. The server returns no usable evidence reference before every check succeeds.

- [ ] **Step 5: Implement the evidence picker and explicit use policy**

Support bounded files and named references with `DIRECTION`, `ELEMENT_TREATMENT`, or `EXACT_REPRODUCTION`. Exact reproduction requires an explicit purpose/rights confirmation field. Show hash/upload/policy state, allow removal before start, and block submit only for pending/failed evidence that the user kept selected. No URL is silently scraped as a whole-design style request.

- [ ] **Step 6: Test upload integrity/failure/retry**

Cover size/type/count limits, checksum mismatch, expired grant, abort, same-file dedup, owner mismatch, explicit reference use, removal, and completion idempotency. Retry reuses content identity but obtains a fresh bounded grant.

- [ ] **Step 7: Verify and commit**

Run: `pnpm web:test -- features/design-agent/runRequest features/design-agent/evidenceUpload && pnpm web:check-types && pnpm server:test -- request-evidence-upload && pnpm server:check-types`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-run/v2 apps/server/__tests__/features/frontier-run/v2
git -C .private/crystal-server commit -m "feat(design-agent): verify request evidence uploads"
git add packages/server/api-contracts/src/frontier-run/v2 packages/client/product/src/features/design-agent packages/client/product/__tests__/features/design-agent
git commit -m "feat(design-agent): build typed requests and evidence"
```

**Completion criterion:** the browser uses one shared protocol, preserves every targeting signal needed by the profile gate, uploads request-local evidence through verified immutable refs, and sends neither authority nor model selection.

### Task U2: Replayable Event Stream and Pure Client Reducer

**Files:** `eventStream.ts`, `designRunReducer.ts`, `designRunGateway.ts`, tests.

**Interfaces:**
- Consumes: shared event stream/snapshot and server ACK watermark.
- Produces: ordered `DesignRunViewStateV2` plus reconnect effects.

- [ ] **Step 1: Write sequence/gap/ACK property tests**

```ts
fcTest.prop([orderedRunEventsArb])('reducing replay twice is idempotent', (events) => {
  expect(reduceReplay(events.concat(events))).toEqual(reduceReplay(events))
})

it('never acknowledges telemetry presence', async () => {
  await consume([presence({ ordinal: 1, observedRunSequence: 7 }), previewCheckpoint(8)])
  expect(gateway.acknowledge).toHaveBeenCalledOnlyWith(expect.anything(), 8, expect.anything())
})

it('rejects presence from a stale run/intent/base/profile/policy fence', async () => {
  expect(await consume([presenceFromPreviousEpoch()])).toMatchObject({ activityFresh: false })
})

it('closes on a replayable sequence gap and resumes from the last acknowledgement', async () => {
  expect(await consumeWithGap([event(7), event(9)])).toMatchObject({ reopenAfter: 7, startCalls: 0 })
})

it('ignores lost presence ordinals between replayable events', async () => {
  expect(await consume([event(7), presence({ ordinal: 1 }), presence({ ordinal: 3 }), event(8)])).toMatchObject({ gap: null })
})

it('requires the frozen header but never advances ACK from a presence sequence', async () => {
  await consume([event(7), presence({ sequence: 7, observedRunSequence: 7, durable: false })])
  expect(lastAcknowledgedRunSequence()).toBe(7)
})
```

- [ ] **Step 2: Implement a total shared-event reducer**

Map replayable stage/scope, intent/cancel epochs, work units, branches, checkpoints, commands, budgets, candidate selection, evaluation/validators, preview/acceptance, approvals, conflicts, commit/rollback, obligations, and terminal outcome. Duplicate durable event IDs/sequence replay are no-ops; same durable sequence with different hash is protocol corruption and forces snapshot reconciliation. Presence must have the full common event header, `durable:false`, `TELEMETRY`, and `sequence === observedRunSequence`; after exact run epoch, immutable intent ID/hash, cancel epoch, base/profile/policy, causal, connection, and ordinal checks it updates only ephemeral activity fields and never enters the replay reducer.

- [ ] **Step 3: Separate transport cursors**

Maintain `lastSeenRunSequence`, `lastAcknowledgedRunSequence`, `lastPresenceOrdinalByConnection`, `lastAppliedCheckpoint`, server ACK watermark, and event head hash separately. ACK a replayable event only after it is parsed/reduced and every required side effect is complete. A checkpoint event is **not** ACKed when fetch, verification, preparation, or projection fails; the session retains the cursor before that event, schedules bounded refetch/reprojection by immutable checkpoint ID, and may reconcile from snapshot without discarding the last-good preview. Later events cannot advance the ACK watermark past that blocked checkpoint. Presence loss/ordinal gaps affect only freshness telemetry and never trigger run replay gaps.

- [ ] **Step 4: Implement bounded reconnect with snapshot reconciliation**

On clean loss/error/replayable gap, abort the iterator, fetch authenticated snapshot, compare run/intent/cancel/event heads, reconcile from the last acknowledged replayable sequence, then reopen SSE with `afterSequence`. Use bounded jittered backoff and online/visibility hints without pausing the server run. Never call `start`, duplicate a command, or discard the last-good checkpoint.

A watchdog tracks the later of the latest valid presence tick or replayable event. If an established active stream is silent for **900 ms**, enter `CONNECTION_DEGRADED`, close the half-open iterator, fetch snapshot, and resume from the replayable cursor. Runtime behavior never adds scheduler/network tolerance to the 1,000 ms product deadline; tolerance exists only in nondeterministic integration-test assertions. A deterministic fake-clock test proves a socket that neither yields nor throws is already degraded by 900 ms and never displays fresh “working” truth at 1,000 ms.

- [ ] **Step 5: Handle protocol incompatibility explicitly**

The request advertises supported protocol/event/checkpoint versions. A server that cannot supply a compatible version returns a typed upgrade-required result before work starts. A known payload with invalid shape or conflicting event hash is fatal/reconciling, not silently skipped.

- [ ] **Step 6: Verify and commit**

Run: `pnpm web:test -- features/design-agent/eventStream features/design-agent/designRunReducer && pnpm web:check-types`

```bash
git add packages/client/product/src/features/design-agent packages/client/product/__tests__/features/design-agent
git commit -m "feat(design-agent): replay durable run events"
```

**Completion criterion:** connection loss, duplicate delivery, gaps, and page lifecycle changes cannot repeat provider work or lose durable state; presence is visible but never treated as recovered durable truth.

### Task U3: Long-Lived Session and Exhaustive Command Dispatch

**Files:** `designRunSession.ts`, `designRunDependencies.ts`, `useDesignRun.ts`, tests.

**Interfaces:**
- Consumes: request builder, gateway, reducer, checkpoint projection, canonical handoff.
- Produces: the stable `DesignRunSessionV2` used by all UI.

- [ ] **Step 1: Write framework-free session lifecycle tests**

Cover start idempotency, one active run per workspace/document policy, full application reload locator/attach, recent-terminal committed-syncing/rollback recovery, task/panel view detach, close→reopen checkpoint reprojection, stream reconnect, dispose view without cancel, explicit cancel, pause/resume/steer/take-over, stale command receipt, and terminal replay.

- [ ] **Step 2: Implement start once and attach many**

`start` synchronously installs a local `CONNECTING`/presence state before awaiting the network, sends one request ID, stores the accepted run ID, and attaches events. Subsequent views subscribe to the same workspace-scoped session registry. On application reload, call authenticated `locateResumable(workspaceId, documentId)`, reconcile its snapshot/ACK/event-head and authoritative-commit identity, and attach without calling `start`; this covers both nonterminal work and recent terminal runs still committed-syncing, awaiting terminal delivery, or rollback-eligible. No browser local-storage run ID is treated as authority.

- [ ] **Step 3: Route every UI control through shared commands**

Map `STEER`, `PAUSE`, `RESUME`, `CANCEL`, `RECONNECT`, `TAKE_OVER`, `CANONICAL_DEPENDENCY_CHANGED`, `SELECT_CANDIDATE`, `ACCEPT_ALL`, `ACCEPT_PARTIAL`, `REJECT`, `APPROVE`, `APPROVE_WITH_LIMITS`, `REAUTHORIZE`, `RESOLVE_CONFLICT`, and `REQUEST_ROLLBACK`. Generate a stable command ID before dispatch and retry only the same ID. Optimistic UI may show “requesting” but cannot advance server-owned state.

- [ ] **Step 4: Bind commands to exact current fences**

Every command reads the latest intent revision/cancel epoch and candidate/checkpoint/evaluation/preview/approval/conflict hashes required by its schema. If a required binding is missing/stale, disable the action and explain why; do not send a weaker command.

- [ ] **Step 5: Keep React thin and mount-safe**

`useDesignRun` uses `useSyncExternalStore`; it does not own the run's abort controller. Mount/unmount subscribes/unsubscribes only. `disposeView` releases view-local LocalScene ownership if no editor view remains, while the durable session/stream manager stays attached at workspace application scope. When a view is acquired again, the session explicitly refetches/verifies if necessary and reprojects its retained `lastAppliedCheckpoint` before reporting preview-ready; a remount never waits for a new stream event to restore the stable overlay.

- [ ] **Step 6: Verify and commit**

Run: `pnpm web:test -- features/design-agent/designRunSession features/design-agent/useDesignRun && pnpm web:check-types`

```bash
git add packages/client/product/src/features/design-agent packages/client/product/__tests__/features/design-agent
git commit -m "feat(design-agent): own durable client sessions"
```

**Completion criterion:** the run is independent of React/chat lifetime; all commands are idempotent and fence-bound; only explicit `CANCEL` requests server cancellation.

### Task U4: Stable Checkpoint Projection and Canonical Handoff

**Files:** `checkpointArtifact.ts`, `checkpointProjection.ts`, `canonicalHandoff.ts`, moved pure resource helpers, tests.

**Interfaces:**
- Consumes: immutable server checkpoint manifest/artifacts and local LocalScene/WorkspaceDoc accessors.
- Produces: owner-scoped stable preview and exact committed handoff.

- [ ] **Step 1: Write no-canonical-write and last-good tests**

```ts
it('projects a checkpoint without changing WorkspaceDoc', async () => {
  const before = Y.encodeStateVector(doc.ydoc)
  await projector.publish(validCheckpoint())
  expect(Y.encodeStateVector(doc.ydoc)).toEqual(before)
})

it('keeps the last good preview when the next checkpoint is incomplete', async () => {
  await projector.publish(checkpoint(1))
  await expect(projector.publish(corruptCheckpoint(2))).rejects.toThrow()
  expect(projector.currentCheckpointId()).toBe('checkpoint-1')
})

it('retries a transient projection failure before acknowledging its event', async () => {
  expect(await failThenProjectSameCheckpoint()).toMatchObject({ projected: true, acknowledgedAfterProjection: true })
})

it('reprojects the retained checkpoint when the editor view reopens', async () => {
  expect(await closeAndReopenView()).toMatchObject({ checkpointId: 'checkpoint-1', waitedForNewEvent: false })
})
```

- [ ] **Step 2: Validate the complete checkpoint before touching LocalScene**

Fetch the shared `SemanticCheckpointManifestV1` and owner-authorized resources, enforce schema/version/size/count limits, verify every content hash, root/resource dependency, parent-first identity, placement transform, and renderer capability. Match the complete shared fence bundle byte-for-byte: run epoch, numeric and immutable intent revision ID/hash, cancel epoch, base document version/hash, context/profile hash, policy version/hash, branch version, lease generation, and checkpoint/candidate hashes. Prepare fonts/images/resources off-scene. Reject any partial, stale, cross-owner, or dependency-open artifact.

- [ ] **Step 3: Publish one owner-scoped LocalScene batch**

Reuse/move only the pure resource preparation and parent-first projection logic whose migrated tests still pass. Apply the prepared full checkpoint in one LocalScene owner batch, then atomically set `lastGoodCheckpoint`. On transient fetch/verification/projection failure, keep the previous owner batch visible, preserve the blocked replay cursor, and retry the same immutable artifact with bounded backoff/snapshot reconciliation; do not ACK until success or an explicit server state makes the checkpoint obsolete. On view acquisition, reproject the retained last-good checkpoint even when no new event arrives. Coalesce superseded complete checkpoints; never splice operations from two revisions or mutate source coordinates client-side.

- [ ] **Step 4: Keep presence separate from scene mutation**

Presence updates the panel/canvas activity indicator immediately and every 750 ms without creating fake nodes/deltas. Semantic checkpoint timing metrics record server-ready, download/verify, projection, and visible timestamps independently.

- [ ] **Step 5: Implement authoritative canonical handoff**

On `COMMIT_PERSISTED`, retain the last-good overlay. Observe U0's local `WorkspaceDoc` design-agent receipt/root and committed revision through the authenticated collaboration path. Clear the overlay only after the exact transaction ID, patch hash, committed revision, and server document sequence are visible and the renderer has acknowledged that canonical scene revision. Timeout shows “committed, syncing” and reconciles; it never applies the candidate locally.

- [ ] **Step 6: Handle canonical dependency changes**

Workspace/head changes while previewing emit a fence-bound `CANONICAL_DEPENDENCY_CHANGED` command. The client keeps the last-good preview visibly marked stale until the server classifies/rebases/conflicts; it does not guess merge safety.

- [ ] **Step 7: Verify and commit**

Run: `pnpm web:test -- features/design-agent/checkpoint features/design-agent/canonicalHandoff && pnpm renderer:test && pnpm web:check-types`

```bash
git add packages/client/product/src/features/design-agent packages/client/product/__tests__/features/design-agent
git commit -m "feat(design-agent): project stable server checkpoints"
```

**Completion criterion:** checkpoint projection is dependency-closed and off-canon; failed/newer artifacts never erase the last-good preview; canonical handoff occurs only after the authoritative server transaction arrives through document sync.

### Task U5: Full Product Status, Controls, Review, Conflict, and Rollback UI

**Files:** all `ui/*`, `AiChatSpace.tsx`, `AiChatInput.tsx`, DOM/accessibility tests.

**Interfaces:**
- Consumes: `DesignRunViewStateV2`, allowed server commands, request evidence state.
- Produces: complete non-motion user experience for every executable profile state.

- [ ] **Step 1: Write a state/surface matrix test**

For every reducer state, assert exact visible stage/scope, draft-vs-committed label, last checkpoint status, available/disabled controls, and primary next action. No terminal/conflict/review state may render only a generic spinner or generic error.

- [ ] **Step 2: Implement prompt/evidence and immediate truthful activity**

The composer supports prompt plus evidence picker. On accepted local start, immediately show “connecting/understanding request”; subsequent server presence shows actual stage and scope. The design run does not use the chat model selector value. Preserve chat model selection only for independent chat behavior, clearly separate from design generation.

- [ ] **Step 3: Implement exhaustive controls**

Render only legal server-advertised controls: steer, pause, resume, cancel, reconnect, take over; candidate select; accept all/partial/reject; approve/approve-with-limits/reauthorize; conflict resolution; rollback. Each has pending receipt, rejection/stale reason, accessibility name, keyboard behavior, and destructive-action confirmation proportional to effect.

- [ ] **Step 4: Implement candidate and decision review**

Show direction axes and candidate differences, semantic diff, affected/protected scope, validation vector by named construct/status, unknown/error/manual review, provenance/reference use, budget/cost truth, and approval bindings. Advisory aesthetic evidence is labeled uncertain and cannot appear as a pass badge or overall score.

- [ ] **Step 5: Implement partial acceptance and conflict surfaces**

Partial selection works over the server-provided dependency graph, previews closure additions/exclusions, and sends exact hashes. Conflict UI shows live-vs-candidate overlap, server classification, preserved changes, and only allowed resolution commands; no “force overwrite” shortcut exists unless a future frozen contract explicitly authorizes it.

- [ ] **Step 6: Implement terminal/commit/rollback truth**

Distinguish committed-and-synced, committed-syncing, cancelled-before-commit, cancelled-after-commit-with-rollback-offer, unknown persistence/reconciling, rollback review, rollback conflict, rollback `COMMITTED`, `PARTIAL_COMPENSATION`, `IMPOSSIBLE`, `INDETERMINATE`, `ALREADY_REVERSED`, and `DENIED`. The UI cannot rewrite `COMMIT_PERSISTED` as cancelled because a later cancel was requested or collapse impossible/indeterminate into a generic failure.

- [ ] **Step 7: Verify DOM and accessibility behavior**

Run: `pnpm web:test -- features/design-agent/ui editor/ai-chat && pnpm web:check-types && pnpm --filter=@repo/product lint`

- [ ] **Step 8: Commit UI**

```bash
git add packages/client/product/src/features/design-agent packages/client/product/src/features/editor/ai-chat packages/client/product/__tests__
git commit -m "feat(design-agent): expose complete design run controls"
```

**Completion criterion:** every meaningful lifecycle/control/decision/conflict/rollback state is inspectable and actionable without motion, hidden generic states, fabricated quality certainty, or client-side authority.

### Task U6: Production Principal, Session Ownership, and Route Cutover

**Files:** client integration files, server request context/auth/frontier-run route composition, architecture tests.

**Interfaces:**
- Consumes: product authentication/session context and the complete v2 server composition.
- Produces: normal production traffic exclusively through authenticated `frontierRun` v2.

- [ ] **Step 1: Write fail-closed product-route tests**

Prove unauthenticated start/command/events/checkpoint/evidence upload return authorization failure before data/provider access; a forged body actor is rejected by the strict schema; actor/run/workspace mismatch cannot read streams/artifacts; revoked/expired/rotated sessions stop RPC/SSE/WS access; CSRF/origin attacks fail; development principal seams and in-memory auth stores are absent from production composition.

- [ ] **Step 2: Implement OIDC Authorization Code + PKCE and durable identities/sessions**

Complete the configured OIDC adapter with Authorization Code + PKCE, signed state, nonce, exact issuer/audience/redirect validation, and one-time expiring login transactions. Implement PostgreSQL user/identity and session/token-family repositories in Plan 44's database. Store only hashes of opaque access/refresh secrets. Enforce unique provider subject, verified-email linking policy, absolute/sliding expiry, refresh rotation, reuse detection/revoke-family, sign-out/revoke-all, bounded device/IP hash metadata, and audit. Provider client secret/key material comes only through `SecretsProvider`/validated server config.

- [ ] **Step 3: Implement browser cookies, CSRF, refresh, and credentialed RPC**

`auth-browser.http.ts` owns `/auth/oidc/:provider/start`, callback, `/auth/session`, refresh, and sign-out. It sets opaque Secure+HttpOnly+SameSite=Lax+Path=/ cookies (host-only in production); tokens never enter URLs, JavaScript, local storage, or the oRPC body. `/auth/session` returns the minimal principal plus an in-memory CSRF token bound to the live session. Validate exact allowed `Origin` and that token on every cookie-authenticated state-changing RPC/auth request. Enable CORS credentials only for configured origins. `rpcLink.ts` uses the existing single link with `credentials: 'include'` and the session-bound CSRF header; SSE uses the same fetch path.

`AuthBoundary` bootstraps/refreshes the session, renders a production sign-in surface when absent, and clears the in-memory token on revoke. No design session starts before auth readiness.

- [ ] **Step 4: Propagate and continuously enforce the real principal**

`authenticate-request.ts` parses cookies, calls the completed `verifySession` use case, rechecks the live PostgreSQL session/revocation generation, and registers `authenticatedPrincipal` in the Awilix request scope before oRPC handling. Frontier handlers resolve only that key and then enforce workspace/document membership/role grants. Long-lived SSE and WS capture session ID/generation/expiry and close on expiry or Redis revocation notification; they do not remain authorized forever after the opening check. Tests may inject a typed trusted principal only through a test composition seam.

Remove product reliance on `frontierRunPrincipal`, caller-controlled auth headers/body fields, frontier-draft's development principal, in-memory session/user stores, and skeleton token fallback. Production startup requires at least one configured OIDC provider and working auth DB/migrations.

- [ ] **Step 5: Mount the design session at workspace application lifetime**

Create one workspace-scoped session registry/provider above `AiChatSpace`. `Layout` retrieves the current run view but does not construct/abort the durable run per panel/task. Production and development builds use the same product path.

- [ ] **Step 6: Remove all DEV gates around design generation**

Remove `import.meta.env.DEV` checks that hide live design status, prevent start, or exclude the surface from production. Keep unrelated editor devtools/evaluator gates intact.

- [ ] **Step 7: Remove the legacy client and normal server route**

Delete the duplicated live-draft contract/gateway/run/apply path and migrate only proved pure helpers. Remove `frontierDraft.generate` from `apiContract`/product routing and any production bundle reference. Unmount and remove the old `frontierRun.acceptCandidate` and `frontierRun.commitCandidate` procedures/use-case registrations rather than hiding them under a legacy child. Remove `commitAcceptedCandidate` from the workspace public barrel; extract only its proved low-level prepare/apply invariants behind the internal implementation of `commitDesignAgentTransaction`. The old candidate ledger may remain readable for migration, but no route can create a new legacy commit.

If an emergency operational rollback window is required, it may revert the entire deployment to the prior reviewed server/client pair; it is not a simultaneously mounted fallback route in the new process.

- [ ] **Step 8: Add static architecture enforcement**

The invariant test scans production sources and fails on `frontierDraft.generate`, legacy `frontierRun.acceptCandidate`/`commitCandidate`, a public `commitAcceptedCandidate`, a local mirror of `RunEventSchema`, browser-supplied actor/model/provider fields, imports of canonical candidate commit functions, `applyDraftCandidate`, `applyPreparedDraftCandidate`, `applyCandidateOperations`, `atomicWithPreparedCandidateResources`, or an `import.meta.env.DEV` ancestor around `DesignRunPanel`. A dependency-graph assertion permits only WorkspaceDoc reads/subscriptions and owner-scoped LocalScene projection from `features/design-agent`.

- [ ] **Step 9: Verify production build and commit**

Run: `pnpm web:test && pnpm web:check-types && pnpm --filter=@repo/product lint && pnpm --filter=@repo/product test:production-bundles && pnpm e2e:build:web && pnpm server:test -- auth frontier-run integration/auth && pnpm server:check-types`

```bash
git -C .private/crystal-server add apps/server/src/features/frontier-run apps/server/src/features/auth apps/server/src/main apps/server/__tests__
git -C .private/crystal-server commit -m "feat(design-agent): authenticate frontier run product traffic"
git add packages/client/product packages/server/api-contracts
git commit -m "feat(design-agent): cut product over to frontier run v2"
```

**Completion criterion:** a real OIDC-authenticated, non-revoked production user reaches v2 through cookie+CSRF protected requests and resource authorization; expiry/revocation closes streams; no product code can call the legacy generator or commit a candidate locally; DEV gates do not alter the lifecycle.

### Task U7: End-to-End Failure Matrix and Mechanical Coverage Closure

**Files:** E2E specs/catalog, fixtures/reset, client/server integration tests, coverage registrations.

- [ ] **Step 1: Add deterministic E2E fixtures at real boundaries**

Use a scripted provider implementing the production provider port, real server HTTP/SSE, PostgreSQL/MinIO/Redis, authoritative workspace persistence/collaboration, authenticated browser renderer/LocalScene, and shared contracts. Scripted model output controls timing/failures but does not bypass compiler, validation, commit, or rollback modules. Register `design-agent` in the closed E2E suite registry, CLI selection tree, spec catalog, and expected-product-suite tests before invoking it.

- [ ] **Step 2: Prove the happy vertical**

Blank workspace → prompt/evidence → immediate presence → parallel work → at least one stable checkpoint → candidate review → accept/approve → atomic commit → collaboration handoff → overlay removal → exact terminal outcome. Assert one provider effect per work identity and one canonical transaction.

- [ ] **Step 3: Prove streaming and control scenarios**

Cover slow first provider token with <1,000 ms truthful first paint, every heartbeat gap <1,000 ms, multiple semantic checkpoints at non-fixed cadence, stream disconnect/replay, duplicate event, sequence gap, pause/resume, steer with quarantined late result, take-over, cancel before permit, and cancel after persisted commit.

- [ ] **Step 4: Prove decision/durability scenarios**

Cover validator timeout/missing/error, repair ineligible/exhausted, zero/one/many portfolio, partial acceptance closure, approval expiry/revoke/change, disjoint safe rebase with full rereview, semantic conflict, lost commit response, crash after commit before projection, outbox recovery, rollback preserving later human edits, and rollback conflict.

- [ ] **Step 5: Prove profile-disabled and security scenarios**

Existing selection/edit/repair/redesign/migrate requests terminate `NEEDS_CONTEXT` before provider dispatch. Memory and both bridge worker counts remain zero with disabled settlements and no backlog. Cross-user/run/workspace stream, artifact, ACK, approval, commit, and rollback access is denied.

- [ ] **Step 6: Close generated implementation coverage**

Export client test registrations for every client-observable executable edge/passive contract. Run the physical catalog coverage validator and require zero missing, duplicate, stale, or illegal-disabled rows across M/A/B/C/RB/profile/client.

- [ ] **Step 7: Verify and commit E2E**

```bash
pnpm e2e:build:web
pnpm e2e:web -- --suite design-agent
pnpm design-agent:coverage
```

```bash
git add e2e packages/client/product/__tests__ docs/research/design-frontier/algorithm-v0.2-implementation-coverage.generated.json
git commit -m "test(design-agent): verify full product lifecycle"
```

**Completion criterion:** automated tests exercise the real product boundaries for all mandatory scenarios, prove timing/ACK/canonical invariants, and close every executable graph row.

### Task U8: Full Verification, Clean Reviews, and Final Server Gitlink

**Files:** no new behavior; verification fixes remain in their owning modules.

- [ ] **Step 1: Verify frozen inputs without requiring the pre-edit HEAD**

Run the input/hash/cardinality mode of the freeze verifier and both original validators. The selected code baseline was checked before Task C1; final verification proves the frozen dossier/graph did not drift.

```bash
pnpm design-agent:freeze
node docs/research/design-frontier/validate-algorithm-v0.2.mjs \
  docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw \
  docs/research/design-frontier/algorithm-v0.2-graph-manifest.json
node --test docs/research/design-frontier/validate-algorithm-v0.2*.test.mjs
```

- [ ] **Step 2: Run complete repository verification**

```bash
pnpm design-agent:coverage
pnpm server:test
pnpm server:check-types
pnpm server:lint
pnpm workspace:test
pnpm workspace:check-types
pnpm web:test
pnpm web:check-types
pnpm renderer:test
pnpm renderer:check-types
pnpm lint
pnpm e2e:build:web
pnpm e2e:web -- --suite design-agent
```

- [ ] **Step 3: Request two independent clean reviews**

Use `superpowers:requesting-code-review` twice with separate reviewers: one compares implementation/coverage to the frozen specification and physical graph; the other reviews correctness, module depth, security, concurrency, durability, failure handling, and maintainability. Reviewers receive frozen sources and diff, not the implementation agents' conclusions. Resolve every blocking finding in the owning task and rerun affected plus full checks.

- [ ] **Step 4: Confirm hard final invariants**

```text
algorithm graph: 1313 nodes / 3253 edges / no issues
frozen suite: >=514 passed / 0 failed / 0 skipped / 0 todo
implementation coverage: 0 missing / 0 duplicate / 0 stale / 0 illegal-disabled
normal product route: frontierRun v2 only
canonical mutation owner: WorkspaceDoc commitDesignAgentTransaction only
terminal outcome owner: M terminal authority only
production memory adapters: 0
client canonical candidate writes: 0
```

- [ ] **Step 5: Record the final server commit in the superproject**

Only after server verification and reviews pass, update the superproject gitlink from the frozen selected server baseline to the final `codex/design-agent-v0.2-server` commit. Confirm the server repository is clean and the gitlink resolves to that exact reviewed commit.

```bash
git -C .private/crystal-server status --short
git -C .private/crystal-server rev-parse HEAD
git add .private/crystal-server
git commit -m "build(design-agent): record reviewed server implementation"
```

**Completion criterion:** every automated check and both clean reviews pass, frozen inputs are unchanged, and the superproject records exactly the reviewed server commit without absorbing unrelated checkout changes.

## Plan Verification

```bash
pnpm design-agent:freeze
pnpm design-agent:coverage
pnpm server:test
pnpm server:check-types
pnpm server:lint
pnpm workspace:test
pnpm workspace:check-types
pnpm web:test
pnpm web:check-types
pnpm renderer:test
pnpm renderer:check-types
pnpm lint
pnpm e2e:build:web
pnpm e2e:web -- --suite design-agent
```

## Completion Criterion

A production user can start a greenfield prompt-to-design run with request-local evidence, see truthful activity within one second and stable validated checkpoints as they become ready, control/reconnect/review/approve/conflict-resolve/rollback the run, and receive one authoritative synchronized canonical commit. The client never chooses a provider, invents authority, mutates the canonical design from a candidate, acknowledges presence as durable, repeats work after reconnect, or falls back to the legacy generator.
