export type Unit = 'px' | 'rem' | 'em' | '%' | null;

export interface UnitValue {
  value: number;
  unit: Unit;
}

// Accept leading-dot decimals (`.5`, `-.25rem`) alongside the usual `5` / `5.5`.
const UNIT_REGEX = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|rem|em|%)?$/;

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
