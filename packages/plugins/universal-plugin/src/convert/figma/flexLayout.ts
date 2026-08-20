/// <reference types="@figma/plugin-typings" />
import type {
  FlexChildLayoutConfig,
  FlexChildSizing,
  FlexContainerSizing,
  FlexCrossAxisAlign,
  FlexLayoutConfig,
  FlexLayoutMode,
  FlexPrimaryAxisAlign,
} from '../../flexLayout';
import { Unavailable } from '../../errors';
import {
  FIGMA_FLEX_CROSS_ALIGNS,
  FIGMA_FLEX_MODES,
  FIGMA_FLEX_POSITIONING,
  FIGMA_FLEX_PRIMARY_ALIGNS,
  FIGMA_FLEX_SIZINGS,
  FIGMA_FLEX_WRAP,
  type FigmaFlexModeReading,
  type FigmaFlexPositioningReading,
  type FigmaFlexWrapReading,
  readFigmaFlexCrossAlign,
  readFigmaFlexMode,
  readFigmaFlexPositioning,
  readFigmaFlexPrimaryAlign,
  readFigmaFlexSizing,
  readFigmaFlexWrap,
} from '../../vocabulary/figma';

/**
 * The figma ⇄ neutral AUTO-LAYOUT adapter. The decision — which figma enum means
 * which neutral value — lives in `vocabulary/figma`, beside every other figma
 * vocabulary this repository reads.
 *
 * Both directions are here because the READ direction is the half canvas sync
 * needed and nothing had: the backend could write an auto-layout container and
 * could not read one back, so a frame's auto layout was declared available by
 * the registry and carried by nobody. That is the shape CRY-164 exists to close.
 *
 * Two facts about figma's model drive everything below.
 *
 * **`layoutMode: 'NONE'` is not a mode, it is an absence.** Figma's default frame
 * is not an auto-layout container at all, and the neutral model says that by
 * having no {@link FlexLayoutConfig} rather than by carrying a third mode word. So
 * a read of `NONE` is `null`, never a horizontal row.
 *
 * **Figma spells a container's own sizing and its children's sizing on the SAME
 * two fields.** `layoutSizingHorizontal` is `FIXED | HUG | FILL`, and `FILL` means
 * "fill my own parent" — a fact about the node AS A CHILD. The neutral model
 * splits the two, so a `FILL` container axis is read as `fixed` here (it is
 * certainly not hugging) and the fill itself is carried by
 * {@link figmaFlexChildToNeutral}, which reads the same figma field. The pair is
 * lossless; either alone is not.
 */

/**
 * Figma's own spellings, DERIVED from the shared tables rather than restated.
 *
 * The same idiom `convert/figma/stroke.ts` uses for `FigmaStrokeAlign`, and for
 * the same reason: a hand-written union is a second list of the enum, free to
 * drift from the table that decides what each value MEANS. It drifted here
 * within one commit — the first version of this file omitted `GRID`, which made
 * this module's own grid branch statically unreachable and forced its test to
 * cast a real figma value through `as never`.
 */
export type FigmaFlexMode = (typeof FIGMA_FLEX_MODES)[FigmaFlexModeReading]['figma'];
/** `NonNullable` because two neutral alignments have no figma spelling at all. */
export type FigmaFlexPrimaryAlign = NonNullable<(typeof FIGMA_FLEX_PRIMARY_ALIGNS)[FlexPrimaryAxisAlign]['figma']>;
export type FigmaFlexCrossAlign = (typeof FIGMA_FLEX_CROSS_ALIGNS)[FlexCrossAxisAlign]['figma'];
export type FigmaFlexSizing = (typeof FIGMA_FLEX_SIZINGS)[FlexChildSizing]['figma'];
export type FigmaFlexPositioning = (typeof FIGMA_FLEX_POSITIONING)[FigmaFlexPositioningReading]['figma'];
export type FigmaFlexWrap = (typeof FIGMA_FLEX_WRAP)[FigmaFlexWrapReading]['figma'];

/** The auto-layout CONTAINER fields, as figma shapes them. */
export interface FigmaFlexContainerProps {
  layoutMode: FigmaFlexMode;
  primaryAxisAlignItems: FigmaFlexPrimaryAlign;
  counterAxisAlignItems: FigmaFlexCrossAlign;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  itemSpacing: number;
  itemReverseZIndex: boolean;
  layoutSizingHorizontal: FigmaFlexSizing;
  layoutSizingVertical: FigmaFlexSizing;
  /**
   * OPTIONAL because a host older than figma's wrap model has no such field, and
   * absent is the same fact as `NO_WRAP`. Present and wrapping is refused — see
   * {@link figmaFlexLayoutToNeutral}.
   */
  layoutWrap?: FigmaFlexWrap;
}

/** The auto-layout CHILD fields, as figma shapes them. */
export interface FigmaFlexChildProps {
  layoutSizingHorizontal: FigmaFlexSizing;
  layoutSizingVertical: FigmaFlexSizing;
  layoutPositioning: FigmaFlexPositioning;
  minWidth: number | null;
  maxWidth: number | null;
  minHeight: number | null;
  maxHeight: number | null;
}

/**
 * The neutral primary-axis alignment, in figma's word.
 *
 * `figma: null` in the table means figma's four-value enum has no member for this
 * neutral value — `space-around` and `space-evenly` — so the write is refused
 * rather than approximated with `SPACE_BETWEEN`, which would move every child.
 */
export function neutralFlexPrimaryAlignToFigma(
  value: FlexPrimaryAxisAlign,
): FigmaFlexContainerProps['primaryAxisAlignItems'] {
  const spelling = FIGMA_FLEX_PRIMARY_ALIGNS[value].figma;
  if (spelling === null) {
    throw new Unavailable(
      'node.autoLayoutFlex',
      'figma',
      `Figma cannot represent primary-axis alignment "${value}" exactly`,
    );
  }
  return spelling;
}

/** The neutral layout mode, in figma's word. */
export function neutralFlexModeToFigma(value: FlexLayoutMode): FigmaFlexContainerProps['layoutMode'] {
  return FIGMA_FLEX_MODES[value].figma;
}

/** The neutral cross-axis alignment, in figma's word. A total 1:1 rename. */
export function neutralFlexCrossAlignToFigma(
  value: FlexCrossAxisAlign,
): FigmaFlexContainerProps['counterAxisAlignItems'] {
  return FIGMA_FLEX_CROSS_ALIGNS[value].figma;
}

/** A neutral sizing — container or child — in figma's word. */
export function neutralFlexSizingToFigma(
  value: FlexChildSizing,
): FigmaFlexChildProps['layoutSizingHorizontal'] {
  return FIGMA_FLEX_SIZINGS[value].figma;
}

/** Whether a child sits outside the flow, in figma's word. */
export function neutralFlexPositioningToFigma(isAbsolute: boolean): FigmaFlexChildProps['layoutPositioning'] {
  return isAbsolute ? FIGMA_FLEX_POSITIONING.absolute.figma : FIGMA_FLEX_POSITIONING.inFlow.figma;
}

/**
 * A container axis figma spells with three words, in the neutral model's two.
 *
 * See the header: `FILL` is the node filling its own parent, which the neutral
 * model carries on the CHILD config read off the very same figma field. Here it
 * is `fixed`, because the one thing a filled axis certainly is not is hugging.
 */
function containerSizing(spelling: string, axis: 'width' | 'height'): FlexContainerSizing {
  const sizing = readFigmaFlexSizing(spelling);
  if (sizing === undefined) {
    throw new Unavailable('node.autoLayoutFlex', 'figma', `unknown figma ${axis} sizing: ${JSON.stringify(spelling)}`);
  }
  return sizing === 'hug' ? 'hug' : 'fixed';
}

/**
 * One figma container's auto layout, or `null` when it has none.
 *
 * `null` is the ordinary answer — most frames are not auto-layout containers —
 * and it is a fact the caller must be able to carry, because a frame that STOPS
 * being an auto-layout container has to be able to say so.
 */
export function figmaFlexLayoutToNeutral(node: FigmaFlexContainerProps): FlexLayoutConfig | null {
  const mode = readFigmaFlexMode(node.layoutMode);
  if (mode === undefined) {
    throw new Unavailable('node.autoLayoutFlex', 'figma', `unknown figma layout mode: ${JSON.stringify(node.layoutMode)}`);
  }
  if (mode === 'none') return null;
  if (mode === 'grid') {
    // The table's own sentence, not a restatement of it. `note` is a string
    // literal under `as const`, so there is nothing to fall back to.
    throw new Unavailable('node.autoLayoutFlex', 'figma', FIGMA_FLEX_MODES.grid.note);
  }

  // A wrapping container is refused rather than read as a single line. The
  // registry's own note on `node.autoLayoutFlex` is the rule — host-only values
  // fail explicitly instead of being approximated — and a silently unwrapped row
  // is exactly the approximation it forbids.
  const wrap = node.layoutWrap === undefined ? 'noWrap' : readFigmaFlexWrap(node.layoutWrap);
  if (wrap === undefined) {
    throw new Unavailable('node.autoLayoutFlex', 'figma', `unknown figma layout wrap: ${JSON.stringify(node.layoutWrap)}`);
  }
  if (wrap === 'wrap') {
    throw new Unavailable('node.autoLayoutFlex', 'figma', FIGMA_FLEX_WRAP.wrap.note);
  }

  const primaryAxisAlign = readFigmaFlexPrimaryAlign(node.primaryAxisAlignItems);
  if (primaryAxisAlign === undefined) {
    throw new Unavailable(
      'node.autoLayoutFlex',
      'figma',
      `unknown figma primary-axis alignment: ${JSON.stringify(node.primaryAxisAlignItems)}`,
    );
  }
  const crossAxisAlign = readFigmaFlexCrossAlign(node.counterAxisAlignItems);
  if (crossAxisAlign === undefined) {
    throw new Unavailable(
      'node.autoLayoutFlex',
      'figma',
      `unknown figma cross-axis alignment: ${JSON.stringify(node.counterAxisAlignItems)}`,
    );
  }
  // The neutral model gates `baseline` on a horizontal row (its own validator
  // says so), and figma does not. A vertical container claiming a baseline has
  // no neutral reading, so it is refused rather than silently re-aligned.
  if (crossAxisAlign === 'baseline' && mode !== 'horizontal') {
    throw new Unavailable(
      'node.autoLayoutFlex',
      'figma',
      'baseline cross-axis alignment has no neutral reading outside a horizontal row',
    );
  }

  return {
    mode,
    primaryAxisAlign,
    crossAxisAlign,
    paddingTop: node.paddingTop,
    paddingRight: node.paddingRight,
    paddingBottom: node.paddingBottom,
    paddingLeft: node.paddingLeft,
    gap: node.itemSpacing,
    itemReverseZIndex: node.itemReverseZIndex,
    widthSizing: containerSizing(node.layoutSizingHorizontal, 'width'),
    heightSizing: containerSizing(node.layoutSizingVertical, 'height'),
  };
}

/**
 * One figma node's place in its parent's auto layout, or `null` when its parent
 * has none.
 *
 * The PARENT's mode is an argument because the neutral child config is stated
 * along the PRIMARY and CROSS axes while figma states it along the physical ones.
 * Which is which is a fact about the parent, and a reader that guessed would
 * swap the two on every vertical container.
 */
export function figmaFlexChildToNeutral(
  node: FigmaFlexChildProps,
  parentMode: 'horizontal' | 'vertical' | null,
): FlexChildLayoutConfig | null {
  if (parentMode === null) return null;

  const sizing = (spelling: string, axis: 'width' | 'height'): FlexChildSizing => {
    const value = readFigmaFlexSizing(spelling);
    if (value === undefined) {
      throw new Unavailable(
        'node.autoLayoutFlexChild',
        'figma',
        `unknown figma ${axis} sizing: ${JSON.stringify(spelling)}`,
      );
    }
    return value;
  };
  const horizontal = sizing(node.layoutSizingHorizontal, 'width');
  const vertical = sizing(node.layoutSizingVertical, 'height');

  const positioning = readFigmaFlexPositioning(node.layoutPositioning);
  if (positioning === undefined) {
    throw new Unavailable(
      'node.autoLayoutFlexChild',
      'figma',
      `unknown figma layout positioning: ${JSON.stringify(node.layoutPositioning)}`,
    );
  }

  return {
    sizingAlongPrimary: parentMode === 'horizontal' ? horizontal : vertical,
    sizingAlongCross: parentMode === 'horizontal' ? vertical : horizontal,
    isAbsolute: positioning === 'absolute',
    // `primaryGrow` is deliberately absent rather than `1`. Figma's model is
    // binary — a fill child grows equally — and the neutral field defaults to
    // that, so stating it would put a number on the wire that figma never said.
    ...(node.minWidth === null ? {} : { minWidth: node.minWidth }),
    ...(node.maxWidth === null ? {} : { maxWidth: node.maxWidth }),
    ...(node.minHeight === null ? {} : { minHeight: node.minHeight }),
    ...(node.maxHeight === null ? {} : { maxHeight: node.maxHeight }),
  };
}
