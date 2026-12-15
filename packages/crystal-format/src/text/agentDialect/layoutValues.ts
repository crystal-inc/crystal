import { canonicalNumber } from '../../model/numbers';
import type { CrystalAttrValue, CrystalAttrs } from '../../model/types';
import { inlineReference } from '../inlineReferences';
import { refused, type AgentAttrError } from './diagnostics';

/**
 * Auto-layout values in CSS spelling: `padding="8 16"` (1–4 lengths, CSS order),
 * `gap="24 16"` (`row-gap column-gap`), the `justify-content` words on `justify` and the
 * `flex-start` / `flex-end` aliases on `align`. Every v1 value still means what it meant;
 * the printer spells a value in CSS only where the CSS form reads back to the same model.
 * `gap` and `padding` print on every layout frame, as in v1: their default, 10, is a value
 * the reader must see.
 */

const LENGTH = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(?:px)?$/;
const PADDING_EXPECTED = '1 to 4 lengths in px, as in CSS, e.g. "8 16"';
const GAP_EXPECTED = '1 or 2 lengths in px, as in CSS ("row-gap column-gap")';

/** `"8 16px"` as numbers, or `undefined` when a part is not a px length. */
function lengths(value: string): number[] | undefined {
  const parts = value.trim().split(/\s+/);
  const out: number[] = [];
  for (const part of parts) {
    const match = LENGTH.exec(part);
    if (!match) return undefined;
    const number = Number(match[1]);
    if (!Number.isFinite(number)) return undefined;
    out.push(canonicalNumber(number));
  }
  return out;
}

/** `justify-content` words the engine spells as a distribution with start alignment. */
const SPACE_DISTRIBUTIONS: Readonly<Record<string, string>> = {
  'space-between': 'between',
  'space-around': 'around',
  'space-evenly': 'evenly',
};
const DISTRIBUTION_WORDS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SPACE_DISTRIBUTIONS).map(([word, mode]) => [mode, word]),
);
const FLEX_ALIASES: Readonly<Record<string, string>> = {
  'flex-start': 'start',
  'flex-end': 'end',
};

/** The model's `padding`: one number when every side is equal, else `[top, right, bottom, left]`. */
function paddingFromCss(sides: readonly number[]): CrystalAttrValue {
  const [top, right = top, bottom = top, left = right] = sides as [
    number,
    number?,
    number?,
    number?,
  ];
  return top === right && right === bottom && bottom === left
    ? top
    : [top, right, bottom, left];
}

/** The shortest CSS `padding` for four sides that are not all equal. */
function cssPadding(sides: readonly number[]): string {
  const [top, right, bottom, left] = sides as [number, number, number, number];
  if (right !== left) return `${top} ${right} ${bottom} ${left}`;
  if (top !== bottom) return `${top} ${right} ${bottom}`;
  return `${top} ${right}`;
}

/**
 * Parse side: `attrs` with the CSS spellings of `padding`, `gap`, `justify` and `align`
 * lowered to v1 values. A value v1 already reads is left to v1's own validation.
 */
export function lowerLayoutValues(attrs: CrystalAttrs): {
  readonly attrs: CrystalAttrs;
  readonly errors: readonly AgentAttrError[];
} {
  const out: Record<string, CrystalAttrValue> = { ...attrs };
  const errors: AgentAttrError[] = [];

  // A Token reference (`gap="{space.md}"`) is v1's, lowered with the other references.
  const padding = attrs.padding;
  if (typeof padding === 'string' && inlineReference(padding) === null) {
    const sides = lengths(padding);
    if (!sides || sides.length > 4) {
      errors.push(refused('padding', PADDING_EXPECTED, padding));
      delete out.padding;
    } else out.padding = paddingFromCss(sides);
  }

  const gap = attrs.gap;
  if (typeof gap === 'string' && inlineReference(gap) === null) {
    const parts = lengths(gap);
    if (!parts || parts.length > 2) {
      errors.push(refused('gap', GAP_EXPECTED, gap));
      delete out.gap;
    } else if (parts.length === 1) out.gap = parts[0]!;
    else if (attrs.layout !== 'row' && attrs.layout !== 'column') {
      errors.push(
        refused(
          'gap',
          'one length',
          gap,
          'two gaps need layout="row" or "column"',
        ),
      );
      delete out.gap;
    } else if (attrs.wrapGap !== undefined) {
      errors.push(
        refused(
          'gap',
          'one length',
          gap,
          'wrapGap is also set: write one of them',
        ),
      );
      delete out.gap;
    } else {
      // CSS order is row-gap then column-gap: in a row the gap between lines comes first,
      // in a column the gap between items does.
      const [rowGap, columnGap] = parts as [number, number];
      out.gap = attrs.layout === 'row' ? columnGap : rowGap;
      out.wrapGap = attrs.layout === 'row' ? rowGap : columnGap;
    }
  }

  const justify = attrs.justify;
  if (typeof justify === 'string') {
    const mode = SPACE_DISTRIBUTIONS[justify];
    if (mode !== undefined) {
      if (attrs.distribute !== undefined && attrs.distribute !== mode) {
        errors.push(
          refused(
            'justify',
            'one of justify="space-…" or distribute',
            justify,
            `distribute="${String(attrs.distribute)}" says otherwise`,
          ),
        );
        delete out.justify;
      } else {
        // The engine distributes from the start: `start` is the main-axis default.
        delete out.justify;
        out.distribute = mode;
      }
    } else if (FLEX_ALIASES[justify] !== undefined)
      out.justify = FLEX_ALIASES[justify];
  }

  const align = attrs.align;
  if (align === 'stretch') {
    errors.push(
      refused(
        'align',
        'start | center | end | baseline',
        align,
        'set w="fill" or h="fill" on the children instead',
      ),
    );
    delete out.align;
  } else if (typeof align === 'string' && FLEX_ALIASES[align] !== undefined)
    out.align = FLEX_ALIASES[align];

  return { attrs: out, errors };
}

/**
 * Print side, read back exactly by `lowerLayoutValues`: an unequal padding as its shortest
 * CSS form, a `wrapGap` folded into a two-value `gap`, and an even distribution from the
 * start as its `justify-content` word. Everything else prints as v1.
 */
export function printLayoutValues(attrs: CrystalAttrs): CrystalAttrs {
  if (attrs.layout !== 'row' && attrs.layout !== 'column') return attrs;
  const out: Record<string, CrystalAttrValue> = { ...attrs };
  const padding = attrs.padding;
  if (
    Array.isArray(padding) &&
    padding.length === 4 &&
    padding.every((side) => typeof side === 'number') &&
    // CSS reads four equal sides as one number, which is how the model holds them.
    padding.some((side) => side !== padding[0])
  )
    out.padding = cssPadding(padding as number[]);
  if (typeof attrs.gap === 'number' && typeof attrs.wrapGap === 'number') {
    out.gap =
      attrs.layout === 'row'
        ? `${attrs.wrapGap} ${attrs.gap}`
        : `${attrs.gap} ${attrs.wrapGap}`;
    delete out.wrapGap;
  }
  const word =
    typeof attrs.distribute === 'string'
      ? DISTRIBUTION_WORDS[attrs.distribute]
      : undefined;
  if (word !== undefined && attrs.justify === undefined) {
    out.justify = word;
    delete out.distribute;
  }
  return out;
}
