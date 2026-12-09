export type ParseShorthandResult = { values: number[] } | { error: string };

const UNSIGNED_UNIT_RE = /^(\d+\.?\d*|\.\d+)(px|rem)?$/;
const SIGNED_UNIT_RE = /^(-?(?:\d+\.?\d*|\.\d+))(px|rem)?$/;

export interface ParseCssShorthandOptions {
  /** Multiplier for `rem` suffix. Defaults to 16 (CSS standard). Pass the
   *  document's configured base font size when available. */
  baseFontSize?: number;
  /** Accept a leading minus so a field-specific policy can materialize it. */
  allowNegative?: boolean;
}

export function parseCssShorthand(
  input: string,
  { baseFontSize = 16, allowNegative = false }: ParseCssShorthandOptions = {},
): ParseShorthandResult {
  const trimmed = input.trim();
  if (!trimmed) return { error: 'Empty input' };

  const parts = trimmed.split(/\s+/);
  if (parts.length < 1 || parts.length > 4) {
    return { error: `Expected 1 to 4 values, got ${parts.length}` };
  }

  const values: number[] = [];
  for (const part of parts) {
    if (!allowNegative && part.startsWith('-')) {
      return { error: 'Values must be non-negative' };
    }
    const match = part.match(allowNegative ? SIGNED_UNIT_RE : UNSIGNED_UNIT_RE);
    if (!match) return { error: `Invalid number: ${part}` };
    const n = Number(match[1]);
    if (!Number.isFinite(n)) return { error: `Invalid number: ${part}` };
    values.push(match[2] === 'rem' ? n * baseFontSize : n);
  }
  return { values };
}

/** CSS shorthand → 4 sides (top/right/bottom/left). */
export function expandShorthandToSides(values: number[]): {
  top: number;
  right: number;
  bottom: number;
  left: number;
} {
  switch (values.length) {
    case 1:
      return {
        top: values[0]!,
        right: values[0]!,
        bottom: values[0]!,
        left: values[0]!,
      };
    case 2:
      return {
        top: values[0]!,
        right: values[1]!,
        bottom: values[0]!,
        left: values[1]!,
      };
    case 3:
      return {
        top: values[0]!,
        right: values[1]!,
        bottom: values[2]!,
        left: values[1]!,
      };
    case 4:
      return {
        top: values[0]!,
        right: values[1]!,
        bottom: values[2]!,
        left: values[3]!,
      };
    default:
      throw new Error(
        `expandShorthandToSides: unexpected length ${values.length}`,
      );
  }
}

/** CSS border-radius shorthand → 4 corners (clockwise from top-left). */
export function expandShorthandToCorners(values: number[]): {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
} {
  switch (values.length) {
    case 1:
      return {
        topLeft: values[0]!,
        topRight: values[0]!,
        bottomRight: values[0]!,
        bottomLeft: values[0]!,
      };
    case 2:
      return {
        topLeft: values[0]!,
        topRight: values[1]!,
        bottomRight: values[0]!,
        bottomLeft: values[1]!,
      };
    case 3:
      return {
        topLeft: values[0]!,
        topRight: values[1]!,
        bottomRight: values[2]!,
        bottomLeft: values[1]!,
      };
    case 4:
      return {
        topLeft: values[0]!,
        topRight: values[1]!,
        bottomRight: values[2]!,
        bottomLeft: values[3]!,
      };
    default:
      throw new Error(
        `expandShorthandToCorners: unexpected length ${values.length}`,
      );
  }
}
