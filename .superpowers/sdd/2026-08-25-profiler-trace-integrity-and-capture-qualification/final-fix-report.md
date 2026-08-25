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
