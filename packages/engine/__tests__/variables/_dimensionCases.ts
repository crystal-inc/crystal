/**
 * Single source of truth for dimension-resolution test cases.
 *
 * Every dimension-family variable type ("sizing", "spacing", "fontSize",
 * "borderRadius", "borderWidth", "lineHeight", "letterSpacing",
 * "paragraphSpacing", "paragraphIndent", "dimension") parses the same
 * unit grammar and resolves to a px number with the same rules:
 *
 *   "10"     → 10   (unitless: keep)
 *   "10px"   → 10   (already px)
 *   "1rem"   → 16   (× baseFontSize, default 16)
 *   "1em"    → 16   (treated identically to rem — matches Tokens Studio)
 *   "1.5rem" → 24
 *   "50%"    → 0.5  (÷ 100)
 *   "-5px"   → -5
 *   "0"      → 0
 *
 * Every layer that touches a dimension source string — primitive resolve,
 * composite-part resolve, write-back into a node, modal-driven binding —
 * must agree with this table. Tests import `DIMENSION_CASES` and iterate
 * once instead of repeating the matrix.
 *
 * Underscore-prefixed (`_dimensionCases.ts`) so vitest test discovery
 * skips the file. See `.oneagent/rules/testing-conventions.md`.
 */
import type { VariableType } from '../../src/variables/types';

export interface DimensionCase {
  /** Source string the user types (or that lives in storage). */
  source: string;
  /** Resolved value in px after unit conversion at default baseFontSize=16. */
  expectedPx: number;
}

/** Every shape of a valid dimension source. */
export const DIMENSION_CASES: readonly DimensionCase[] = [
  { source: '10',     expectedPx: 10 },
  { source: '10px',   expectedPx: 10 },
  { source: '1rem',   expectedPx: 16 },
  { source: '1em',    expectedPx: 16 },
  { source: '1.5rem', expectedPx: 24 },
  { source: '50%',    expectedPx: 0.5 },
  { source: '-5px',   expectedPx: -5 },
  { source: '0',      expectedPx: 0 },
];

/** Every variable type that resolves through the dimension pipeline. */
export const DIMENSION_FAMILY: readonly VariableType[] = [
  'dimension', 'sizing', 'spacing',
  'borderRadius', 'borderWidth',
  'fontSize', 'lineHeight', 'letterSpacing',
  'paragraphSpacing', 'paragraphIndent',
];
