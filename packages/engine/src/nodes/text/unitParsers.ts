import type { LineHeightValue, LetterSpacingValue } from './schema';

/**
 * Parse user-typed line-height text into the tagged union the engine stores.
 *
 *   ""           → { unit: 'auto' }       (empty is auto)
 *   "auto"       → { unit: 'auto' }       (case-insensitive)
 *   "16"         → { unit: 'px',      value: 16 }
 *   "150%"       → { unit: 'percent', value: 150 }
 *
 * Negative line-height is clamped to invalid (returns `null`) — the UI
 * shouldn't reach negative values via this parser.
 */
export function parseLineHeight(input: string): LineHeightValue | null {
  const trimmed = input.trim().toLowerCase();
  if (trimmed === '' || trimmed === 'auto') return { unit: 'auto' };
  if (trimmed.endsWith('%')) {
    const body = trimmed.slice(0, -1).trim();
    if (body === '' || body.includes('%')) return null;
    const n = Number(body);
    return Number.isFinite(n) && n >= 0 ? { unit: 'percent', value: n } : null;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? { unit: 'px', value: n } : null;
}

/**
 * Render a stored `LineHeightValue` back to a user-facing string.
 *
 *   { unit: 'auto' }                 → "Auto"
 *   { unit: 'px',      value: 16 }   → "16"
 *   { unit: 'percent', value: 150 }  → "150%"
 */
export function formatLineHeight(v: LineHeightValue): string {
  if (v.unit === 'auto') return 'Auto';
  if (v.unit === 'percent') return `${v.value}%`;
  return String(v.value);
}

/**
 * Parse user-typed letter-spacing text into the tagged union the engine stores.
 *
 *   ""           → { unit: 'px',      value: 0 }   (empty = 0px)
 *   "12"         → { unit: 'px',      value: 12 }
 *   "-2"         → { unit: 'px',      value: -2 }  (negative is valid — chars overlap)
 *   "10%"        → { unit: 'percent', value: 10 }
 */
export function parseLetterSpacing(input: string): LetterSpacingValue | null {
  const trimmed = input.trim();
  if (trimmed === '') return { unit: 'px', value: 0 };
  if (trimmed.endsWith('%')) {
    const body = trimmed.slice(0, -1).trim();
    if (body === '' || body.includes('%')) return null;
    const n = Number(body);
    return Number.isFinite(n) ? { unit: 'percent', value: n } : null;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) ? { unit: 'px', value: n } : null;
}

/**
 * Render a stored `LetterSpacingValue` back to a user-facing string.
 *
 *   { unit: 'px',      value: 12 }   → "12"
 *   { unit: 'percent', value: 10 }   → "10%"
 */
export function formatLetterSpacing(v: LetterSpacingValue): string {
  if (v.unit === 'percent') return `${v.value}%`;
  return String(v.value);
}
