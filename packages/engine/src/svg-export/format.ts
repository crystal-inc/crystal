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

/** Significant digits kept by {@link coef}. See its doc for why six. */
const COEFFICIENT_SIGNIFICANT_DIGITS = 6;

/**
 * Format a DIMENSIONLESS matrix coefficient — a basis cell of a `matrix()`, not
 * a coordinate.
 *
 * {@link fmt} rounds to a fixed number of DECIMAL places, which is right for a
 * length: three decimals is a thousandth of a document unit wherever the value
 * sits. It is wrong for a coefficient, because a coefficient's error is
 * MULTIPLIED by the box it acts on. A cell near 1 rounded to three decimals
 * carries up to 5e-4, which is half a pixel of corner displacement on a
 * 1000-unit box — visible, and worse the larger the artwork.
 *
 * Six significant digits bounds the relative error at 5e-7 instead, so the same
 * box is off by at most 5e-4 units. That is three orders of magnitude below the
 * decimal-place rounding, and still short enough that the attribute stays
 * readable.
 *
 * Trailing zeros are stripped and `-0` is normalized to `0`, as in `fmt`.
 * Non-finite values collapse to `0` for the same reason: an SVG or CSS attribute
 * must never carry `NaN`/`Infinity`.
 */
export function coef(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Number(n.toPrecision(COEFFICIENT_SIGNIFICANT_DIGITS));
  return String(rounded === 0 ? 0 : rounded);
}
