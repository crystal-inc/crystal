export type Unit = 'px' | 'rem' | 'em' | '%' | null;

export interface UnitValue {
  value: number;
  unit: Unit;
}

const UNIT_REGEX = /^(-?\d+(?:\.\d+)?)(px|rem|em|%)?$/;

/**
 * Parse a string or number into a UnitValue.
 * Returns undefined when input does not match the expected shape.
 */
export function parseUnitValue(input: string | number): UnitValue | undefined {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return undefined;
    return { value: input, unit: null };
  }
  const trimmed = input.trim();
  if (trimmed.length === 0) return undefined;
  const match = trimmed.match(UNIT_REGEX);
  if (!match) return undefined;
  const value = parseFloat(match[1]!);
  if (!Number.isFinite(value)) return undefined;
  const unit = (match[2] ?? null) as Unit;
  return { value, unit };
}

/** Canonical string representation. Unitless -> bare number string; otherwise `${value}${unit}`. */
export function serializeUnitValue(u: UnitValue): string {
  return u.unit === null ? String(u.value) : `${u.value}${u.unit}`;
}

export type UnitMathResult =
  | { ok: true; result: UnitValue }
  | { ok: false; reason: string };

/**
 * Unit-aware addition. Compatible units (same unit, or one unitless)
 * produce a result in the non-null unit. Incompatible units return an error.
 */
export function addUnits(a: UnitValue, b: UnitValue): UnitMathResult {
  return combine(a, b, (x, y) => x + y, '+');
}

export function subUnits(a: UnitValue, b: UnitValue): UnitMathResult {
  return combine(a, b, (x, y) => x - y, '-');
}

export function mulUnits(a: UnitValue, b: UnitValue): UnitMathResult {
  if (a.unit !== null && b.unit !== null && a.unit !== b.unit) {
    return { ok: false, reason: `Cannot multiply ${a.unit} by ${b.unit}` };
  }
  const unit = a.unit ?? b.unit;
  return { ok: true, result: { value: a.value * b.value, unit } };
}

export function divUnits(a: UnitValue, b: UnitValue): UnitMathResult {
  if (b.value === 0) return { ok: false, reason: 'Division by zero' };
  if (a.unit !== null && b.unit !== null && a.unit !== b.unit) {
    return { ok: false, reason: `Cannot divide ${a.unit} by ${b.unit}` };
  }
  const unit = a.unit !== null && b.unit === null ? a.unit : null;
  return { ok: true, result: { value: a.value / b.value, unit } };
}

function combine(
  a: UnitValue,
  b: UnitValue,
  op: (x: number, y: number) => number,
  sym: string,
): UnitMathResult {
  if (a.unit === null) return { ok: true, result: { value: op(a.value, b.value), unit: b.unit } };
  if (b.unit === null) return { ok: true, result: { value: op(a.value, b.value), unit: a.unit } };
  if (a.unit !== b.unit) return { ok: false, reason: `Cannot ${sym} ${a.unit} and ${b.unit}` };
  return { ok: true, result: { value: op(a.value, b.value), unit: a.unit } };
}
