import { expect } from '@wdio/globals';

import type { LayerPath } from '../../../harness/editor/layers.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
  type CanvasSamplePoint,
} from '../../../harness/editor/visual/canvasPixels.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../../../harness/core/wait.ts';
import type { Harness } from '../../../harness/index.ts';
import {
  applyTokenFromMenu,
  authorToken,
  createTokenSet,
  prepareTokensScenario,
  readPropertyValue,
  readTokenBinding,
  runTokensCase,
  selectNode,
  TOKENS_FIXTURE,
  UNBOUND,
  waitForTokenBinding,
  type TokenApplyPath,
  type TokenSpec,
} from './_tokensTestKit.ts';

/**
 * Every apply target a designer can ADDRESS BY NAME, addressed by name.
 *
 * The right-click "Apply to…" menu is the gesture that says WHICH property a
 * Token lands on, so it is the gesture that owns target coverage: all 39
 * targets the menu can OFFER, each chosen once, each with the umbrella Token
 * type that reaches it (`dimension` where it reaches, `number` where
 * `dimension` does not, otherwise the type that is alone on that target).
 * Left-click asks a narrower question — "is the DEFAULT for this type the right
 * one" — and is answered by `tokens.apply-defaults`.
 *
 * The COMPOSITE targets — `text.typography`, `effect.boxShadow`, `border.all` —
 * and `border.width` are deliberately absent. The menu is built from the
 * targets a node exposes, which are the atomic ones; a composite Token travels
 * the left-click road instead, and `tokens.apply-defaults` is where it is
 * proved. Their absence here is a different lane, not a gap.
 *
 * ONE prepared scene and ONE authored Set for the whole file. That is not only
 * cheaper: no two cases touch the same target, so the 39 bindings COEXIST on
 * five nodes by the end, which is itself part of what this proves.
 *
 * Every case is DIFFERENTIAL. Asserting only that the chosen property became
 * bound would pass just as happily if the app had bound everything, so each
 * case also names a target on the same node that this file never applies
 * anything to and requires it to still read `unbound`. Where a target has a
 * near neighbour that would be the plausible mistake — the second fill, the
 * opposite corner — the neighbour is named too.
 *
 * The oracle is the PIXEL wherever the change is visible: the panel says a
 * binding exists, the canvas says the scene was really redrawn. Auto-layout is
 * the deliberate exception and is read in the properties panel only.
 */

// ── The Set and the Tokens this file writes ─────────────────────────────────

const CORE_SET = 'Core';

/**
 * One Token per target, so "the sibling does not carry THIS Token" is decidable
 * without knowing which cases have already run. Paths are flat: grouping is the
 * panel's subject, not this file's.
 */
const TOKENS = {
  fillPaint: { type: 'color', path: 'fillPaint', value: '#FF00FF' },
  fillOpacity: { type: 'number', path: 'fillOpacity', value: '0.6' },
  strokeWidth: { type: 'dimension', path: 'strokeWidth', value: '14' },
  strokePaint: { type: 'color', path: 'strokePaint', value: '#00CC66' },
  strokeOpacity: { type: 'number', path: 'strokeOpacity', value: '0.7' },
  cornerAll: { type: 'dimension', path: 'cornerAll', value: '44' },
  cornerTopLeft: { type: 'dimension', path: 'cornerTopLeft', value: '5' },
  cornerTopRight: { type: 'dimension', path: 'cornerTopRight', value: '6' },
  cornerBottomRight: {
    type: 'dimension',
    path: 'cornerBottomRight',
    value: '7',
  },
  cornerBottomLeft: { type: 'dimension', path: 'cornerBottomLeft', value: '8' },
  geometryWidth: { type: 'dimension', path: 'geometryWidth', value: '210' },
  geometryHeight: { type: 'dimension', path: 'geometryHeight', value: '150' },
  geometryX: { type: 'dimension', path: 'geometryX', value: '470' },
  geometryY: { type: 'dimension', path: 'geometryY', value: '50' },
  geometryRotation: { type: 'number', path: 'geometryRotation', value: '12' },
  appearanceOpacity: {
    type: 'number',
    path: 'appearanceOpacity',
    value: '0.8',
  },

  layoutGap: { type: 'dimension', path: 'layoutGap', value: '26' },
  paddingTop: { type: 'dimension', path: 'paddingTop', value: '32' },
  paddingRight: { type: 'dimension', path: 'paddingRight', value: '34' },
  paddingBottom: { type: 'dimension', path: 'paddingBottom', value: '36' },
  paddingLeft: { type: 'dimension', path: 'paddingLeft', value: '38' },

  layoutMinWidth: { type: 'dimension', path: 'layoutMinWidth', value: '30' },
  layoutMaxWidth: { type: 'dimension', path: 'layoutMaxWidth', value: '300' },
  layoutMinHeight: { type: 'dimension', path: 'layoutMinHeight', value: '40' },
  layoutMaxHeight: { type: 'dimension', path: 'layoutMaxHeight', value: '400' },

  textFontSize: { type: 'dimension', path: 'textFontSize', value: '28' },
  textLineHeight: { type: 'dimension', path: 'textLineHeight', value: '40' },
  textLetterSpacing: {
    type: 'dimension',
    path: 'textLetterSpacing',
    value: '3',
  },
  textParagraphSpacing: {
    type: 'dimension',
    path: 'textParagraphSpacing',
    value: '12',
  },
  textParagraphIndent: {
    type: 'dimension',
    path: 'textParagraphIndent',
    value: '16',
  },
  textFontWeight: { type: 'number', path: 'textFontWeight', value: '700' },
  textFontFamily: {
    type: 'fontFamily',
    path: 'textFontFamily',
    value: 'Inter',
  },
  textTextCase: { type: 'textCase', path: 'textTextCase', value: 'upper' },
  textTextDecoration: {
    type: 'textDecoration',
    path: 'textTextDecoration',
    value: 'underline',
  },

  effectRadius: { type: 'dimension', path: 'effectRadius', value: '18' },
  effectSpread: { type: 'dimension', path: 'effectSpread', value: '6' },
  effectOffsetX: { type: 'dimension', path: 'effectOffsetX', value: '7' },
  effectOffsetY: { type: 'dimension', path: 'effectOffsetY', value: '9' },
  effectColor: { type: 'color', path: 'effectColor', value: '#FF6600' },
} as const satisfies Record<string, TokenSpec>;

const AUTHORED_TOKENS: readonly TokenSpec[] = Object.freeze(
  Object.values(TOKENS),
);

// ── The nodes ───────────────────────────────────────────────────────────────

const RECTANGLE: LayerPath = [TOKENS_FIXTURE.rectangle];
const AUTO_FRAME: LayerPath = [TOKENS_FIXTURE.autoFrame];
const AUTO_ITEM_A: LayerPath = [
  TOKENS_FIXTURE.autoFrame,
  TOKENS_FIXTURE.autoItemA,
];
const TEXT: LayerPath = [TOKENS_FIXTURE.text];
const SHADOWED: LayerPath = [TOKENS_FIXTURE.shadowed];

/**
 * The property on each node this file never applies anything to, so it must
 * still read `unbound` after every case on that node.
 *
 * The Rectangle carries TWO fills and this file only ever binds the first, so
 * the second fill's opacity is its witness. Everywhere else the node's own
 * width is untouched — geometry is proved on the Rectangle.
 */
const RECTANGLE_WITNESS = 'Fill 2 opacity';
const GEOMETRY_WITNESS = 'Width';

// ── Pixel plumbing ──────────────────────────────────────────────────────────

/** Channel slack that absorbs rasterization, not a different colour. */
const PIXEL_DISTANCE_THRESHOLD = 5;

/** Dead centre of a node — fill territory whatever its corners do. */
const NODE_CENTRE: CanvasSamplePoint = { x: 0.5, y: 0.5 };

/**
 * Inside the Rectangle's stroke band once the stroke is 14 units wide and
 * centred on the outline, so the sample reads the stroke rather than the seam
 * between the stroke and whatever is on either side of it.
 */
const STROKE_BAND: CanvasSamplePoint = { x: 0.5, y: 0.02 };

/**
 * Each of the Rectangle's four corners, close enough to the box's corner that a
 * 44-unit radius cuts every one of them away.
 */
const CORNERS: readonly CanvasSamplePoint[] = Object.freeze([
  { x: 0.02, y: 0.03 },
  { x: 0.98, y: 0.03 },
  { x: 0.98, y: 0.97 },
  { x: 0.02, y: 0.97 },
]);

function expectSamePixel(
  actual: CanvasPixel,
  expected: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, expected) > PIXEL_DISTANCE_THRESHOLD) {
    throw new Error(
      `${because}: rendered ${formatPixel(actual)}, expected ${formatPixel(expected)}`,
    );
  }
}

function expectDifferentPixel(
  actual: CanvasPixel,
  other: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, other) < PIXEL_DISTANCE_THRESHOLD) {
    throw new Error(
      `${because}: both rendered ${formatPixel(actual)} and ${formatPixel(other)}`,
    );
  }
}

/**
 * The colour the renderer settles on inside a node, once it settles.
 *
 * A binding readout says the document changed; the canvas is repainted after
 * it, so the sample is taken until it agrees rather than once and immediately.
 */
async function waitForNodePixel(
  harness: Harness,
  name: string,
  at: CanvasSamplePoint,
  settled: (pixel: CanvasPixel) => boolean,
  description: string,
): Promise<CanvasPixel> {
  return waitUntilValue(
    async () => {
      try {
        return observedValue(
          await harness.editor.canvas.nodePixel(name, { at }),
        );
      } catch (error: unknown) {
        return retryableObservation(error);
      }
    },
    settled,
    { description },
  );
}

// ── One case, said once ─────────────────────────────────────────────────────

/** Choose the node, then send the Token to the named target through the menu. */
async function applyToTarget(
  harness: Harness,
  node: LayerPath,
  token: TokenSpec,
  target: TokenApplyPath,
): Promise<void> {
  await selectNode(harness, node);
  await applyTokenFromMenu(harness, token.path, target);
}

/**
 * The chosen property carries this Token, and the node's untouched witness
 * still carries nothing.
 */
async function expectBoundAlone(
  harness: Harness,
  field: string,
  token: TokenSpec,
  witness: string,
): Promise<void> {
  await waitForTokenBinding(harness, field, token.path);
  expect(await readTokenBinding(harness, witness)).toBe(UNBOUND);
}

describe('editor tokens apply targets', () => {
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await createTokenSet(harness, CORE_SET);
      // Every Token is written before anything is selected: the modal's fields
      // are named `Name`, `Value`, `Width`, `Font size` — the inspector's names
      // too — so authoring beside a selection is an ambiguity by construction.
      for (const token of AUTHORED_TOKENS) {
        await authorToken(harness, token);
      }
    });
  });

  describe('a rectangle', () => {
    it('TOK-TARGET-001 — a colour Token sent to the first fill paints that fill', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.fillPaint, ['Fill 1']);

        expect(
          (await readPropertyValue(harness, 'Fill 1 color')).toLowerCase(),
        ).toBe(TOKENS.fillPaint.value.toLowerCase());
        // The rectangle's second fill is a 20% white tint over the first, so
        // what the canvas shows is the Token seen through it.
        const tinted: CanvasPixel = { r: 255, g: 51, b: 255, a: 255 };
        const painted = await waitForNodePixel(
          harness,
          TOKENS_FIXTURE.rectangle,
          NODE_CENTRE,
          (pixel) => channelDistance(pixel, tinted) <= PIXEL_DISTANCE_THRESHOLD,
          'the rectangle to repaint in the bound fill colour',
        );
        expectSamePixel(
          painted,
          tinted,
          'the first fill must render the Token colour under the white tint',
        );
        // The tint itself was not touched.
        expect(
          (await readPropertyValue(harness, 'Fill 2 color')).toLowerCase(),
        ).toBe('#ffffff');
      });
    });

    it('TOK-TARGET-002 — a number Token sent to the first fill opacity binds that fill alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.fillOpacity, [
          'Fill 1 Opacity',
        ]);

        await waitForTokenBinding(
          harness,
          'Fill 1 opacity',
          TOKENS.fillOpacity.path,
        );
        expect(await readTokenBinding(harness, RECTANGLE_WITNESS)).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-003 — a dimension Token sent to the stroke width binds the stroke width', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.strokeWidth, [
          'Stroke width',
        ]);

        await expectBoundAlone(
          harness,
          'Stroke 1 width',
          TOKENS.strokeWidth,
          RECTANGLE_WITNESS,
        );
      });
    });

    it('TOK-TARGET-004 — a colour Token sent to the stroke paints the outline and leaves the fill alone', async () => {
      await runTokensCase(async (harness) => {
        const filled = await harness.editor.canvas.nodePixel(
          TOKENS_FIXTURE.rectangle,
          { at: NODE_CENTRE },
        );

        await applyToTarget(harness, RECTANGLE, TOKENS.strokePaint, ['Stroke']);

        expect(
          (await readPropertyValue(harness, 'Stroke 1 color')).toLowerCase(),
        ).toBe(TOKENS.strokePaint.value.toLowerCase());
        const stroked: CanvasPixel = { r: 0, g: 204, b: 102, a: 255 };
        const outline = await waitForNodePixel(
          harness,
          TOKENS_FIXTURE.rectangle,
          STROKE_BAND,
          (pixel) =>
            channelDistance(pixel, stroked) <= PIXEL_DISTANCE_THRESHOLD,
          'the outline to repaint in the bound stroke colour',
        );
        expectSamePixel(
          outline,
          stroked,
          'the stroke must render the Token colour',
        );
        expectSamePixel(
          await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle, {
            at: NODE_CENTRE,
          }),
          filled,
          'choosing the stroke must leave the fill exactly as it was',
        );
      });
    });

    it('TOK-TARGET-005 — a number Token sent to the stroke opacity binds the stroke opacity', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.strokeOpacity, [
          'Stroke Opacity',
        ]);

        await expectBoundAlone(
          harness,
          'Stroke 1 opacity',
          TOKENS.strokeOpacity,
          RECTANGLE_WITNESS,
        );
      });
    });

    it('TOK-TARGET-006 — a dimension Token sent to every corner rounds all four of them', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.cornerAll, [
          'Border radius',
          'All',
        ]);

        await expectBoundAlone(
          harness,
          'Corner radius',
          TOKENS.cornerAll,
          RECTANGLE_WITNESS,
        );

        const background = await harness.editor.canvas.canvasPixel();
        const centre = await harness.editor.canvas.nodePixel(
          TOKENS_FIXTURE.rectangle,
          { at: NODE_CENTRE },
        );
        expectDifferentPixel(
          centre,
          background,
          'the rectangle must still be painted at its centre',
        );
        for (const corner of CORNERS) {
          const cut = await waitForNodePixel(
            harness,
            TOKENS_FIXTURE.rectangle,
            corner,
            (pixel) =>
              channelDistance(pixel, background) <= PIXEL_DISTANCE_THRESHOLD,
            `corner ${JSON.stringify(corner)} to be rounded away`,
          );
          expectSamePixel(
            cut,
            background,
            `corner ${JSON.stringify(corner)} must be cut away by the bound radius`,
          );
        }
      });
    });

    it('TOK-TARGET-007 — a dimension Token sent to the top-left corner binds only that corner', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.cornerTopLeft, [
          'Border radius',
          'Top Left',
        ]);

        await expectBoundAlone(
          harness,
          'cornerRadius:topLeft',
          TOKENS.cornerTopLeft,
          RECTANGLE_WITNESS,
        );
        expect(await readTokenBinding(harness, 'cornerRadius:topRight')).not.toBe(
          TOKENS.cornerTopLeft.path,
        );
      });
    });

    it('TOK-TARGET-008 — a dimension Token sent to the top-right corner binds only that corner', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.cornerTopRight, [
          'Border radius',
          'Top Right',
        ]);

        await expectBoundAlone(
          harness,
          'cornerRadius:topRight',
          TOKENS.cornerTopRight,
          RECTANGLE_WITNESS,
        );
        expect(await readTokenBinding(harness, 'cornerRadius:topLeft')).toBe(
          TOKENS.cornerTopLeft.path,
        );
      });
    });

    it('TOK-TARGET-009 — a dimension Token sent to the bottom-right corner binds only that corner', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.cornerBottomRight, [
          'Border radius',
          'Bottom Right',
        ]);

        await expectBoundAlone(
          harness,
          'cornerRadius:bottomRight',
          TOKENS.cornerBottomRight,
          RECTANGLE_WITNESS,
        );
        expect(
          await readTokenBinding(harness, 'cornerRadius:bottomLeft'),
        ).not.toBe(TOKENS.cornerBottomRight.path);
      });
    });

    it('TOK-TARGET-010 — a dimension Token sent to the bottom-left corner binds only that corner', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.cornerBottomLeft, [
          'Border radius',
          'Bottom Left',
        ]);

        await expectBoundAlone(
          harness,
          'cornerRadius:bottomLeft',
          TOKENS.cornerBottomLeft,
          RECTANGLE_WITNESS,
        );
        expect(
          await readTokenBinding(harness, 'cornerRadius:bottomRight'),
        ).toBe(TOKENS.cornerBottomRight.path);
      });
    });

    it('TOK-TARGET-011 — a dimension Token sent to Sizing → Width binds the width', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.geometryWidth, [
          'Sizing',
          'Width',
        ]);

        await waitForTokenBinding(harness, 'Width', TOKENS.geometryWidth.path);
        await (
          await harness.editor.property('Width')
        ).waitForValue(TOKENS.geometryWidth.value);
        expect(await readTokenBinding(harness, 'Height')).toBe(UNBOUND);
        expect(await readTokenBinding(harness, RECTANGLE_WITNESS)).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-012 — a dimension Token sent to Sizing → Height binds the height', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.geometryHeight, [
          'Sizing',
          'Height',
        ]);

        await waitForTokenBinding(
          harness,
          'Height',
          TOKENS.geometryHeight.path,
        );
        await (
          await harness.editor.property('Height')
        ).waitForValue(TOKENS.geometryHeight.value);
        expect(await readTokenBinding(harness, 'Width')).toBe(
          TOKENS.geometryWidth.path,
        );
        expect(await readTokenBinding(harness, RECTANGLE_WITNESS)).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-013 — a dimension Token sent to X binds the horizontal position', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.geometryX, ['X']);

        await waitForTokenBinding(harness, 'X', TOKENS.geometryX.path);
        await (
          await harness.editor.property('X')
        ).waitForValue(TOKENS.geometryX.value);
        expect(await readTokenBinding(harness, 'Y')).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-014 — a dimension Token sent to Y binds the vertical position', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.geometryY, ['Y']);

        await waitForTokenBinding(harness, 'Y', TOKENS.geometryY.path);
        await (
          await harness.editor.property('Y')
        ).waitForValue(TOKENS.geometryY.value);
        expect(await readTokenBinding(harness, 'X')).toBe(
          TOKENS.geometryX.path,
        );
      });
    });

    it('TOK-TARGET-015 — a number Token sent to Rotation turns the rectangle', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, TOKENS.geometryRotation, [
          'Rotation',
        ]);

        await waitForTokenBinding(
          harness,
          'Rotation',
          TOKENS.geometryRotation.path,
        );
        await (
          await harness.editor.property('Rotation')
        ).waitForValue(TOKENS.geometryRotation.value);
        expect(await readTokenBinding(harness, RECTANGLE_WITNESS)).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-016 — a number Token sent to the layer opacity binds the layer, not a fill', async () => {
      await runTokensCase(async (harness) => {
        await selectNode(harness, RECTANGLE);
        // Appearance is a collapsed section; its opacity is only on screen once
        // a designer opens it.
        await (await harness.editor.property('Appearance')).click();
        await applyTokenFromMenu(harness, TOKENS.appearanceOpacity.path, [
          'Opacity',
        ]);

        await expectBoundAlone(
          harness,
          'appearance:opacity',
          TOKENS.appearanceOpacity,
          RECTANGLE_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Fill 1 opacity')).toBe(
          TOKENS.fillOpacity.path,
        );
      });
    });
  });

  describe('an auto-layout frame', () => {
    /**
     * Auto-layout is read in the properties panel and never on the canvas —
     * its rendering is out of this ticket's scope. The four paddings are shown
     * side by side only once a designer asks for them, so this opens that once
     * for the whole group.
     */
    before(async () => {
      await runTokensCase(async (harness) => {
        await selectNode(harness, AUTO_FRAME);
        await (await harness.editor.property('Per-side padding')).click();
        await harness.editor.property('Token binding: layout:paddingTop');
      });
    });

    it('TOK-TARGET-017 — a dimension Token sent to Spacing → Gap binds the gap', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, TOKENS.layoutGap, [
          'Spacing',
          'Gap',
        ]);

        await waitForTokenBinding(harness, 'Gap', TOKENS.layoutGap.path);
        await (
          await harness.editor.property('Gap')
        ).waitForValue(TOKENS.layoutGap.value);
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-018 — a dimension Token sent to Spacing → Top binds the top padding', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, TOKENS.paddingTop, [
          'Spacing',
          'Top',
        ]);

        await expectBoundAlone(
          harness,
          'layout:paddingTop',
          TOKENS.paddingTop,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'layout:paddingBottom')).not.toBe(
          TOKENS.paddingTop.path,
        );
      });
    });

    it('TOK-TARGET-019 — a dimension Token sent to Spacing → Right binds the right padding', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, TOKENS.paddingRight, [
          'Spacing',
          'Right',
        ]);

        await expectBoundAlone(
          harness,
          'layout:paddingRight',
          TOKENS.paddingRight,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'layout:paddingLeft')).not.toBe(
          TOKENS.paddingRight.path,
        );
      });
    });

    it('TOK-TARGET-020 — a dimension Token sent to Spacing → Bottom binds the bottom padding', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, TOKENS.paddingBottom, [
          'Spacing',
          'Bottom',
        ]);

        await expectBoundAlone(
          harness,
          'layout:paddingBottom',
          TOKENS.paddingBottom,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'layout:paddingTop')).toBe(
          TOKENS.paddingTop.path,
        );
      });
    });

    it('TOK-TARGET-021 — a dimension Token sent to Spacing → Left binds the left padding', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, TOKENS.paddingLeft, [
          'Spacing',
          'Left',
        ]);

        await expectBoundAlone(
          harness,
          'layout:paddingLeft',
          TOKENS.paddingLeft,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'layout:paddingRight')).toBe(
          TOKENS.paddingRight.path,
        );
      });
    });
  });

  describe('a child of an auto-layout frame', () => {
    it('TOK-TARGET-022 — a dimension Token sent to Minimum Width clamps the child alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_ITEM_A, TOKENS.layoutMinWidth, [
          'Minimum Width',
        ]);

        await (
          await harness.editor.property('Min width')
        ).waitForValue(TOKENS.layoutMinWidth.value);
        expect(await readPropertyValue(harness, 'Max width')).not.toBe(
          TOKENS.layoutMinWidth.value,
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-023 — a dimension Token sent to Maximum Width clamps the child alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_ITEM_A, TOKENS.layoutMaxWidth, [
          'Maximum Width',
        ]);

        await (
          await harness.editor.property('Max width')
        ).waitForValue(TOKENS.layoutMaxWidth.value);
        expect(await readPropertyValue(harness, 'Min width')).toBe(
          TOKENS.layoutMinWidth.value,
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-024 — a dimension Token sent to Minimum Height clamps the child alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_ITEM_A, TOKENS.layoutMinHeight, [
          'Minimum Height',
        ]);

        await (
          await harness.editor.property('Min height')
        ).waitForValue(TOKENS.layoutMinHeight.value);
        expect(await readPropertyValue(harness, 'Max height')).not.toBe(
          TOKENS.layoutMinHeight.value,
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-025 — a dimension Token sent to Maximum Height clamps the child alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_ITEM_A, TOKENS.layoutMaxHeight, [
          'Maximum Height',
        ]);

        await (
          await harness.editor.property('Max height')
        ).waitForValue(TOKENS.layoutMaxHeight.value);
        expect(await readPropertyValue(harness, 'Min height')).toBe(
          TOKENS.layoutMinHeight.value,
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });
  });

  describe('a text layer', () => {
    /**
     * Decoration, case and paragraph spacing live behind the Text section's
     * advanced options, so a designer opens them once and then works.
     */
    before(async () => {
      await runTokensCase(async (harness) => {
        await selectNode(harness, TEXT);
        await (
          await harness.editor.property('Show advanced text options')
        ).click();
        await harness.editor.property('Token binding: Text case');
      });
    });

    it('TOK-TARGET-026 — a dimension Token sent to Font Size binds the size', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textFontSize, ['Font Size']);

        await waitForTokenBinding(harness, 'Size', TOKENS.textFontSize.path);
        await (
          await harness.editor.property('Size')
        ).waitForValue(TOKENS.textFontSize.value);
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-027 — a dimension Token sent to Line Height binds the line height', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textLineHeight, [
          'Line Height',
        ]);

        await expectBoundAlone(
          harness,
          'Line height',
          TOKENS.textLineHeight,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Letter spacing')).not.toBe(
          TOKENS.textLineHeight.path,
        );
      });
    });

    it('TOK-TARGET-028 — a dimension Token sent to Letter Spacing binds the tracking', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textLetterSpacing, [
          'Letter Spacing',
        ]);

        await expectBoundAlone(
          harness,
          'Letter spacing',
          TOKENS.textLetterSpacing,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Line height')).toBe(
          TOKENS.textLineHeight.path,
        );
      });
    });

    it('TOK-TARGET-029 — a dimension Token sent to Paragraph Spacing binds the paragraph gap', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textParagraphSpacing, [
          'Paragraph Spacing',
        ]);

        await expectBoundAlone(
          harness,
          'Paragraph spacing',
          TOKENS.textParagraphSpacing,
          GEOMETRY_WITNESS,
        );
      });
    });

    it('TOK-TARGET-030 — a dimension Token sent to Paragraph Indent leaves every other text field alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textParagraphIndent, [
          'Paragraph Indent',
        ]);

        // The product exposes no paragraph-indent control, so the indent itself
        // cannot be read back. What CAN be read is that choosing it disturbed
        // nothing else: the neighbouring text bindings still hold their own
        // Tokens and the layer's width is still unbound.
        expect(await readTokenBinding(harness, 'Paragraph spacing')).toBe(
          TOKENS.textParagraphSpacing.path,
        );
        expect(await readTokenBinding(harness, 'Size')).toBe(
          TOKENS.textFontSize.path,
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-031 — a number Token sent to Font Weight binds the weight', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textFontWeight, [
          'Font Weight',
        ]);

        await expectBoundAlone(
          harness,
          'Font weight',
          TOKENS.textFontWeight,
          GEOMETRY_WITNESS,
        );
      });
    });

    it('TOK-TARGET-032 — a font-family Token sent to Font Family binds the family', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textFontFamily, [
          'Font Family',
        ]);

        await expectBoundAlone(
          harness,
          'Font family',
          TOKENS.textFontFamily,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Font weight')).toBe(
          TOKENS.textFontWeight.path,
        );
      });
    });

    it('TOK-TARGET-033 — a text-case Token sent to Text Case binds the casing', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textTextCase, ['Text Case']);

        await expectBoundAlone(
          harness,
          'Text case',
          TOKENS.textTextCase,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Text decoration')).not.toBe(
          TOKENS.textTextCase.path,
        );
      });
    });

    it('TOK-TARGET-034 — a text-decoration Token sent to Text Decoration binds the decoration', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TOKENS.textTextDecoration, [
          'Text Decoration',
        ]);

        await expectBoundAlone(
          harness,
          'Text decoration',
          TOKENS.textTextDecoration,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Text case')).toBe(
          TOKENS.textTextCase.path,
        );
      });
    });
  });

  describe('a layer with a shadow', () => {
    /** A shadow's own fields are only on screen once its row is expanded. */
    before(async () => {
      await runTokensCase(async (harness) => {
        await selectNode(harness, SHADOWED);
        await (await harness.editor.property('Effect 1 details')).click();
        await harness.editor.property('Token binding: Effect 1 spread');
      });
    });

    it('TOK-TARGET-035 — a dimension Token sent to the shadow blur binds the blur', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, TOKENS.effectRadius, [
          'Background blur',
        ]);

        await expectBoundAlone(
          harness,
          'Effect 1 radius',
          TOKENS.effectRadius,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Effect 1 spread')).not.toBe(
          TOKENS.effectRadius.path,
        );
      });
    });

    it('TOK-TARGET-036 — a dimension Token sent to Shadow Spread binds the spread', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, TOKENS.effectSpread, [
          'Shadow Spread',
        ]);

        await expectBoundAlone(
          harness,
          'Effect 1 spread',
          TOKENS.effectSpread,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Effect 1 radius')).toBe(
          TOKENS.effectRadius.path,
        );
      });
    });

    it('TOK-TARGET-037 — a dimension Token sent to Shadow Offset X binds the horizontal offset', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, TOKENS.effectOffsetX, [
          'Shadow Offset X',
        ]);

        await expectBoundAlone(
          harness,
          'Effect 1 offset x',
          TOKENS.effectOffsetX,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Effect 1 offset y')).not.toBe(
          TOKENS.effectOffsetX.path,
        );
      });
    });

    it('TOK-TARGET-038 — a dimension Token sent to Shadow Offset Y binds the vertical offset', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, TOKENS.effectOffsetY, [
          'Shadow Offset Y',
        ]);

        await expectBoundAlone(
          harness,
          'Effect 1 offset y',
          TOKENS.effectOffsetY,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Effect 1 offset x')).toBe(
          TOKENS.effectOffsetX.path,
        );
      });
    });

    it('TOK-TARGET-039 — a colour Token sent to Shadow Color colours the shadow', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, TOKENS.effectColor, [
          'Shadow Color',
        ]);

        await (
          await harness.editor.property('Effect 1 color')
        ).waitForValue(TOKENS.effectColor.value.toLowerCase());
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });
  });
});
