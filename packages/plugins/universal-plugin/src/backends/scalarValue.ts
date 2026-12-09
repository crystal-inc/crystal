import type { HostId } from '../host';
import { assertNeutralBlendMode } from '../blendMode';

/**
 * Value-level pre-flight for a `set-scalar` op — the start of a scalar
 * VALUE-validation category, distinct from the prop-NAME allowlist each adapter's
 * `SCALAR_SETTERS` / `SCALAR_ROUTING` owns.
 *
 * Each adapter's `assertScalar(prop, value)` delegates here after resolving the
 * prop name, so the engine's atomic pre-flight rejects a constrained-domain scalar
 * carrying a bad VALUE (not just an unmapped prop name) BEFORE any node is written
 * — restoring atomic safety (no partial apply) identically on every host. Today
 * only `blendMode` has a constrained value domain (the neutral 16); a future
 * value-typed scalar (a font-weight enum, a text-case enum, …) adds ONE case here,
 * never a per-adapter special-case.
 */
export function assertScalarValue(
  host: HostId,
  prop: string,
  value: number | string | boolean,
): void {
  if (prop === 'blendMode') assertNeutralBlendMode(host, value);
}
