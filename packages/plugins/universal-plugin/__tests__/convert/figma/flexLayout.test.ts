/**
 * The figma ⇄ neutral auto-layout adapter, as a table over plain objects.
 *
 * The READ direction is the half that did not exist: the backend could write an
 * auto-layout container and could not read one back, so the registry declared
 * `node.autoLayoutFlex` available while nothing carried it. These pin the
 * readings the shared vocabulary decides, and the two refusals that are NOT
 * failures of the table — a value figma has no word for, and a value the neutral
 * model has no shape for.
 */
import { describe, expect, it } from 'vitest';
import { Unavailable } from '../../../src/errors';
import {
  figmaFlexChildToNeutral,
  figmaFlexLayoutToNeutral,
  neutralFlexCrossAlignToFigma,
  neutralFlexModeToFigma,
  neutralFlexPositioningToFigma,
  neutralFlexPrimaryAlignToFigma,
  neutralFlexSizingToFigma,
  type FigmaFlexChildProps,
  type FigmaFlexContainerProps,
} from '../../../src/convert/figma/flexLayout';
import { assertValidFlexChildLayout, assertValidFlexLayout } from '../../../src/flexLayout';

const container = (overrides: Partial<FigmaFlexContainerProps> = {}): FigmaFlexContainerProps => ({
  layoutMode: 'HORIZONTAL',
  primaryAxisAlignItems: 'MIN',
  counterAxisAlignItems: 'MIN',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  itemSpacing: 0,
  itemReverseZIndex: false,
  layoutSizingHorizontal: 'FIXED',
  layoutSizingVertical: 'FIXED',
  ...overrides,
});

const child = (overrides: Partial<FigmaFlexChildProps> = {}): FigmaFlexChildProps => ({
  layoutSizingHorizontal: 'FIXED',
  layoutSizingVertical: 'FIXED',
  layoutPositioning: 'AUTO',
  minWidth: null,
  maxWidth: null,
  minHeight: null,
  maxHeight: null,
  ...overrides,
});

describe('reading a figma container', () => {
  it("answers null for figma's default frame rather than inventing a row", () => {
    // The distinction the whole field rests on: `NONE` is not a third mode, it
    // is the absence of a layout, and a reader that returned `horizontal` here
    // would put an auto layout on every plain frame in the document.
    expect(figmaFlexLayoutToNeutral(container({ layoutMode: 'NONE' }))).toBeNull();
  });

  it('carries every field a neutral flex layout has', () => {
    const read = figmaFlexLayoutToNeutral(
      container({
        layoutMode: 'VERTICAL',
        primaryAxisAlignItems: 'SPACE_BETWEEN',
        counterAxisAlignItems: 'CENTER',
        paddingTop: 1,
        paddingRight: 2,
        paddingBottom: 3,
        paddingLeft: 4,
        itemSpacing: 5,
        itemReverseZIndex: true,
        layoutSizingHorizontal: 'HUG',
        layoutSizingVertical: 'FIXED',
      }),
    );

    expect(read).toEqual({
      mode: 'vertical',
      primaryAxisAlign: 'space-between',
      crossAxisAlign: 'center',
      paddingTop: 1,
      paddingRight: 2,
      paddingBottom: 3,
      paddingLeft: 4,
      gap: 5,
      itemReverseZIndex: true,
      widthSizing: 'hug',
      heightSizing: 'fixed',
    });
    // What it produces is a value the neutral model itself accepts, not merely a
    // shape that happens to have the right keys.
    expect(() => assertValidFlexLayout(read)).not.toThrow();
  });

  it("reads a container that FILLS its own parent as fixed, because a filled axis is not hugging", () => {
    // Figma spells the container's sizing and the child's on ONE field. The fill
    // is a fact about this node AS A CHILD and is carried there; see the
    // round-trip case below, which proves the pair loses nothing.
    expect(figmaFlexLayoutToNeutral(container({ layoutSizingHorizontal: 'FILL' }))?.widthSizing).toBe('fixed');
  });

  it('refuses a GRID container rather than flattening it into a row', () => {
    // No cast: `GRID` is a member of the derived mode type, because the table
    // declares it. It used to need `as never`, which is exactly what a
    // hand-written union costs.
    expect(() => figmaFlexLayoutToNeutral(container({ layoutMode: 'GRID' }))).toThrow(Unavailable);
  });

  it('refuses a baseline cross-axis alignment outside a horizontal row', () => {
    // The neutral model gates it and figma does not, so the disagreement is
    // named rather than silently re-aligned.
    expect(() =>
      figmaFlexLayoutToNeutral(container({ layoutMode: 'VERTICAL', counterAxisAlignItems: 'BASELINE' })),
    ).toThrow(Unavailable);
  });

  it('refuses a WRAPPING container rather than reading it as a single line', () => {
    // The registry's own note on `node.autoLayoutFlex` is the rule: host-only
    // values fail explicitly instead of being approximated. A silently unwrapped
    // row is the approximation it forbids, and Crystal's engine DOES wrap — so
    // reading it flat would put a visibly different document on the other canvas.
    expect(() => figmaFlexLayoutToNeutral(container({ layoutWrap: 'WRAP' }))).toThrow(Unavailable);
    // Absent is the same fact as NO_WRAP, and neither refuses.
    expect(figmaFlexLayoutToNeutral(container({ layoutWrap: 'NO_WRAP' }))).not.toBeNull();
    expect(figmaFlexLayoutToNeutral(container())).not.toBeNull();
  });

  it('refuses a layout mode no row accounts for', () => {
    expect(() => figmaFlexLayoutToNeutral(container({ layoutMode: 'SPIRAL' as never }))).toThrow(Unavailable);
  });
});

describe('reading a figma child', () => {
  it("answers null when the parent has no layout, so an ordinary frame's children report none", () => {
    expect(figmaFlexChildToNeutral(child(), null)).toBeNull();
  });

  it("states sizing along the PARENT's axes, not the physical ones", () => {
    const sized = child({ layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG' });

    expect(figmaFlexChildToNeutral(sized, 'horizontal')).toMatchObject({
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'hug',
    });
    // The same figma node, in a VERTICAL parent, is the same two values swapped.
    // A reader that guessed the axes would be wrong on every column.
    expect(figmaFlexChildToNeutral(sized, 'vertical')).toMatchObject({
      sizingAlongPrimary: 'hug',
      sizingAlongCross: 'fill',
    });
  });

  it('carries absolute positioning and the four clamps, and omits an absent clamp', () => {
    const read = figmaFlexChildToNeutral(
      child({ layoutPositioning: 'ABSOLUTE', minWidth: 10, maxHeight: 90 }),
      'horizontal',
    );

    expect(read).toEqual({
      sizingAlongPrimary: 'fixed',
      sizingAlongCross: 'fixed',
      isAbsolute: true,
      minWidth: 10,
      maxHeight: 90,
    });
    expect(() => assertValidFlexChildLayout(read)).not.toThrow();
  });

  it('leaves primaryGrow absent rather than stating a number figma never said', () => {
    // figma's fill growth is binary, and the neutral field defaults to it. Saying
    // `1` here would put a value on the wire the host has no opinion about.
    expect(figmaFlexChildToNeutral(child({ layoutSizingHorizontal: 'FILL' }), 'horizontal')).not.toHaveProperty(
      'primaryGrow',
    );
  });

  it('refuses a positioning no row accounts for', () => {
    expect(() => figmaFlexChildToNeutral(child({ layoutPositioning: 'FLOAT' as never }), 'horizontal')).toThrow(
      Unavailable,
    );
  });
});

describe('the two directions agree', () => {
  it('every neutral value the table can write reads back as itself', () => {
    for (const mode of ['horizontal', 'vertical'] as const) {
      expect(figmaFlexLayoutToNeutral(container({ layoutMode: neutralFlexModeToFigma(mode) }))?.mode).toBe(mode);
    }
    for (const align of ['min', 'center', 'max', 'space-between'] as const) {
      expect(
        figmaFlexLayoutToNeutral(container({ primaryAxisAlignItems: neutralFlexPrimaryAlignToFigma(align) }))
          ?.primaryAxisAlign,
      ).toBe(align);
    }
    for (const align of ['min', 'center', 'max', 'baseline'] as const) {
      expect(
        figmaFlexLayoutToNeutral(container({ counterAxisAlignItems: neutralFlexCrossAlignToFigma(align) }))
          ?.crossAxisAlign,
      ).toBe(align);
    }
    for (const sizing of ['fixed', 'hug', 'fill'] as const) {
      expect(
        figmaFlexChildToNeutral(child({ layoutSizingHorizontal: neutralFlexSizingToFigma(sizing) }), 'horizontal')
          ?.sizingAlongPrimary,
      ).toBe(sizing);
    }
    for (const absolute of [true, false]) {
      expect(
        figmaFlexChildToNeutral(child({ layoutPositioning: neutralFlexPositioningToFigma(absolute) }), 'horizontal')
          ?.isAbsolute,
      ).toBe(absolute);
    }
  });

  it("refuses the two alignments figma has no word for, rather than nudging them to SPACE_BETWEEN", () => {
    for (const align of ['space-around', 'space-evenly'] as const) {
      expect(() => neutralFlexPrimaryAlignToFigma(align)).toThrow(Unavailable);
    }
  });

  it('a filled container loses nothing: the container reads fixed and the child reads fill', () => {
    // The pair is what round-trips. Reading the container alone would say
    // `fixed` and writing it back would take the fill away; the child config,
    // read off the very same figma field, puts it back.
    const filled = container({ layoutSizingHorizontal: 'FILL', layoutMode: 'HORIZONTAL' });
    expect(figmaFlexLayoutToNeutral(filled)?.widthSizing).toBe('fixed');
    expect(
      figmaFlexChildToNeutral(child({ layoutSizingHorizontal: 'FILL' }), 'horizontal')?.sizingAlongPrimary,
    ).toBe('fill');
    // …and writing that child config back reaches the same figma field the
    // container read `fixed` from, which is what closes the loop.
    expect(neutralFlexSizingToFigma('fill')).toBe(filled.layoutSizingHorizontal);
  });
});
