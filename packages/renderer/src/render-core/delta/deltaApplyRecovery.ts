// packages/renderer/src/render-core/delta/deltaApplyRecovery.ts
//
// The `apply_deltas` STATUS-CODE RECOVERY LADDER (render-core-audit P0 #19) +
// its async-tolerance seam (Task F2-2), extracted from `RenderCoreCanvasEngine`
// as pure decision helpers the shell calls. The shell keeps WHERE these run in
// the frame loop and owns the sticky reload-required flag; this module owns the
// LOGIC: log + report a rejection, attempt exactly ONE re-BULK, and treat a
// pending / rejected async `applyDeltas` as optimistic success this frame while
// routing a LATE negative code into the SAME ladder on the next frame.
import { isBulkSceneDelta, type DeltaSerializerV2 } from './DeltaSerializerV2';
import type { RenderCoreHost } from '../RenderCoreHost';
import { HEADER_OFFSETS } from '../generated/deltaLayoutV2';
import {
  DELTA_APPLY_OK,
  deltaApplyStatusName,
  isDeploymentSkewStatus,
} from './deltaApplyStatus';
import { reportDeltaApplyError } from '../instrumentation/renderInstrumentation';

/**
 * Synthetic status code for an IPC transport failure — a `Promise`-returning
 * `applyDeltas` that REJECTED (the round-trip errored, e.g. the native host died
 * mid-call) rather than resolving to a `DeltaError`. Out of the Rust
 * `DeltaError` codes (-1..-8, -10 and -11; -9 is the uninitialized-core sentinel)
 * on purpose. Recovered exactly like a decode error:
 * arm a full re-BULK resync on the next frame.
 */
export const DELTA_TRANSPORT_ERROR = -100;

/**
 * The engine state the recovery ladder reaches back into. The shell owns the
 * sticky reload-required flag + sink (`signalReloadRequired`) and the `needsBulk`
 * / wake bookkeeping; the ladder here only decides WHEN to fire each.
 */
export interface DeltaRecoveryHost {
  /** Capture receipt ownership at actual dispatch, after any bulk reset. */
  captureApplyResult?(
    isBulk: boolean,
    wireVersion: number,
  ): (status: number) => void;
  /** True once the engine is torn down — a late recovery must be an inert no-op. */
  isDestroyed(): boolean;
  /** The sticky deployment-skew hard stop (a late recovery skips once it's set). */
  isReloadRequired(): boolean;
  /** Arm a full re-BULK resync on the next frame (`needsBulk = true`). */
  armBulk(): void;
  /** A bulk replaces host state and numeric ids, including in-frame recovery. */
  beforeBulkApply(): void;
  /** Wake the render-on-demand loop so the recovery frame runs (`markDirty`). */
  wake(): void;
  /** Register an async host acknowledgement so explicit settles can await it. */
  trackPending(promise: Promise<void>): void;
  /** Fire the sticky reload-required signal (shell owns the flag + the sink). */
  signalReloadRequired(code: number, reason: string): void;
}

/**
 * Push one delta buffer to render-core and react to a rejection per the
 * render-core-audit P0 #19 status-code contract. `0` (success) returns
 * immediately. On a negative status:
 *
 * 1. Log a `console.error` with full context (code, variant name, buffer
 *    length, whether this push was BULK) and report it to
 *    {@link reportDeltaApplyError} for the dev-tools profiler.
 * 2. If the REJECTED push was incremental, attempt EXACTLY ONE recovery: a
 *    full resync (`serializer.serializeBulk()` — the same buffer a page
 *    switch sends). It unconditionally rebuilds both the Rust scene pool
 *    and the tile grid, so the partial-apply state a body-level failure can
 *    leave behind (see `RenderState::apply_deltas`'s Rust-side doc comment)
 *    is never something this layer has to reconcile field-by-field.
 * 3. If the REJECTED push was already a BULK (either the top-level call or
 *    step 2's recovery attempt), there is no further retry within this
 *    call — recursion stops here (the guard against an unbounded loop). A
 *    `Magic`/`Version` code (a deployment skew — the wasm binary and the JS
 *    bundle disagree on the wire format) can never be fixed by resyncing,
 *    so it fires {@link DeltaRecoveryHost.signalReloadRequired} instead.
 *
 * An IPC host may answer with a Promise (the status arrives after the
 * round-trip). Treat it as optimistic success for THIS frame — the frame
 * proceeds without blocking — and route a LATE negative code (or a rejected
 * round-trip) into the SAME recovery ladder the sync path uses, on the NEXT
 * frame ({@link recoverFromLateDeltaError}). The WASM host always returns a
 * number, so that branch is inert on web.
 *
 * Returns the FINAL status: the recovery bulk's status when one ran, else
 * the original call's (`DELTA_APPLY_OK` for the optimistic async path).
 */
export function applyDeltaWithRecovery(
  host: DeltaRecoveryHost,
  core: RenderCoreHost,
  serializer: DeltaSerializerV2,
  buf: ArrayBuffer,
): number {
  // Incremental serialization can itself require a full reseed. The wire is
  // authoritative for baseline reset, late error attribution and retry bounds.
  const isBulk = isBulkSceneDelta(buf);
  if (isBulk) host.beforeBulkApply();
  const wireVersion =
    buf.byteLength >= HEADER_OFFSETS.version + Uint16Array.BYTES_PER_ELEMENT
      ? new DataView(buf).getUint16(HEADER_OFFSETS.version, true)
      : -1;
  const receipt = host.captureApplyResult?.(isBulk, wireVersion);
  let result: ReturnType<RenderCoreHost['applyDeltas']>;
  try {
    result = core.applyDeltas(buf);
  } catch (error) {
    receipt?.(DELTA_TRANSPORT_ERROR);
    throw error;
  }
  // An IPC host may answer with a Promise (the status arrives after the
  // round-trip). Treat it as optimistic success for THIS frame — the frame
  // proceeds without blocking — and route a LATE negative code (or a rejected
  // round-trip) into the SAME recovery ladder the sync path uses, on the NEXT
  // frame (`recoverFromLateDeltaError`). The WASM host always returns a number,
  // so this branch is inert on web.
  if (typeof result !== 'number') {
    const pending = result
      .then((code) => {
        receipt?.(code);
        if (code < DELTA_APPLY_OK)
          recoverFromLateDeltaError(host, code, isBulk);
      })
      .catch(() => {
        receipt?.(DELTA_TRANSPORT_ERROR);
        recoverFromLateDeltaError(host, DELTA_TRANSPORT_ERROR, isBulk);
      });
    host.trackPending(pending);
    return DELTA_APPLY_OK;
  }
  const status = result;
  receipt?.(status);
  if (status === DELTA_APPLY_OK) return status;

  const reason = deltaApplyStatusName(status);
  console.error(
    `render-core: apply_deltas rejected a ${isBulk ? 'BULK' : 'incremental'} delta ` +
      `(code=${status}, variant=${reason}, bufLen=${buf.byteLength}, wasBulk=${isBulk}). ` +
      (isBulk
        ? 'This was already the recovery attempt — no further retry this call.'
        : 'Attempting one full re-BULK resync.'),
  );
  reportDeltaApplyError(status, reason, isBulk);

  if (isBulk) {
    if (isDeploymentSkewStatus(status)) {
      host.signalReloadRequired(status, reason);
    }
    return status;
  }

  return applyDeltaWithRecovery(
    host,
    core,
    serializer,
    serializer.serializeBulk(),
  );
}

/**
 * Recover from a LATE async `applyDeltas` failure (Task F2-2) — a
 * `Promise`-returning host whose status arrived after the frame committed, or a
 * rejected round-trip ({@link DELTA_TRANSPORT_ERROR}). The sync path re-BULKs
 * IN-FRAME; a late error can't, so this arms the SAME ladder for the NEXT
 * frame: log + report, then either fire the sticky reload signal on a
 * deployment-skew code (a re-BULK can never fix it) or arm `needsBulk` so the
 * next push sends a full resync. `wake` (markDirty) wakes the loop so the
 * recovery frame runs even when no user action follows the error. Skipped once
 * the sticky reload-required hard stop has fired.
 *
 * A late resolution can land AFTER teardown: a live `applyDeltas` rejection
 * that drove `onHostDead` → backend fallback → `engine.destroy()` chains its
 * `-100` here one microtask later. On a destroyed engine there's nothing to
 * recover — arming a BULK / waking the loop would touch a disposed serializer
 * and scheduler — so the guard makes it an inert no-op.
 */
export function recoverFromLateDeltaError(
  host: DeltaRecoveryHost,
  status: number,
  wasBulk: boolean,
): void {
  if (host.isDestroyed() || host.isReloadRequired()) return;

  const reason = deltaApplyStatusName(status);
  console.error(
    `render-core: async apply_deltas rejected a ${wasBulk ? 'BULK' : 'incremental'} delta ` +
      `(code=${status}, variant=${reason}, wasBulk=${wasBulk}). ` +
      'Arming a full re-BULK resync on the next frame.',
  );
  reportDeltaApplyError(status, reason, wasBulk);

  if (isDeploymentSkewStatus(status)) {
    host.signalReloadRequired(status, reason);
    return;
  }

  host.armBulk();
  host.wake();
}
