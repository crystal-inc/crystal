/**
 * A native text-measurement core that never becomes ready.
 *
 * `createTauriRenderCoreHost` requires one because a native host that cannot
 * measure text cannot size a text node — but a test about frame batching or
 * causal tracing has no text in it, and instantiating an 11 MB wasm module per
 * host to say so would be pure cost. The real loader is injectable precisely so
 * this substitution costs one line.
 *
 * NEVER-RESOLVING rather than rejecting or resolving to a fake: a rejection
 * would have to be handled by tests that have no interest in it, and a fake
 * would quietly assert something about measurement in files that are not
 * testing measurement. Pending is the honest state — no measurement authority
 * arrived — and `textLayoutMetrics` correctly answers `null` throughout.
 */
import {
  createNativeTextMeasurementCore,
  type NativeTextMeasurementCore,
} from '../../src/host/render-core/textMeasurementCore';

export function inertTextMeasurement(): NativeTextMeasurementCore {
  // `0` opts out of the load timeout: "never ready" is the state under test.
  return createNativeTextMeasurementCore(() => new Promise<never>(() => {}), 0);
}
