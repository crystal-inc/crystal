# Stage 0A final fix report

Date: 2026-08-26
Fix base: `8b582dc1f26957cbf91ddaa59ae80e6dc4ba19f2`

## Outcome

All four Important findings and both Minor findings from `final-review.md` are closed in this wave. The changes reserve input sequence and time synchronously, bind visual identity only after successful handler settlement, partition native-frame deduplication by session, repair the branch-owned latency type errors, update the five stale capability-first tests, replace the trace-record double cast with a discriminated union, and move the Rust trace vocabularies into the schema generator.

No protected dirty engine/product geometry or host-contract files were touched. The two renderer type errors that remain in the shared worktree are unrelated pre-existing edits in `SceneResourceSource.test.ts` and `SceneGeometrySystem.frameStats.test.ts`.

## Design and scope

- `InteractionLayer` reserves an input before invoking the selected handler. Synchronous handlers bind immediately after returning. Promise handlers bind only on fulfilled settlement, after their workspace commit has landed; rejection, ignored dispatch, teardown, reset, visibility loss, pointer cancellation, and host loss terminalize the reservation without scene or viewport revisions.
- `InputLatencyProbe` has separate bounded reservation and visually-bound states. Capacity, timeout, cancellation, supersession, disable, and protocol mismatch cover both states. Selection is by the synchronously reserved `inputSeq`, so reverse promise settlement cannot reorder event identity.
- The native host integration asserts the exact committed tuple and exact presented reply, plus an exact `unpainted` result for a native commit with no visual work.
- Native frame deduplication now keys `sessionId`, producer ID, and native frame ID. The existing same-session example remains, a cross-session example was added, and a fast-check property strengthens the session partition invariant.
- `TraceRecordV2` is now the union of `TraceCapabilitiesRecordV2`, `TraceCausalRecordV2`, and `TraceSessionStopV2` over a shared envelope. Capability inventory and terminal losses are required in their arms; causal subject samples cannot be mistaken for capability subject names. `CanvasTraceRecorder.#buildRecord` uses explicit branches and contains neither the former `as unknown as TraceRecordV2` nor the session-stop cast.
- The schema generator emits canonical ordered Rust arrays for record kinds, actions, subjects, reasons, probe IDs, and clock IDs. The native profile writer consumes those arrays directly; the former six manual arrays were removed.

## RED evidence

### Async reservation and identity

- `pnpm --filter=@repo/renderer test -- InteractionLayer.test.ts -t 'binds a delayed handler input|terminalizes a rejected delayed handler|cancels an unsettled input reservation'`
  - RED: 3 failed. Delayed success exposed scene revision 11 before settlement instead of remaining unbound until revision 12; rejection and teardown produced no terminal evidence.
- Mutation-sensitivity check: with `latestPendingMark` temporarily changed to insertion order, `pnpm --filter=@repo/renderer test -- InputLatencyProbe.test.ts -t 'preserves event sequence when asynchronous reservations bind out of order'`
  - RED: 1 failed; expected sequence 8/revisions 18:4, received sequence 7/revisions 17:3.

### Session-partitioned native frame deduplication

- `pnpm --filter=@repo/renderer test -- profileTraceParser.test.ts -t 'partitions native-frame deduplication by session|property: equal native producer/frame IDs remain independent across sessions'`
  - RED: 2 failed. Only `session-a` survived; the property shrank to native frame ID 1.

### Branch-owned latency types

- `pnpm --filter=@repo/renderer check-types`
  - RED: four errors at baseline. Branch-owned: missing `inputMs` in `inputLatency.test.ts`, and an impossible `"confirmed"` discriminator comparison in `inputLatency.ts`. Unrelated: `SceneResourceSource.test.ts:134` and `SceneGeometrySystem.frameStats.test.ts:27`.

### Five stale capability-first tests

- `pnpm --dir apps/native exec vitest run __tests__/host/tauriRenderCoreHost.trace.test.ts`
  - RED: 3 failed / 7 passed at baseline. The breadcrumb test omitted capability and stop records; empty settled and untraced-v1 tests incorrectly expected no recorder envelope.
- `cargo test --manifest-path packages/render-core/Cargo.toml --lib producer_loss_segments_above_u32_max_acknowledge_exactly_once -- --nocapture`
  - RED: expected two records, received three because native capability is sequence 1.
- `cargo test --manifest-path packages/render-core/Cargo.toml --lib transient_encode_failure_persists_degradation_after_source_recovery -- --nocapture`
  - RED: expected one retained record, received capability plus frame; the emitted inventory also gained capability-first and per-scope degradation records.

### Minor 5: discriminated record union

- `pnpm --filter=@repo/renderer check-types` with the type regression in `CanvasTraceRecorder.test.ts`
  - RED: capability `subjects` was `TraceSubjectSampleV2[] | undefined`, `sequenceBase` was optional, and session-stop `losses` was optional. These were reported alongside the known unrelated dirty-worktree errors.

### Minor 6: generated Rust vocabularies

- `cargo test --manifest-path packages/render-core/Cargo.toml --test trace_schema_v2 generated_rust_vocabularies_preserve_canonical_schema_order -- --nocapture`
  - RED: unresolved imports for all six generated arrays.

## GREEN evidence

- Async `InteractionLayer` regressions: 3/3 passed after reservation/binding split.
- Reverse-settlement mutation restored: 1/1 passed with max-`inputSeq` selection.
- Parser session example, session property, and existing same-session dedupe: 3/3 passed.
- `pnpm --filter=@repo/renderer test -- InteractionLayer.test.ts InputLatencyProbe.test.ts inputLatency.test.ts latencyGesture.test.ts profileTraceParser.test.ts CanvasTraceRecorder.test.ts`: 131/131 passed, 6 files, no type errors.
- `pnpm --dir apps/native exec vitest run __tests__/host/tauriRenderCoreHost.trace.test.ts`: 11/11 passed, including exact native present, native unpainted, and the three updated capability/terminal inventories.
- Exact Rust stale tests: 1/1 and 1/1 passed.
- `cargo test --manifest-path packages/render-core/Cargo.toml --lib`: 812 passed, 1 ignored, 0 failed.
- `cargo test --manifest-path packages/render-core/Cargo.toml --test trace_schema_v2`: 9/9 passed.
- `cargo test --manifest-path apps/native/src-tauri/Cargo.toml -p tauri-plugin-crystal-dev-profile --lib`: 25/25 passed.
- `pnpm exec tsx scripts/generate-profiler-trace.ts --check`: passed.
- Shared-worktree `pnpm --filter=@repo/renderer check-types`: only the two unrelated pre-existing errors remain; every Stage 0A-owned file is clean.

## Required aggregate verification

- `pnpm profiler:test:integrity`: passed. This includes `profiler:test:foundation`; renderer trace 162/162, native TS 26/26, render-core trace integration 69/69, native profile trace 26/26, and qualification/latency 43/43. The two pre-existing Rust warnings remained warnings: unused `TRACE_REASON_BROKEN_CAUSAL_LINEAGE` and dead `clean_v1_frame` in `trace_frame_commit.rs`.
- `pnpm profiler:bench:foundation`: passed 4/4. Recorder-core p95 delta `0.009055582031249898 ms` (`0.05433349218749938%` of frame budget), CI95 `[0.008994384765625085, 0.009398152343749633] ms`, 262,144 admissions, 0 drops, 8,182,185 bytes headroom.

## Clean-worktree type proof

- Created detached worktree `/private/tmp/crystal-stage0a-type-proof-c9c607179` at committed HEAD `c9c607179`.
- `pnpm --filter=@repo/renderer check-types` reproduced only the same two unrelated errors: `__tests__/render-core/SceneResourceSource.test.ts:134` (`number[]` versus `Uint8Array`) and `__tests__/systems/SceneGeometrySystem.frameStats.test.ts:26` (stale `variables` field).
- A temporary clean-worktree-only `tsconfig.stage0a.json` excluded exactly those two unrelated test paths. `pnpm exec tsc --noEmit -p tsconfig.stage0a.json` then passed with no output, proving every Stage 0A source and test path type-checks at the committed HEAD. The temporary config was not staged.

## Cached diff audit

- Before commit, `git diff --cached --name-status` listed exactly 20 owned files: this report, the focused renderer/native/Rust tests, the latency and trace production files, the generator/generated Rust artifact, and the native profile writer.
- `git diff --cached --stat`: 20 files, 1,186 insertions, 225 deletions.
- `git diff --cached --check`: clean after removing the report's only trailing whitespace.
- All unrelated shared-worktree modifications remained unstaged.

## Minor dispositions

- Minor 5 — implemented locally. One shared envelope plus three discriminated record arms removed both casts with changes limited to trace types, recorder construction, and focused tests.
- Minor 6 — implemented generator-first. Six canonical arrays are emitted from the existing schema and consumed by the native writer; no second vocabulary list remains.

## Concerns

- The shared worktree remains intentionally dirty outside this fix. Its two unrelated renderer type errors require their owners to resolve them; they do not affect the clean final-HEAD proof.
- No compatibility IDs or canonical ordering changed. The generated TypeScript artifact was byte-identical; only the generated Rust artifact gained arrays.

## Exceptional async-context fix round

Date: 2026-08-29
Fix base: `6b90b618866bfc733a68ca17365d0c8ebbb328da`

### Outcome and design

The residual async-context Important and its directly related error-path Minor are closed without changing the latency probe API. Every layer-owned reservation now retains the page ID and graph owner captured synchronously after the probe reserves its input sequence and timestamp. Fulfilled handlers bind visual revisions only while both current owners still match. The state subscription checks pending reservation ownership even after pointer-up has cleared the active handler, so a page or graph switch terminalizes the old input exactly once and late fulfillment is inert.

The unmeasured/inactive hot path retains its early return. The only new per-event allocation is the small ownership envelope for an enabled, measured reservation; active reconciliation reuses one page/graph read instead of repeating those reads for diagnostics. Synchronous handlers still bind before `route` returns.

Dispatch now cancels an already-created reservation before rethrowing the original synchronous handler error. Post-settlement owner and visual-identity reads run inside the binding terminalizer, so a read failure cancels the reservation and cannot reject the discarded continuation. The independently tracked handler Promise is unchanged: rejection still produces the original `[InteractionLayer] async handler failed` log and terminalizes without revisions.

Files changed in this round:

- `packages/renderer/src/interactions/InteractionLayer.ts`
- `packages/renderer/__tests__/interactions/InteractionLayer.test.ts`
- this already-tracked report, append-only

### RED evidence

- `pnpm --filter=@repo/renderer test -- __tests__/interactions/InteractionLayer.test.ts`
  - Tests-only RED: 3 failed / 55 passed (58 total), no type errors, plus one Vitest unhandled rejection.
  - The real delayed pointer-up lifecycle returned no terminal sample after the handler became inactive and page/graph ownership changed.
  - A synchronous handler throw rethrew the original error but left the reservation unresolved.
  - A delayed settlement whose graph read threw left the reservation unresolved and surfaced `Error: graph read failed` as an unhandled rejection.
  - Same-context delayed settlement, rejected-handler terminalization, and teardown/late-settlement behavior remained green before the production edit.

### GREEN and focused verification

- `pnpm --filter=@repo/renderer test -- __tests__/interactions/InteractionLayer.test.ts`
  - 59/59 passed, one file, no type errors, no unhandled errors.
- Fresh final focused command: `pnpm --filter=@repo/renderer test -- __tests__/interactions/InteractionLayer.test.ts __tests__/render-core/latency/InputLatencyProbe.test.ts __tests__/render-core/latency/inputLatency.test.ts`
  - 80/80 passed, three files, no type errors.
  - This covers context-switch cancellation after real delayed pointer-up, late fulfillment after cancellation, same-context delayed binding, synchronous binding, synchronous throw/rethrow, context-read failure, rejected-handler logging, teardown, and reverse settlement order.
- Error-path proof is exact: cancellation samples contain only `kind`, `inputSeq`, and `gesture`, with no scene or viewport revisions; late settlement yields no second sample; the context-read test completes without Vitest's unhandled-error inventory; and the rejected handler logs its original error exactly once.

### Renderer Stage 0A type evidence

- `pnpm --filter=@repo/renderer check-types`
  - Reported only the two documented unrelated dirty-worktree errors: `__tests__/render-core/SceneResourceSource.test.ts:134` (`number[]` versus `Uint8Array`) and `__tests__/systems/SceneGeometrySystem.frameStats.test.ts:27` (stale `variables` field).
- A temporary config outside the repository excluded exactly those two unrelated paths. `pnpm --dir packages/renderer exec tsc --noEmit --incremental false -p /private/tmp/crystal-stage0a-exceptional-tsconfig.json` passed with no output. The temporary file was removed and was never staged.
- Both changed files were also type-checked by the fresh focused Vitest run with `Type Errors  no errors`.

### Required aggregate verification

- `pnpm profiler:test:foundation`
  - The restricted-sandbox attempt stopped before tests because `tsx` could not create its local IPC socket (`listen EPERM`).
  - The first permitted cold run passed renderer trace 162/162, then one unchanged native architecture contract exceeded its fixed 5-second timeout (25/26 native TS passed). An immediate warm-cache rerun passed completely: renderer trace 162/162, native TS 26/26, render-core trace integration 69/69, and native profile trace 26/26.
  - The two pre-existing Rust warnings remained warnings: unused `TRACE_REASON_BROKEN_CAUSAL_LINEAGE` and dead `clean_v1_frame` in `trace_frame_commit.rs`.
- `pnpm profiler:test:integrity`
  - Passed end to end: foundation totals above plus qualification/latency 43/43; no type errors.
- `pnpm profiler:bench:foundation`
  - Passed 4/4. Recorder-core p95 delta `0.008975260742187796 ms` (`0.05385156445312677%` of frame budget), CI95 `[0.008907348632811729, 0.009238404296874947] ms`, 262,144 admissions, 0 drops, and 8,182,185 bytes headroom.

### Minor disposition

- The directly related error-path Minor is implemented locally in `InteractionLayer`: synchronous throw cleanup and settlement-continuation failures are terminal and non-leaking while original handler error/rejection behavior is preserved. No probe or API change was needed.

### Cached diff audit

- `git diff --cached --name-status` listed exactly the append-only tracked report plus the two authorized InteractionLayer production/test files.
- `git diff --cached --stat`: 3 files, 384 insertions, 36 deletions. Formatter-only churn was removed before this final audit.
- `git diff --cached --check`: clean.

### Concerns

- The shared worktree remains intentionally dirty outside these two implementation/test paths and this report hunk. No protected engine/product geometry or host-contract path was touched.
- The one cold native architecture timeout was load-sensitive and did not repeat in the required warm foundation rerun or the subsequent full integrity run.

## Production-like bound-mark context fix

Date: 2026-08-29
Fix base: `644c18689b7ee7cb51714e777e59eaa3b5142123`

### Outcome and design

The production-like selection lifecycle now cancels all latency state owned by the layer's canvas when a pending envelope observes either a page-only or graph-only mismatch. `reconcileContext` detects the mismatch without allocating or mutating during iteration, then invokes the existing whole-canvas terminalizer. That terminalizer asks the probe to cancel first, so it resolves its bound marks and unbound reservations once in sequence order; layer envelopes are then canceled and cleared, with their membership/settlement guards making those follow-up calls inert.

This preserves the established terminal contract. The synchronously bound pointer-down reports `unsupported` with its honest old scene/viewport tuple. The delayed, unbound pointer-up reports `unsupported` without revisions. Neither can be claimed or confirmed by the new context, no new-context revision is attached, and late handler fulfillment produces no second sample. No probe or API change was made.

The production-like test handler deliberately matches `SelectionHandler`'s relevant contract while avoiding that handler's large geometry/selection fixture: it measures both pointer-down and pointer-up as `selection`, handles pointer-down synchronously, becomes inactive during pointer-up, and returns a delayed terminal Promise.

Files changed in this round:

- `packages/renderer/src/interactions/InteractionLayer.ts`
- `packages/renderer/__tests__/interactions/InteractionLayer.test.ts`
- this already-tracked report, append-only

### RED evidence

- Tests-only command: `pnpm --filter=@repo/renderer test -- __tests__/interactions/InteractionLayer.test.ts -t "cancels every old-context measured input"`
  - RED: 2 failed / 58 skipped (60 discovered), no type errors.
  - Both the page-only and graph-only cases expected sequences 1 and 2 to terminalize but received only unbound sequence 2. The synchronously bound pointer-down at sequence 1 remained inside `InputLatencyProbe.pending`.
- After applying only the ledger-mandated whole-canvas seam, the same command remained RED 2/2 against the initial no-revisions assertion: both sequences now terminalized, but bound sequence 1 correctly retained its already-established old identity `{ sceneRevision: 11, viewportRevision: 1 }`.
- Contract inspection established that `BoundUnresolvedInputLatency` intentionally preserves old bound identity, while only `UnboundUnresolvedInputLatency` forbids revisions. The ledger ruling accepted that distinct terminal shape and prohibited a probe/API change.

### GREEN and focused verification

- Exact regression command above: 2/2 passed, 58 skipped, no type errors.
- Fresh final command: `pnpm --filter=@repo/renderer test -- __tests__/interactions/InteractionLayer.test.ts __tests__/render-core/latency/InputLatencyProbe.test.ts __tests__/render-core/latency/inputLatency.test.ts`
  - 81/81 passed across three files, no type errors.
  - The two mismatch cases separately assert page-only and graph-only cancellation; old bound identity `11/1`; revision-free unbound release; zero latest/claimable identity; rejection of a late presented-frame reply; and inert late fulfillment with no duplicate sample.
  - The same run keeps same-context delayed settlement, reverse settlement, synchronous handlers, synchronous throw/rethrow, context-read failure, handler rejection/logging, teardown, reset, visibility, and host-loss behavior green.

### Renderer Stage 0A type evidence

- `pnpm --filter=@repo/renderer check-types` again reported only the two documented unrelated dirty-worktree errors: `__tests__/render-core/SceneResourceSource.test.ts:134` (`number[]` versus `Uint8Array`) and `__tests__/systems/SceneGeometrySystem.frameStats.test.ts:27` (stale `variables` field).
- A temporary external config excluded exactly those two paths. `pnpm --dir packages/renderer exec tsc --noEmit --incremental false -p /private/tmp/crystal-stage0a-bound-mark-tsconfig.json` passed with no output after the final code change. The temporary config was removed and never staged.

### Required aggregate verification

- `pnpm profiler:test:foundation`
  - The first permitted cold run passed renderer trace 162/162, then the unchanged native architecture subprocess exceeded its fixed 5-second timeout at 5.7 seconds (25/26 native TS passed).
  - The immediate warm-cache rerun passed completely: renderer trace 162/162, native TS 26/26, render-core trace integration 69/69, and native profile trace 26/26.
  - The two pre-existing Rust warnings remained warnings: unused `TRACE_REASON_BROKEN_CAUSAL_LINEAGE` and dead `clean_v1_frame` in `trace_frame_commit.rs`.
- `pnpm profiler:test:integrity`
  - Passed end to end: foundation totals above plus qualification/latency 43/43; no type errors. The native architecture contract passed again in 2.6 seconds.
- `pnpm profiler:bench:foundation`
  - Passed 4/4. Recorder-core p95 delta `0.009102701171874283 ms` (`0.054616207031245693%` of frame budget), CI95 `[0.00894860937499975, 0.014077676757812796] ms`, 262,144 admissions, 0 drops, and 8,182,158 bytes headroom.

### Cached diff audit

- `git diff --cached --name-status` listed exactly the append-only tracked report plus the two authorized InteractionLayer production/test files.
- `git diff --cached --stat`: 3 files, 159 insertions, 46 deletions.
- `git diff --cached --check`: clean.

### Concerns

- The shared worktree remains intentionally dirty outside the two authorized implementation/test paths and this report hunk. No protected engine/product geometry or host-contract path was touched.
- The cold native architecture timeout repeated under uncached aggregate load, but both the immediate foundation rerun and the independent integrity run passed it well below the timeout.
