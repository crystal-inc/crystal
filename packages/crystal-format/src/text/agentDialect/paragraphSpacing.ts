import { asPureReference } from '@repo/engine/tokens';
import { canonicalNumber } from '../../model/numbers';
import type {
  CrystalAttrValue,
  CrystalAttrs,
  CrystalTextDoc,
} from '../../model/types';

/**
 * Paragraph spacing as one value for the whole Text, the gap between its paragraphs.
 *
 * The model stores spacing per paragraph, and a paragraph's value is the gap ABOVE it
 * (between it and the paragraph before it), so the first paragraph's value is never
 * painted (`@repo/engine`'s `paragraphSpacing.ts`). The agent dialect states it once, as
 * `paragraphSpacing` on the `<Text>`:
 *
 * - Reading, a paragraph that states no `spacing` of its own takes the Text's value, so
 *   every paragraph carries it, including one a later edit adds or puts first.
 * - Printing, the Text states the value its paintable paragraphs (the second onward, or
 *   the only one) share, and a paragraph states `spacing` only where its own value
 *   differs (the first paragraph's unpainted one included), so the print reads back to
 *   exactly the stored values. Paragraphs that do not share one value print as v1 does.
 *
 * A Text whose typography is a Token (`typography`) or whose paragraph spacing is bound
 * (`text:paragraphSpacing`) keeps the stored values as they are: whether a plain value may
 * stand beside the binding is not decided here.
 */
export const TEXT_PARAGRAPH_SPACING_ATTR = 'paragraphSpacing';

export const PARAGRAPH_SPACING_EXPECTED = '{<n>} or "<n>px", at least 0';

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

type Block = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Block[];
};

/** Every paragraph of `doc` in document order, descending into lists, as the painters count. */
function paragraphs(doc: CrystalTextDoc): Block[] {
  const out: Block[] = [];
  const visit = (block: Block): void => {
    if (block.type === 'paragraph') out.push(block);
    else for (const child of block.content ?? []) visit(child);
  };
  for (const block of (doc as unknown as Block).content ?? []) visit(block);
  return out;
}

/** Whether `attrs` give the Text's paragraph spacing to a Token, where the dialect leaves it. */
export function paragraphSpacingBound(attrs: CrystalAttrs): boolean {
  const bind = attrs.bind;
  return (
    attrs.typography !== undefined ||
    (bind !== null &&
      typeof bind === 'object' &&
      !Array.isArray(bind) &&
      Object.hasOwn(bind, 'text:paragraphSpacing'))
  );
}

/**
 * The value a Text states for its paragraphs in the agent syntax: the one its paintable
 * paragraphs share (the second onward, or the only one), when it is not 0. `null` when
 * they differ, are all 0 or there is none.
 */
export function textParagraphSpacing(doc: CrystalTextDoc): number | null {
  const all = paragraphs(doc);
  const painted = all.length === 1 ? all : all.slice(1);
  if (painted.length === 0) return null;
  const value = painted[0]!.attrs?.paragraphSpacing;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    return null;
  return painted.every((p) => p.attrs?.paragraphSpacing === value)
    ? value
    : null;
}

/** `paragraphSpacing` on a Text as the number it stores, or why it cannot be read. */
export function readTextParagraphSpacing(
  value: CrystalAttrValue,
):
  | { readonly value: number }
  | {
      readonly error: string;
      readonly expected: string;
      readonly got: string;
    } {
  const got = typeof value === 'string' ? value : JSON.stringify(value);
  const refuse = (why: string) => ({
    error: `${TEXT_PARAGRAPH_SPACING_ATTR}: ${why}`,
    expected: PARAGRAPH_SPACING_EXPECTED,
    got,
  });
  let n: number | null = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string') {
    const text = value.trim();
    if (text.startsWith('{') && asPureReference(text) !== null)
      return refuse(
        'a Token reference is not supported here; bind paragraph spacing through a typography Token (`typography`)',
      );
    const match = /^(.*?)(px)?$/i.exec(text);
    if (match && NUMBER.test(match[1]!)) n = Number(match[1]);
  }
  if (n === null || !Number.isFinite(n))
    return refuse(`expected ${PARAGRAPH_SPACING_EXPECTED}; got "${got}"`);
  const stored = canonicalNumber(n);
  if (stored < 0)
    return refuse(`expected ${PARAGRAPH_SPACING_EXPECTED}; got "${got}"`);
  return { value: stored };
}

/**
 * A Text tag's attributes in the agent dialect with `paragraphSpacing` taken out for its
 * paragraphs. A bound Text (`paragraphSpacingBound`) keeps it among `attrs`, where v1
 * refuses it as an unknown attribute.
 */
export function splitTextParagraphSpacing(attrs: CrystalAttrs): {
  attrs: CrystalAttrs;
  value?: number;
  error?: { error: string; expected: string; got: string };
} {
  const written = attrs[TEXT_PARAGRAPH_SPACING_ATTR];
  if (written === undefined || paragraphSpacingBound(attrs)) return { attrs };
  const rest: Record<string, CrystalAttrValue> = { ...attrs };
  delete rest[TEXT_PARAGRAPH_SPACING_ATTR];
  const read = readTextParagraphSpacing(written);
  return 'value' in read
    ? { attrs: rest, value: read.value }
    : { attrs: rest, error: read };
}
