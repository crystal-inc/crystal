import type { NodeType } from '@repo/engine/nodes';
import { sameCanonical } from '../../model/canonical';
import type { CrystalAttrValue, CrystalAttrs } from '../../model/types';
import { inlineReference } from '../inlineReferences';
import { refused, type AgentAttrError } from './diagnostics';

/**
 * Size keywords and laid-out geometry in the agent dialect.
 *
 * - `w` / `h` take `"fill"` and `"hug"` besides a number, which keeps its v1 meaning. They
 *   offer what the inspector's W / H sizing offers: Fill on a child its parent lays out, Hug
 *   on a frame with its own layout or on a Text. `w="fill"` is `sizeW="fill"` and nothing
 *   else: a frame's own `wSizing` stays as written, as the inspector leaves it (the engine
 *   lets the fill win over a hug). Fill is refused on the cross axis of a wrapped parent, as
 *   the inspector refuses it. `w="hug"` is `sizeW="hug"` on a child its parent lays out, and
 *   the container default `wSizing="hug"` on a frame with a layout. On a Text, Hug on an axis is
 *   its auto-resize on that axis and Fill stops it (the engine's rule): a Text that states no
 *   `autoResize` gets the mode its keywords make of the default `auto-both`, so `w="fill"`
 *   wraps like a CSS block (`auto-height`); a stated `autoResize` the keywords contradict is
 *   refused, not rewritten.
 * - Where the layout decides a value (a flow child's `x y`, a hug / fill dimension), the
 *   agent view leaves the number out and the parser takes it from the node the writer read:
 *   echoing the view back changes nothing, and the next layout pass recomputes it anyway.
 *   The view prints a keyword only for the combinations above, read back exactly; every
 *   other combination prints as v1.
 */

export type SizeAxis = 'w' | 'h';
type SizeKeyword = 'fill' | 'hug';

const SIZE_KEYWORDS: readonly SizeKeyword[] = ['fill', 'hug'];
const ITEM: Readonly<Record<SizeAxis, string>> = { w: 'sizeW', h: 'sizeH' };
const CONTAINER: Readonly<Record<SizeAxis, string>> = {
  w: 'wSizing',
  h: 'hSizing',
};
/** The container sizing a layout frame has when its text leaves it out (`DEFAULT_FLEX_LAYOUT`). */
const CONTAINER_DEFAULT = 'hug';
const SIZE_EXPECTED = 'a number, "fill" or "hug"';

/**
 * Where a node sits relative to its parent's layout: `true` when the parent lays it out
 * (the parent has a layout and the node is not `absolute`), `false` when nothing does, and
 * `undefined` when the parent is not known (a fragment whose anchor no document holds).
 */
export function inLayoutFlow(
  attrs: CrystalAttrs,
  parentLayout: boolean | undefined,
): boolean | undefined {
  if (attrs.absolute === true) return false;
  return parentLayout;
}

/** The v1 attributes one size keyword stands for on this node. */
function keywordAttrs(
  axis: SizeAxis,
  keyword: SizeKeyword,
  flow: boolean | undefined,
): Record<string, CrystalAttrValue> {
  const implied: Record<string, CrystalAttrValue> = {};
  if (keyword === 'fill') {
    implied[ITEM[axis]] = 'fill';
    return implied;
  }
  // A known parent without a layout has no item sizing to state (a frame with its own
  // layout hugs by default, which v1 states by leaving the sizing out; a Text hugs through
  // its auto-resize).
  if (flow !== false) implied[ITEM[axis]] = 'hug';
  return implied;
}

/** Whether `attrs` already says something else than `implied`, for one keyword. */
function conflicts(
  axis: SizeAxis,
  keyword: SizeKeyword,
  attrs: CrystalAttrs,
  implied: Readonly<Record<string, CrystalAttrValue>>,
): string | undefined {
  for (const [attr, value] of Object.entries(implied))
    if (attrs[attr] !== undefined && !sameCanonical(attrs[attr], value))
      return attr;
  const container = CONTAINER[axis];
  if (
    keyword === 'hug' &&
    attrs.layout !== undefined &&
    attrs[container] !== undefined &&
    attrs[container] !== CONTAINER_DEFAULT
  )
    return container;
  return undefined;
}

/** A Text's auto-resize modes as (width hugs, height hugs), as the inspector reads them. */
const TEXT_HUGS: Readonly<Record<string, Readonly<Record<SizeAxis, boolean>>>> =
  {
    'auto-both': { w: true, h: true },
    'auto-width': { w: true, h: false },
    'auto-height': { w: false, h: true },
    fixed: { w: false, h: false },
  };
/** What a Text that states no `autoResize` has (the text preset's mode). */
const TEXT_DEFAULT_AUTO_RESIZE = 'auto-both';

function textAutoResize(hugs: Readonly<Record<SizeAxis, boolean>>): string {
  if (hugs.w) return hugs.h ? 'auto-both' : 'auto-width';
  return hugs.h ? 'auto-height' : 'fixed';
}

/**
 * The axis a parent's wrapped layout gives no Fill (its cross axis: a wrapped row's lines
 * size its items' height), from the parent's attributes; `undefined` when it wraps none.
 */
export function wrappedCrossAxis(
  parent: CrystalAttrs | undefined,
): SizeAxis | undefined {
  if (parent?.wrap !== true) return undefined;
  if (parent.layout === 'row') return 'h';
  if (parent.layout === 'column') return 'w';
  return undefined;
}

/** Why a keyword cannot apply to this node, or `undefined` when it can. */
function unavailable(
  type: NodeType,
  axis: SizeAxis,
  keyword: SizeKeyword,
  attrs: CrystalAttrs,
  flow: boolean | undefined,
  crossAxis: SizeAxis | undefined,
): string | undefined {
  if (keyword === 'fill') {
    if (flow === false)
      return attrs.absolute === true
        ? 'an absolute child has no place in the flow to fill'
        : 'fill needs a parent with a layout';
    return flow === true && crossAxis === axis
      ? "a wrapped layout's lines size this axis: fill only along the wrap"
      : undefined;
  }
  return type !== 'text' && attrs.layout === undefined
    ? 'only a frame with a layout or a Text hugs its content'
    : undefined;
}

/**
 * Parse side: `w` / `h` keywords lowered to the sizing attributes they stand for. The
 * number they replace is left out, for `carryLaidOutGeometry` to take from the source.
 */
export function lowerSizeKeywords(
  type: NodeType,
  attrs: CrystalAttrs,
  parentLayout: boolean | undefined,
  crossAxis?: SizeAxis,
): {
  readonly attrs: CrystalAttrs;
  readonly errors: readonly AgentAttrError[];
} {
  let out: Record<string, CrystalAttrValue> | undefined;
  const errors: AgentAttrError[] = [];
  const flow = inLayoutFlow(attrs, parentLayout);
  const stated = attrs.autoResize;
  const statedHugs = typeof stated === 'string' ? TEXT_HUGS[stated] : undefined;
  const textHugs: Partial<Record<SizeAxis, boolean>> = {};
  for (const axis of ['w', 'h'] as const) {
    const value = attrs[axis];
    // No keyword: parse resolves a Token reference first (`resolveSizeReferences`), and the
    // print side reads one here when it checks a path's spelling.
    if (typeof value !== 'string' || inlineReference(value) !== null) continue;
    out ??= { ...attrs };
    delete out[axis];
    if (!(SIZE_KEYWORDS as readonly string[]).includes(value)) {
      errors.push(refused(axis, SIZE_EXPECTED, value));
      continue;
    }
    const keyword = value as SizeKeyword;
    const reason = unavailable(type, axis, keyword, out, flow, crossAxis);
    if (reason !== undefined) {
      errors.push(refused(axis, 'a number', value, reason));
      continue;
    }
    const implied = keywordAttrs(axis, keyword, flow);
    let conflict = conflicts(axis, keyword, out, implied);
    if (
      conflict === undefined &&
      type === 'text' &&
      statedHugs !== undefined &&
      statedHugs[axis] !== (keyword === 'hug')
    )
      conflict = 'autoResize';
    if (conflict !== undefined) {
      errors.push(
        refused(
          axis,
          SIZE_EXPECTED,
          value,
          `${conflict}="${String(out[conflict])}" says otherwise: write one of them`,
        ),
      );
      continue;
    }
    Object.assign(out, implied);
    if (type === 'text') textHugs[axis] = keyword === 'hug';
  }
  if (type === 'text' && stated === undefined && out) {
    const mode = textAutoResize({
      ...TEXT_HUGS[TEXT_DEFAULT_AUTO_RESIZE]!,
      ...textHugs,
    });
    if (mode !== TEXT_DEFAULT_AUTO_RESIZE) out.autoResize = mode;
  }
  return { attrs: out ?? attrs, errors };
}

/**
 * Whether this dimension is a hug or fill one: its own layout hugs, or it hugs or fills its
 * parent's. Where no parent layout acts on it (a `w="fill"` that has no effect), the number
 * it had still stands: the source's, not v1's default.
 */
export function laidOutAxis(axis: SizeAxis, attrs: CrystalAttrs): boolean {
  const item = attrs[ITEM[axis]];
  if (item === 'hug' || item === 'fill') return true;
  if (
    attrs.layout !== undefined &&
    (attrs[CONTAINER[axis]] ?? CONTAINER_DEFAULT) === CONTAINER_DEFAULT
  )
    return true;
  return false;
}

/**
 * Parse side, once the node the writer read is known: a laid-out value the text left out
 * (a flow child's `x y`, a hug / fill `w h`) is the source node's. So is the `x y` of a
 * child the writer read in its parent's flow and that left it under the same parent (the
 * parent's layout or the child's `absolute` changed in this edit): the view showed no
 * position for it, and the child stays where it was instead of falling to 0, 0. Without a
 * source the attribute stays absent, as in v1, and the next layout pass decides it.
 */
export function carryLaidOutGeometry(
  attrs: CrystalAttrs,
  source: CrystalAttrs | undefined,
  parentLayout: boolean | undefined,
  readInFlow = false,
): CrystalAttrs {
  if (!source) return attrs;
  const flow = inLayoutFlow(attrs, parentLayout);
  let out: Record<string, CrystalAttrValue> | undefined;
  const carry = (attr: string): void => {
    if (attrs[attr] !== undefined || source[attr] === undefined) return;
    out ??= { ...attrs };
    out[attr] = source[attr]!;
  };
  if (flow === true || readInFlow) {
    carry('x');
    carry('y');
  }
  for (const axis of ['w', 'h'] as const)
    if (laidOutAxis(axis, attrs)) carry(axis);
  return out ?? attrs;
}

/** The attributes a size keyword decides, which a spelling must read back exactly. */
const DECIDED = ['sizeW', 'sizeH', 'wSizing', 'hSizing', 'autoResize'];

/**
 * Print side: a flow child's `x y` left out, and `w` / `h` spelled `"fill"` / `"hug"` with
 * the sizing attributes they stand for left out, where `lowerSizeKeywords` reads that back
 * to exactly these attributes. Only a dimension a layout decides (`laidOutAxis`) is spelled,
 * since its number is left out for the parser to take from the source. `parentLayout` is
 * whether the node's parent has a layout.
 */
export function printLaidOutGeometry(
  type: NodeType,
  attrs: CrystalAttrs,
  parentLayout: boolean,
  crossAxis?: SizeAxis,
): CrystalAttrs {
  const flow = inLayoutFlow(attrs, parentLayout) === true;
  const out: Record<string, CrystalAttrValue> = { ...attrs };
  // A bound position still prints as its Token: leaving it out would drop the binding.
  if (flow)
    for (const attr of ['x', 'y'])
      if (inlineReference(attrs[attr]) === null) delete out[attr];
  const choices = (axis: SizeAxis): readonly (SizeKeyword | undefined)[] =>
    // A number, or nothing yet (a laid-out size read without its source).
    (attrs[axis] === undefined || typeof attrs[axis] === 'number') &&
    laidOutAxis(axis, attrs)
      ? [...SIZE_KEYWORDS, undefined]
      : [undefined];
  const dropAutoResize =
    type === 'text' && attrs.autoResize !== undefined ? [true, false] : [false];
  for (const w of choices('w'))
    for (const h of choices('h')) {
      if (w === undefined && h === undefined) continue;
      for (const drop of dropAutoResize) {
        const spelled: Record<string, CrystalAttrValue> = { ...out };
        for (const [axis, keyword] of [
          ['w', w],
          ['h', h],
        ] as const) {
          if (keyword === undefined) continue;
          delete spelled[ITEM[axis]];
          // Fill leaves a frame's own sizing as it is; Hug states the container default.
          if (keyword === 'hug') delete spelled[CONTAINER[axis]];
          spelled[axis] = keyword;
        }
        if (drop) delete spelled.autoResize;
        const read = lowerSizeKeywords(type, spelled, parentLayout, crossAxis);
        if (
          read.errors.length === 0 &&
          DECIDED.every((attr) => sameCanonical(read.attrs[attr], attrs[attr]))
        )
          return spelled;
      }
    }
  return out;
}
