/**
 * Format a number for an SVG attribute: rounded to `precision` decimals with
 * trailing zeros stripped, `-0` normalized to `0`, and non-finite values
 * collapsed to `0` (an SVG attribute must never carry `NaN`/`Infinity`).
 *
 * Shared by every emit module so coordinate output stays consistent — the ONE
 * place that decides how the serializer renders a scalar.
 */
export function fmt(n: number, precision = 3): string {
  if (!Number.isFinite(n)) return '0';
  const factor = 10 ** precision;
  const rounded = Math.round(n * factor) / factor;
  return String(rounded === 0 ? 0 : rounded);
}
