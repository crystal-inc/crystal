import type { AtomicTokenType } from '@repo/engine/tokens';
import { cssToRgba } from '@repo/paint';
import type { HtmlDesignToken } from '../core/htmlDesignFormat';

const TYPES: Readonly<Record<string, AtomicTokenType>> = {
  color: 'color',
  fontFamily: 'fontFamily',
  fontSize: 'fontSize',
  fontWeight: 'fontWeight',
  letterSpacing: 'letterSpacing',
  lineHeight: 'lineHeight',
  opacity: 'opacity',
  radius: 'borderRadius',
  spacing: 'spacing',
  container: 'sizing',
};

/**
 * One of Paper's tokens, from its CSS value, as Crystal's; null for a kind or a value Crystal's
 * tokens do not have. `paths` holds the names already given.
 */
export function paperToken(
  name: string,
  paperType: string,
  css: string,
  paths: Set<string>,
): HtmlDesignToken | null {
  const type = Object.hasOwn(TYPES, paperType) ? TYPES[paperType] : undefined;
  const source = type && tokenSource(type, css);
  if (!type || !source) return null;
  // A dot would make a group of what is before it.
  const base = name.replace(/[^\p{L}\p{N}_-]+/gu, '-') || paperType;
  let path = base;
  for (let copy = 2; paths.has(path); copy += 1) path = `${base}-${copy}`;
  paths.add(path);
  return { path, type, source };
}

function tokenSource(type: AtomicTokenType, css: string): string | null {
  if (type === 'color') return cssToRgba(css) ? css : null;
  if (type === 'fontFamily')
    return (
      css
        .split(',')[0]!
        .trim()
        .replace(/^["']|["']$/g, '') || null
    );
  const [, amount, unit = ''] =
    /^(-?(?:\d+\.?\d*|\.\d+))(px|rem|em|%)?$/.exec(css.trim()) ?? [];
  if (amount === undefined) return null;
  // Of the font's size, as Crystal's percentages of it are.
  const ofFont =
    unit === 'em' || (unit === '' && type === 'lineHeight' && Number(amount));
  if (ofFont && (type === 'lineHeight' || type === 'letterSpacing'))
    return `${Number((Number(amount) * 100).toFixed(4))}%`;
  return unit === 'em' ? null : `${Number(amount)}${unit}`;
}
