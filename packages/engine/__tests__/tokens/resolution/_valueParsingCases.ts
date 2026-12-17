/**
 * THE catalogue of what a user can type into a Token's value field, and what
 * that must resolve to.
 *
 * One table, one runner. A case is a sentence, "typing X as a `spacing`
 * gives 24", so the list reads as the product contract rather than as
 * exercised code paths, and a disagreement about behaviour is settled by
 * editing one row.
 *
 * Every case sees the same `LIBRARY`, so an alias is legal in any row rather
 * than living in a section of its own. That is deliberate: references are not
 * a feature of some values, they are available to all of them.
 *
 * The rules the table pins, all decided rather than inherited:
 *
 *  - EVERYTHING LANDS IN px. A resolved dimension is a bare number of pixels;
 *    `rem` and `em` multiply by the base font size, `%` divides by a hundred.
 *  - `em` IS `rem`. The model has no cascade to measure `em` against, and
 *    rejecting it would break every import that carries one. Tokens Studio
 *    made the same call.
 *  - THE BASE FONT SIZE IS THE DOCUMENT'S. A row states its own with
 *    `baseFontSize`; a row that does not is resolved with no document at all
 *    and gets `DEFAULT_BASE_FONT_SIZE`. Group H is where that is pinned.
 *  - A COLOUR HAS NO ALPHA. See TODO(token-color-opacity) below.
 *  - FAILURE IS LOUD. Nothing silently drops a unit, clamps an out-of-range
 *    amount, or substitutes a default. A value either resolves or comes back
 *    tagged, because a token that quietly resolves to the wrong thing is worse
 *    than one that visibly refuses.
 */
import type {
  TokenType,
  Token,
  ColorModifier,
} from '../../../src/tokens/types';

/**
 * What a `rem` is worth in a row that names no document.
 *
 * This is `DEFAULT_BASE_FONT_SIZE`, restated so the expected numbers in groups
 * A–G can be read without leaving the file. It is NOT "the base font size":
 * that is per-document, authored in Preferences, and a row says so with
 * `baseFontSize`. Group H exists because every row here once assumed the
 * constant, so 1153 passing tests never noticed that the read path ignored the
 * document's setting entirely while the write path honoured it.
 */
export const BASE_FONT_SIZE = 16;

export type FailureKind = 'Missing' | 'Conflict' | 'Cycle' | 'Invalid';

export type Expectation =
  { readonly is: unknown } | { readonly fails: FailureKind };

export interface ValueParsingCase {
  /**
   * What the user types into the value field. A composite authored part-by-part
   * uses `parts` instead, in which case this is the label the row is read by.
   */
  readonly input: string;
  /** The Token type the field is being authored at. */
  readonly type: TokenType;
  readonly expect: Expectation;
  /** Why, when the row is not self-evident. Shown in the test name. */
  readonly because?: string;
  /** A colour modifier layered on top of the resolved source. */
  readonly modifier?: ColorModifier;
  /** Composite parts, when the token is authored part-by-part. */
  readonly parts?: Record<string, string>;
  /**
   * The base font size of the document this row is authored in. Omitted, the
   * row is resolved against a bare token map, no document, which is worth
   * `BASE_FONT_SIZE`.
   */
  readonly baseFontSize?: number;
}

export interface CaseGroup {
  readonly group: string;
  readonly cases: readonly ValueParsingCase[];
}

const token = (name: string, type: TokenType, source: string): Token => ({
  name,
  type,
  value: { type, source } as Token['value'],
});

/**
 * The tokens every case can reference. Small on purpose: a reference either
 * works or it does not, and proving that does not need a realistic library.
 */
export const LIBRARY: ReadonlyMap<string, Token> = new Map<string, Token>([
  ['dim.base', token('base', 'dimension', '16')],
  ['dim.gap', token('gap', 'dimension', '8')],
  ['dim.rem', token('rem', 'dimension', '1rem')],
  ['dim.half', token('half', 'opacity', '50%')],
  ['dim.negative', token('negative', 'dimension', '-8')],
  ['dim.expr', token('expr', 'dimension', '{dim.base} * 2')],

  // A five-hop alias chain: chain5 → chain4 → … → dim.base.
  ['chain.1', token('chain1', 'dimension', '{dim.base}')],
  ['chain.2', token('chain2', 'dimension', '{chain.1}')],
  ['chain.3', token('chain3', 'dimension', '{chain.2}')],
  ['chain.4', token('chain4', 'dimension', '{chain.3}')],
  ['chain.5', token('chain5', 'dimension', '{chain.4}')],

  ['cycle.self', token('self', 'dimension', '{cycle.self}')],
  ['cycle.a', token('a', 'dimension', '{cycle.b}')],
  ['cycle.b', token('b', 'dimension', '{cycle.a}')],
  ['cycle.x', token('x', 'dimension', '{cycle.y}')],
  ['cycle.y', token('y', 'dimension', '{cycle.z}')],
  ['cycle.z', token('z', 'dimension', '{cycle.x}')],
  // A cycle that only closes THROUGH arithmetic. Both reference tools reach a
  // real stack overflow here; we must come back tagged.
  ['cycle.expr.a', token('ea', 'dimension', '{cycle.expr.b} * 2')],
  ['cycle.expr.b', token('eb', 'dimension', '{cycle.expr.a} + 1')],

  ['color.brand', token('brand', 'color', '#ff0000')],
  ['text.family', token('family', 'fontFamily', 'Inter')],
  ['weight.bold', token('bold', 'fontWeight', '700')],
]);

const RED = { r: 1, g: 0, b: 0, a: 1 };

export const CASE_GROUPS: readonly CaseGroup[] = [
  {
    group: 'A. bare numbers and units',
    cases: [
      { input: '16', type: 'spacing', expect: { is: 16 } },
      {
        input: '16px',
        type: 'spacing',
        expect: { is: 16 },
        because: 'px is the unit everything already lands in',
      },
      { input: '1rem', type: 'spacing', expect: { is: 16 } },
      { input: '0.5rem', type: 'spacing', expect: { is: 8 } },
      { input: '2rem', type: 'spacing', expect: { is: 32 } },
      {
        input: '1em',
        type: 'spacing',
        expect: { is: 16 },
        because: 'em is read as rem. There is no cascade to measure against',
      },
      { input: '.5rem', type: 'spacing', expect: { is: 8 } },
      { input: '-8', type: 'spacing', expect: { is: -8 } },
      { input: '-8px', type: 'spacing', expect: { is: -8 } },
      { input: '-.25rem', type: 'spacing', expect: { is: -4 } },
      { input: '0', type: 'spacing', expect: { is: 0 } },
      { input: '0px', type: 'spacing', expect: { is: 0 } },
      { input: '1.5px', type: 'spacing', expect: { is: 1.5 } },
      {
        input: '50%',
        type: 'opacity',
        expect: { is: 0.5 },
        because:
          'a percent is a ratio, which is what makes it multiply cleanly',
      },
      { input: '100%', type: 'opacity', expect: { is: 1 } },
      { input: '0.5', type: 'opacity', expect: { is: 0.5 } },
    ],
  },
  {
    group: 'A2. malformed numbers',
    cases: [
      { input: '', type: 'spacing', expect: { fails: 'Invalid' } },
      { input: '   ', type: 'spacing', expect: { fails: 'Invalid' } },
      { input: 'abc', type: 'spacing', expect: { fails: 'Invalid' } },
      {
        input: '16pt',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because: 'pt is outside the four units the grammar knows',
      },
      { input: '16pxx', type: 'spacing', expect: { fails: 'Invalid' } },
      { input: 'px', type: 'spacing', expect: { fails: 'Invalid' } },
      {
        input: '1,5',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because: 'a decimal comma is not a decimal point',
      },
      { input: 'Infinity', type: 'spacing', expect: { fails: 'Invalid' } },
      { input: 'NaN', type: 'spacing', expect: { fails: 'Invalid' } },
      {
        input: '1e3',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because: 'the dimension grammar has no exponent',
      },
      {
        input: '16 px',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because:
          "a unit is glued to its number, or it is not that number's unit",
      },
      {
        input: '16PX',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because: 'units are lowercase; accepting one casing invites the rest',
      },
    ],
  },
  {
    group: 'B. references',
    cases: [
      { input: '{dim.base}', type: 'spacing', expect: { is: 16 } },
      {
        input: '$dim.base',
        type: 'spacing',
        expect: { is: 16 },
        because: 'both reference spellings are accepted everywhere',
      },
      { input: '{ dim.base }', type: 'spacing', expect: { is: 16 } },
      {
        input: '{dim.rem}',
        type: 'spacing',
        expect: { is: 16 },
        because: 'the unit resolves on the way through the hop',
      },
      { input: '{dim.negative}', type: 'spacing', expect: { is: -8 } },
      { input: '{dim.expr}', type: 'spacing', expect: { is: 32 } },
      { input: '{chain.5}', type: 'spacing', expect: { is: 16 } },
      { input: '{dim.missing}', type: 'spacing', expect: { fails: 'Missing' } },
      { input: '{}', type: 'spacing', expect: { fails: 'Invalid' } },
      { input: '{dim.base', type: 'spacing', expect: { fails: 'Invalid' } },
      { input: '{cycle.self}', type: 'spacing', expect: { fails: 'Cycle' } },
      { input: '{cycle.a}', type: 'spacing', expect: { fails: 'Cycle' } },
      { input: '{cycle.x}', type: 'spacing', expect: { fails: 'Cycle' } },
      {
        input: '{cycle.expr.a}',
        type: 'spacing',
        expect: { fails: 'Cycle' },
        because: 'a cycle that closes through arithmetic is still a cycle',
      },
    ],
  },
  {
    group: 'C. expressions, spaced',
    cases: [
      { input: '2 * 8', type: 'spacing', expect: { is: 16 } },
      { input: '{dim.base} * 2', type: 'spacing', expect: { is: 32 } },
      { input: '{dim.base} + {dim.gap}', type: 'spacing', expect: { is: 24 } },
      { input: '{dim.base} - 4', type: 'spacing', expect: { is: 12 } },
      { input: '16 / 2', type: 'spacing', expect: { is: 8 } },
      { input: '(2 + 3) * 4', type: 'spacing', expect: { is: 20 } },
      {
        input: '2 ^ 3',
        type: 'spacing',
        expect: { is: 8 },
        because: 'whitespace never decides whether an operator is an operator',
      },
      {
        input: '1rem + 8px',
        type: 'spacing',
        expect: { is: 24 },
        because: 'both sides are px once the units are applied',
      },
      { input: '2rem * 2', type: 'spacing', expect: { is: 64 } },
      {
        input: '50% * 20px',
        type: 'spacing',
        expect: { is: 10 },
        because:
          'the ratio reading of a percent is what makes this mean anything',
      },
      { input: '{dim.rem} + 8px', type: 'spacing', expect: { is: 24 } },
      {
        input: '8 / 0',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because: 'infinity is not a length',
      },
      { input: '2 *', type: 'spacing', expect: { fails: 'Invalid' } },
      {
        input: 'sqrt(16)',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because: 'the expression whitelist is a security boundary',
      },
      { input: 'alert(1)', type: 'spacing', expect: { fails: 'Invalid' } },
      {
        input: '{dim.missing} * 2',
        type: 'spacing',
        expect: { fails: 'Missing' },
      },
      {
        input: '100% - 10',
        type: 'spacing',
        expect: { is: -9 },
        because:
          'REGRESSION: a glued percent is a unit, so this is 1 - 10. Read as ' +
          'modulo it would be 100 % 10 = 0, which once collapsed a width',
      },
      {
        input: '10 % 3',
        type: 'number',
        expect: { is: 1 },
        because: 'nothing is glued to this percent, so it stays modulo',
      },
      {
        input: '5px + 2',
        type: 'spacing',
        expect: { is: 7 },
        because: 'the unitless side is already px',
      },
      {
        input: '50% * 1',
        type: 'opacity',
        expect: { is: 0.5 },
        because:
          'the result is re-expressed as the percentage it still is, so the ' +
          'number that comes back out is the number `50%` gives',
      },
      {
        input: '120% * 1',
        type: 'dimension',
        expect: { is: 1.2 },
        because:
          'and for a round percentage the trip out to a ratio and back is exact, ' +
          'so the tagged 120% is 120 rather than 120.00000000000001',
      },
      {
        input: '16pt * 2',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because:
          'an unknown unit is left alone and rejected as an identifier, rather ' +
          'than stripped into a length nobody wrote',
      },
    ],
  },
  {
    group: 'C2. expressions, unspaced',
    cases: [
      { input: '2*8', type: 'spacing', expect: { is: 16 } },
      { input: '{dim.base}*2', type: 'spacing', expect: { is: 32 } },
      { input: '{dim.base}+{dim.gap}', type: 'spacing', expect: { is: 24 } },
      { input: '{dim.base}-4', type: 'spacing', expect: { is: 12 } },
      { input: '16/2', type: 'spacing', expect: { is: 8 } },
      { input: '(2+3)*4', type: 'spacing', expect: { is: 20 } },
      { input: '2^3', type: 'spacing', expect: { is: 8 } },
      { input: '1rem+8px', type: 'spacing', expect: { is: 24 } },
      { input: '50%*20px', type: 'spacing', expect: { is: 10 } },
      {
        input: '2*-3',
        type: 'spacing',
        expect: { is: -6 },
        because: 'an unspaced sign is a sign, not a malformed operator',
      },
    ],
  },
  {
    group: 'D. colours',
    cases: [
      { input: '#ff0000', type: 'color', expect: { is: RED } },
      { input: '#f00', type: 'color', expect: { is: RED } },
      {
        input: '#FF0000',
        type: 'color',
        expect: { is: RED },
        because: 'hex digits are case-insensitive; units are not',
      },
      { input: 'rgb(255, 0, 0)', type: 'color', expect: { is: RED } },
      { input: '{color.brand}', type: 'color', expect: { is: RED } },
      {
        input: '#ff000080',
        type: 'color',
        expect: { is: { r: 1, g: 0, b: 0, a: 0.5019607843137255 } },
        because:
          'alpha is read LAST, per CSS: Tokens Studio documents this string ' +
          'as alpha-first, so a file authored against its docs imports rotated',
      },
      {
        input: 'rgba(255, 0, 0, 0.5)',
        type: 'color',
        expect: { is: { r: 1, g: 0, b: 0, a: 0.5 } },
        because:
          'the colour FIELD takes six digits so this cannot be authored, but ' +
          'a shadow part carries alpha and must keep it',
      },
      { input: '#gggggg', type: 'color', expect: { fails: 'Invalid' } },
      {
        input: '#ff00',
        type: 'color',
        expect: { is: { r: 1, g: 1, b: 0, a: 0 } },
        because: 'four digits is the #RGBA shorthand, not a malformed #RRGGBB',
      },
      { input: '', type: 'color', expect: { fails: 'Invalid' } },
      { input: '16px', type: 'color', expect: { fails: 'Invalid' } },
      { input: '{color.missing}', type: 'color', expect: { fails: 'Missing' } },
    ],
  },
  {
    group: 'E. type versus value',
    cases: [
      {
        input: '#ff0000',
        type: 'spacing',
        expect: { fails: 'Invalid' },
        because: 'a colour is not a length',
      },
      { input: '{color.brand}', type: 'spacing', expect: { fails: 'Invalid' } },
      { input: '{dim.base}', type: 'color', expect: { fails: 'Invalid' } },
      { input: '400', type: 'fontWeight', expect: { is: 400 } },
      { input: '700', type: 'fontWeight', expect: { is: 700 } },
      { input: 'bold', type: 'fontWeight', expect: { is: 700 } },
      { input: 'Bold', type: 'fontWeight', expect: { is: 700 } },
      { input: 'semibold', type: 'fontWeight', expect: { is: 600 } },
      { input: 'Semi Bold', type: 'fontWeight', expect: { is: 600 } },
      { input: 'extra-bold', type: 'fontWeight', expect: { is: 800 } },
      { input: '600 - 100', type: 'fontWeight', expect: { is: 500 } },
      { input: '5000e-1', type: 'fontWeight', expect: { is: 500 } },
      { input: '  -600  ', type: 'fontWeight', expect: { is: -600 } },
      { input: ' \t ', type: 'fontWeight', expect: { fails: 'Invalid' } },
      { input: '{weight.bold}', type: 'fontWeight', expect: { is: 700 } },
      { input: 'heavier', type: 'fontWeight', expect: { fails: 'Invalid' } },
      { input: 'Inter', type: 'fontFamily', expect: { is: 'Inter' } },
      { input: '{text.family}', type: 'fontFamily', expect: { is: 'Inter' } },
    ],
  },
  {
    group: 'F. colour modifiers',
    cases: [
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
        expect: {
          is: {
            r: 0.5019607843137255,
            g: 0.5019607843137255,
            b: 0.5019607843137255,
            a: 0.5,
          },
        },
        because: 'alpha is the one modifier that sets a channel outright',
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: '50%', space: 'srgb' },
        expect: {
          is: {
            r: 0.5019607843137255,
            g: 0.5019607843137255,
            b: 0.5019607843137255,
            a: 0.5,
          },
        },
        because: 'a modifier amount is a value like any other, units included',
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: '{dim.half}', space: 'srgb' },
        expect: {
          is: {
            r: 0.5019607843137255,
            g: 0.5019607843137255,
            b: 0.5019607843137255,
            a: 0.5,
          },
        },
        because: 'and a reference like any other',
      },
      {
        input: '{color.brand}',
        type: 'color',
        modifier: { type: 'alpha', value: '0.25', space: 'srgb' },
        expect: { is: { r: 1, g: 0, b: 0, a: 0.25 } },
        because: 'the modifier applies after the reference is followed',
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: '{dim.missing}', space: 'srgb' },
        expect: { fails: 'Invalid' },
        because:
          'an unresolvable amount must not fall back to a default: Tokens ' +
          'Studio silently returns BLACK here, which is the failure mode this ' +
          'whole table exists to prevent',
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: 'not-a-number', space: 'srgb' },
        expect: { fails: 'Invalid' },
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: '1.5', space: 'srgb' },
        expect: { fails: 'Invalid' },
        because:
          'an amount is a ratio, and 1.5 of something is not a stronger ' +
          'version of it: clamping would invent a colour silently',
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: '-0.2', space: 'srgb' },
        expect: { fails: 'Invalid' },
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'lighten', value: '2', space: 'srgb' },
        expect: { fails: 'Invalid' },
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: '0', space: 'srgb' },
        expect: {
          is: {
            r: 0.5019607843137255,
            g: 0.5019607843137255,
            b: 0.5019607843137255,
            a: 0,
          },
        },
        because: 'both ends of the range are legal. It is a closed interval',
      },
      {
        input: '#808080',
        type: 'color',
        modifier: { type: 'alpha', value: '1', space: 'srgb' },
        expect: {
          is: {
            r: 0.5019607843137255,
            g: 0.5019607843137255,
            b: 0.5019607843137255,
            a: 1,
          },
        },
      },
      {
        input: '#ff0000',
        type: 'color',
        modifier: { type: 'mix', value: '0', space: 'srgb', color: '#0000ff' },
        expect: { is: RED },
        because: 'mixing nothing in leaves the base colour exactly as it was',
      },
      {
        input: '#ff0000',
        type: 'color',
        modifier: { type: 'mix', value: '1', space: 'srgb', color: '#0000ff' },
        expect: { is: { r: 0, g: 0, b: 1, a: 1 } },
        because: 'and mixing all of it in is the other colour, exactly',
      },
      {
        input: '#ff0000',
        type: 'color',
        modifier: {
          type: 'mix',
          value: '0.5',
          space: 'srgb',
          color: '{color.missing}',
        },
        expect: { fails: 'Invalid' },
        because: 'the colour being mixed IN is resolved too, and can fail',
      },
    ],
  },
  {
    group: 'G. composites',
    cases: [
      {
        input: 'typography, part by part',
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '1rem',
          fontWeight: 'bold',
          lineHeight: '1.5',
          letterSpacing: '0',
        },
        expect: {
          is: {
            fontFamily: 'Inter',
            fontSize: 16,
            fontWeight: 700,
            lineHeight: 1.5,
            letterSpacing: 0,
          },
        },
        because:
          'every part resolves independently, units and keywords included',
      },
      {
        input: 'typography, parts by reference',
        type: 'typography',
        parts: {
          fontFamily: '{text.family}',
          fontSize: '{dim.base}',
          fontWeight: '{weight.bold}',
          lineHeight: '1.5',
          letterSpacing: '0',
        },
        expect: {
          is: {
            fontFamily: 'Inter',
            fontSize: 16,
            fontWeight: 700,
            lineHeight: 1.5,
            letterSpacing: 0,
          },
        },
      },
      {
        input: 'typography, a part doing arithmetic',
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '{dim.base} * 1.5',
          fontWeight: '400',
          lineHeight: '1.5',
          letterSpacing: '0',
        },
        expect: {
          is: {
            fontFamily: 'Inter',
            fontSize: 24,
            fontWeight: 400,
            lineHeight: 1.5,
            letterSpacing: 0,
          },
        },
      },
      {
        input: 'typography, one part unresolvable',
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '{dim.missing}',
          fontWeight: '400',
          lineHeight: '1.5',
          letterSpacing: '0',
        },
        expect: { fails: 'Missing' },
        because: 'a composite is as resolved as its least resolved part',
      },
    ],
  },
  {
    // Every row here is the same row as one in group A/B/C/G, authored in a
    // document whose base font size is 20 rather than in no document at all.
    // The point is not that 20 is interesting. It is that each of the four
    // ways a `rem` can reach the resolver (a literal, a reference hop, an
    // expression term, a composite part) reads the SAME setting. Each of those
    // four was a separate place the setting was being dropped.
    group: 'H. the document base font size',
    cases: [
      {
        input: '1rem',
        type: 'spacing',
        baseFontSize: 20,
        expect: { is: 20 },
        because: 'the document says a rem is 20, so a rem is 20',
      },
      { input: '1em', type: 'spacing', baseFontSize: 20, expect: { is: 20 } },
      { input: '2rem', type: 'spacing', baseFontSize: 20, expect: { is: 40 } },
      {
        input: '16px',
        type: 'spacing',
        baseFontSize: 20,
        expect: { is: 16 },
        because: 'a px is a px: the setting moves rem, not everything',
      },
      {
        input: '50%',
        type: 'opacity',
        baseFontSize: 20,
        expect: { is: 0.5 },
        because: 'and a ratio is a ratio',
      },
      {
        input: '{dim.rem}',
        type: 'spacing',
        baseFontSize: 20,
        expect: { is: 20 },
        because: 'the hop resolves the unit, so the hop needs the setting too',
      },
      {
        input: '1rem * 2',
        type: 'spacing',
        baseFontSize: 20,
        expect: { is: 40 },
        because:
          'an expression normalizes its units before evaluating, which is one ' +
          'more place the setting has to arrive',
      },
      {
        input: '{dim.rem} * 2',
        type: 'spacing',
        baseFontSize: 20,
        expect: { is: 40 },
        because: 'and a substituted reference is normalized on the same pass',
      },
      {
        input: '{dim.rem} + 8px',
        type: 'spacing',
        baseFontSize: 20,
        expect: { is: 28 },
        because:
          'the px term is untouched while the rem term follows the document',
      },
      {
        input: 'typography, a rem part',
        type: 'typography',
        baseFontSize: 20,
        parts: {
          fontFamily: 'Inter',
          fontSize: '1rem',
          fontWeight: '400',
          lineHeight: '1.5',
          letterSpacing: '0',
        },
        expect: {
          is: {
            fontFamily: 'Inter',
            fontSize: 20,
            fontWeight: 400,
            lineHeight: 1.5,
            letterSpacing: 0,
          },
        },
        because:
          'a composite part resolves in the same document as anything else',
      },
    ],
  },
];
