import {
  hexToRgba,
  type CssDiagnostic,
  type CssNote,
  type CssParseResult,
} from '@repo/paint';
import { sameCanonical } from '../../../model/canonical';
import { exactHex } from '../../../model/attrs';
import { canonicalizeValue } from '../../../model/numbers';
import type { CrystalAttrValue } from '../../../model/types';

/**
 * The `@repo/paint` CSS codecs read and print at full precision; the `.crystal` model holds
 * canonical numbers (4 decimals). This call site is where the two meet: a value read from CSS
 * is canonicalised before it is stored, and a stored value prints as CSS only when reading
 * that CSS back and canonicalising gives the very same value.
 */

/** `value` with every number at the format's precision, as the model stores it. */
export function canonicalModel<T>(value: T): T {
  return canonicalizeValue(value as CrystalAttrValue) as T;
}

function isColor(
  value: object,
): value is { r: number; g: number; b: number; a: number } {
  const keys = Object.keys(value);
  return (
    keys.length === 4 &&
    ['r', 'g', 'b', 'a'].every(
      (key) => typeof (value as Record<string, unknown>)[key] === 'number',
    )
  );
}

/**
 * `value` with every colour that v1 prints as hex replaced by the colour that hex reads as.
 * A canonical colour (`0.0706`) is not the 8-bit value its hex names (`18/255`), so a codec
 * comparing at full precision would refuse the hex; handing it the hex's own value lets it
 * print hex exactly where v1 would, and the canonical comparison after reading keeps it exact.
 */
export function hexSnapped<T>(value: T): T {
  if (Array.isArray(value)) return value.map(hexSnapped) as T;
  if (value === null || typeof value !== 'object') return value;
  if (isColor(value)) {
    const hex = exactHex(value);
    return (hex === null ? value : hexToRgba(hex)) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[key] = hexSnapped(item);
  return out as T;
}

/**
 * The CSS for a canonical model `value`, or `null` when there is no exact one: `print` runs
 * on the hex-snapped value, and the text is kept only when `read` gives back, canonicalised,
 * exactly `value`.
 */
export function printCanonical<T>(
  value: T,
  print: (value: T) => string | null,
  read: (text: string) => CssParseResult<T>,
): string | null {
  const text = print(hexSnapped(value));
  if (text === null) return null;
  const back = read(text);
  if (!back.ok || back.notes.length > 0) return null;
  return sameCanonical(
    withoutIdentity(canonicalModel(back.value)),
    withoutIdentity(value),
  )
    ? text
    : null;
}

/**
 * Keys that identify an item rather than describe it: a gradient stop's `id` and an item's
 * `referenceId`. CSS never spells them; reading takes them from the source node.
 */
const IDENTITY_KEYS: ReadonlySet<string> = new Set(['id', 'referenceId']);

/** `value` without its identity keys, at any depth. */
export function withoutIdentity<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutIdentity) as T;
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value))
    if (!IDENTITY_KEYS.has(key)) out[key] = withoutIdentity(item);
  return out as T;
}

/** One refused CSS value, said the way a parse diagnostic says it. */
export interface PaintDiagnostic {
  readonly attr: string;
  readonly message: string;
  readonly expected: string;
  readonly got: string;
  readonly detail?: string;
}

export function paintDiagnostic(
  attr: string,
  error: CssDiagnostic,
): PaintDiagnostic {
  const at = error.at ? ` (${error.at})` : '';
  const hint = error.hint ? `: ${error.hint}` : '';
  return {
    attr,
    message: `${attr}${at}: expected ${error.expected}; got "${error.got}"${hint}`,
    expected: error.expected,
    got: error.got,
    ...(error.at ? { detail: error.at } : {}),
  };
}

/** A CSS value read, but not exactly as written (a colour clipped into sRGB). */
export interface PaintNote {
  readonly attr: string;
  readonly message: string;
  readonly detail?: string;
}

export function paintNote(attr: string, note: CssNote): PaintNote {
  const at = note.at ? ` (${note.at})` : '';
  return {
    attr,
    message: `${attr}${at}: ${note.message}`,
    ...(note.at ? { detail: note.at } : {}),
  };
}
