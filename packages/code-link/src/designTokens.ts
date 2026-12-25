// What the tokens of a design stand for, as a constant in code can hold it.

import type { CrystalDocument } from '@repo/crystal-format';
import { cssHex } from './color';
import { colorHex, type Literal } from './literals';

export interface TokenValue {
  type: string;
  /** a colour in canonical hex, a size in px, or the source as the design spells it */
  value: string;
  /** false: the value takes computing (an expression, a modifier, `rem`), so `value` is only for people */
  plain: boolean;
}

const ALIAS =
  /^\s*(?:\{([^{}]+)\}|\$([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*))\s*$/;
const PIXELS = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))(?:px)?\s*$/;
/** Token types whose value is a length: `14` and `14px` are the same size. */
const LENGTHS = new Set([
  'dimension',
  'sizing',
  'spacing',
  'borderRadius',
  'strokeWidth',
  'fontSize',
]);

/** Units a design's own pixel stands for; a number of a program has none. */
const PIXEL_UNITS = /^(?:px|f|dp|sp)?$/;

/** What a constant says as a token of a design. Only a size in pixels, or zero, is one in `px`. */
export function constantAsToken(l: Literal, type: string): string {
  if (l.kind === 'color') return colorHex(l);
  if (type !== 'dimension') return String(l.value);
  const plain = l.unit === '' && l.region === 'css' && l.value !== 0;
  return `${l.value}${PIXEL_UNITS.test(l.unit) && !plain ? 'px' : l.unit}`;
}

/** Every token of a design by path, references followed to the value they end at. */
export function tokenValues(
  doc: Pick<CrystalDocument, 'tokenSets'>,
): Map<string, TokenValue> {
  const sources = new Map<
    string,
    { type: string; source: string; modified: boolean }
  >();
  for (const set of doc.tokenSets)
    for (const t of set.tokens) {
      const v = t.value as { source?: unknown; modifier?: unknown };
      if (typeof v.source === 'string')
        sources.set(t.path, {
          type: t.type,
          source: v.source,
          modified: v.modifier !== undefined,
        });
    }
  const valueOf = (path: string, type: string): TokenValue | null => {
    const seen = new Set<string>();
    for (let at = path; ;) {
      const token = sources.get(at);
      if (!token || token.modified || seen.has(at)) return null;
      seen.add(at);
      const alias = ALIAS.exec(token.source);
      if (alias) {
        at = (alias[1] ?? alias[2])!.trim();
        continue;
      }
      if (type === 'color') {
        const value = cssHex(token.source);
        return value ? { type, value, plain: true } : null;
      }
      if (LENGTHS.has(type)) {
        const pixels = PIXELS.exec(token.source)?.[1];
        return pixels === undefined
          ? null
          : { type, value: `${Number(pixels)}px`, plain: true };
      }
      return /[{}$]/.test(token.source)
        ? null
        : { type, value: token.source, plain: true };
    }
  };
  return new Map(
    [...sources].map(([path, { type, source, modified }]) => [
      path,
      valueOf(path, type) ?? {
        type,
        value: modified ? `${source} (modified)` : source,
        plain: false,
      },
    ]),
  );
}
