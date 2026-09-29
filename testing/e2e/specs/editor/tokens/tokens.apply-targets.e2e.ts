import { expect } from '@wdio/globals';

import type { LayerPath } from '../../../harness/editor/layers.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
  type CanvasSamplePoint,
} from '../../../harness/editor/visual/canvasPixels.ts';
import type { Harness } from '../../../harness/index.ts';
import {
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_CASES,
  UNBOUND,
  applyTokenFromMenu,
  canvasPixelBelowRectangle,
  expectNoTokenBinding,
  libraryNumberText,
  librarySwatch,
  libraryTokenOfType,
  prepareTokensLibrary,
  readPropertyValue,
  readTokenApplyOffer,
  readTokenBinding,
  rectangleComposite,
  runTokensCase,
  selectElsewhere,
  selectNode,
  solidPixel,
  waitForTokenBinding,
  type TokenApplyPath,
} from './_tokensTestKit.ts';

/**
 * Every apply target a designer can ADDRESS BY NAME, addressed by name.
 *
 * The right-click "Apply to…" menu is the gesture that says WHICH property a
 * Token lands on, so it is the gesture that owns target coverage: all 39
 * targets the menu can OFFER, each chosen once, each with a Token whose TYPE
 * reaches it. Left-click asks a narrower question — "is the DEFAULT for this
 * type the right one" — and is answered by `tokens.apply-defaults`.
 *
 * The COMPOSITE targets — `text.typography`, `effect.boxShadow`, `border.all` —
 * and `border.width` are deliberately absent. The menu is built from the
 * targets a node exposes, which are the atomic ones; a composite Token travels
 * the left-click road instead, and `tokens.apply-defaults` is where it is
 * proved. Their absence here is a different lane, not a gap.
 *
 * ONE prepared scene and ONE seeded library for the whole file. That is not
 * only cheaper: no two cases touch the same target, so the 39 bindings COEXIST
 * on five nodes by the end, which is itself part of what this proves.
 *
 * ## The Tokens come from the library, and so does WHICH type reaches a target
 *
 * The menu's LABEL for a target depends on the Token's type — a single stroke
 * width is `Stroke width` under the dimension umbrella and `Stroke Width` in a
 * narrow type's flat list — so each case below names both, and the type it
 * names is the one that reaches the target most plainly.
 *
 * The library holds ONE Token per type, so several cases necessarily share one.
 * Where two neighbouring targets would otherwise be driven by the same Token,
 * the second reaches for the OTHER umbrella (`number` where the first used
 * `dimension`, `sizing` where it used `dimension`), so that "the neighbour still
 * holds its own Token" stays a real reading rather than a tautology. The two
 * places where no second type exists — a shadow's blur beside its spread — say
 * so in a comment and settle for "still bound".
 *
 * ## Every case is DIFFERENTIAL
 *
 * Asserting only that the chosen property became bound would pass just as
 * happily if the app had bound everything, so each case also names a target on
 * the same node that this file never applies anything to and requires it to
 * still read `unbound`. Where a target has a near neighbour that would be the
 * plausible mistake — the second fill, the opposite corner — the neighbour is
 * named too.
 *
 * The oracle is the PIXEL wherever the change is visible: the panel says a
 * binding exists, the canvas says the scene was really redrawn. Auto-layout is
 * the deliberate exception and is read in the properties panel only.
 *
 * A case that probes a node's EDGE reads the panel first and then moves the
 * selection elsewhere (`selectElsewhere`), because the editor draws its
 * outline and its handles over exactly the band a stroke or a corner lives in.
 * A node's interior needs no such thing, so the fill cases sample while the
 * node is still selected.
 */

// ── The seeded Tokens this file sends, by the type that reaches a target ─────

/** Three distinct colours, so the three paint targets never share one. */
const COLOUR_FILL = TOKENS_LIBRARY_CASES.folderMember;
const COLOUR_STROKE = TOKENS_LIBRARY_CASES.folderSibling;
const COLOUR_SHADOW = TOKENS_LIBRARY_CASES.reference;

/** The two umbrellas. Every length target is reachable through one or the other. */
const LENGTH = libraryTokenOfType('dimension').path;
const COUNT = libraryTokenOfType('number').path;

/** The narrow types, each alone on the target it is named for. */
const RATIO = libraryTokenOfType('opacity').path;
const STROKE_THICKNESS = libraryTokenOfType('strokeWidth').path;
const BOUND_SIZE = libraryTokenOfType('sizing').path;
const TYPE_SIZE = libraryTokenOfType('fontSize').path;
const TRACKING = libraryTokenOfType('letterSpacing').path;
const WEIGHT = libraryTokenOfType('fontWeight').path;
const FAMILY = libraryTokenOfType('fontFamily').path;
const CASING = libraryTokenOfType('textCase').path;
const DECORATION = libraryTokenOfType('textDecoration').path;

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
 * Inside the Rectangle's stroke band once the stroke is 12 units wide and
 * centred on the outline, so the sample reads the stroke rather than the seam
 * between the stroke and whatever is on either side of it.
 */
const STROKE_BAND: CanvasSamplePoint = { x: 0.5, y: 0.02 };

/**
 * Each of the Rectangle's four corners, close enough to the box's corner that
 * the seeded dimension Token's 48-unit radius cuts every one of them away —
 * and far enough out that the 12-unit stroke following the new arc does not
 * reach them either.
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

// ── One case, said once ─────────────────────────────────────────────────────

/** Choose the node, then send the Token to the named target through the menu. */
async function applyToTarget(
  harness: Harness,
  node: LayerPath,
  tokenPath: string,
  target: TokenApplyPath,
): Promise<void> {
  await selectNode(harness, node);
  await applyTokenFromMenu(harness, tokenPath, target);
}

/**
 * The chosen property carries this Token, and the node's untouched witness
 * still carries nothing.
 */
async function expectBoundAlone(
  harness: Harness,
  field: string,
  tokenPath: string,
  witness: string,
): Promise<void> {
  await waitForTokenBinding(harness, field, tokenPath);
  expect(await readTokenBinding(harness, witness)).toBe(UNBOUND);
}

/** Whether an offer reaches one target, at the top level or inside a group. */
function offersLeaf(offer: readonly TokenApplyPath[], target: string): boolean {
  return offer.some((path) => path[path.length - 1] === target);
}

describe('editor tokens apply targets', () => {
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
    });
  });

  describe('a rectangle', () => {
    it('TOK-TARGET-001 — a colour Token sent to the first fill paints that fill', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, COLOUR_FILL, ['Fill 1']);

        await waitForTokenBinding(harness, 'Fill 1 color', COLOUR_FILL);
        expect(await readPropertyValue(harness, 'Fill 1 color')).toBe(
          librarySwatch(COLOUR_FILL),
        );
        // The rectangle's second fill is a 20% white tint over the first, so
        // what the canvas shows is the Token seen through it.
        const tinted = rectangleComposite(librarySwatch(COLOUR_FILL));
        expectSamePixel(
          await harness.editor.canvas.waitForNodePixel(
            TOKENS_FIXTURE.rectangle,
            tinted,
            { at: NODE_CENTRE, tolerance: PIXEL_DISTANCE_THRESHOLD },
          ),
          tinted,
          'the first fill must render the Token colour under the white tint',
        );
        // The tint itself was not touched.
        expect(await readPropertyValue(harness, 'Fill 2 color')).toBe(
          '#ffffff',
        );
      });
    });

    it('TOK-TARGET-002 — an opacity Token sent to the first fill opacity binds that fill alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, RATIO, ['Fill 1 Opacity']);

        await expectBoundAlone(
          harness,
          'Fill 1 opacity',
          RATIO,
          RECTANGLE_WITNESS,
        );
      });
    });

    it('TOK-TARGET-003 — a stroke-width Token sent to the stroke width binds the stroke width', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, STROKE_THICKNESS, [
          'Stroke Width',
        ]);

        await expectBoundAlone(
          harness,
          'Stroke 1 width',
          STROKE_THICKNESS,
          RECTANGLE_WITNESS,
        );
        await (
          await harness.editor.property('Stroke 1 width')
        ).waitForValue(libraryNumberText(STROKE_THICKNESS));
      });
    });

    it('TOK-TARGET-004 — a colour Token sent to the stroke paints the outline and leaves the fill alone', async () => {
      await runTokensCase(async (harness) => {
        const filled = await harness.editor.canvas.nodePixel(
          TOKENS_FIXTURE.rectangle,
          { at: NODE_CENTRE },
        );

        await applyToTarget(harness, RECTANGLE, COLOUR_STROKE, ['Stroke']);

        await waitForTokenBinding(harness, 'Stroke 1 color', COLOUR_STROKE);
        expect(await readPropertyValue(harness, 'Stroke 1 color')).toBe(
          librarySwatch(COLOUR_STROKE),
        );
        // The panel has said its piece, so the chrome can move off — and it
        // must, because the stroke and the selection outline are drawn along
        // the same edge and the outline is on top.
        await selectElsewhere(harness);
        const stroked = solidPixel(librarySwatch(COLOUR_STROKE));
        expectSamePixel(
          await harness.editor.canvas.waitForNodePixel(
            TOKENS_FIXTURE.rectangle,
            stroked,
            { at: STROKE_BAND, tolerance: PIXEL_DISTANCE_THRESHOLD },
          ),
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

    it('TOK-TARGET-005 — an opacity Token sent to the stroke opacity binds the stroke opacity', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, RATIO, ['Stroke Opacity']);

        await expectBoundAlone(
          harness,
          'Stroke 1 opacity',
          RATIO,
          RECTANGLE_WITNESS,
        );
      });
    });

    it('TOK-TARGET-006 — a dimension Token sent to every corner rounds all four of them', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, LENGTH, [
          'Border radius',
          'All',
        ]);

        await expectBoundAlone(
          harness,
          'Corner radius',
          LENGTH,
          RECTANGLE_WITNESS,
        );

        // A corner handle sits on every corner this case is about to look at,
        // so the chrome moves off before the canvas is read.
        await selectElsewhere(harness);
        const background = await canvasPixelBelowRectangle(harness);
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
          const cut = await harness.editor.canvas.waitForNodePixel(
            TOKENS_FIXTURE.rectangle,
            background,
            { at: corner, tolerance: PIXEL_DISTANCE_THRESHOLD },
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
        await applyToTarget(harness, RECTANGLE, LENGTH, [
          'Border radius',
          'Top Left',
        ]);

        await expectBoundAlone(
          harness,
          'Corner radius top left',
          LENGTH,
          RECTANGLE_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Corner radius top right')).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-008 — a number Token sent to the top-right corner binds only that corner', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, COUNT, [
          'Border radius',
          'Top Right',
        ]);

        await expectBoundAlone(
          harness,
          'Corner radius top right',
          COUNT,
          RECTANGLE_WITNESS,
        );
        // The neighbour still names the OTHER umbrella's Token, so this reads
        // "the top-left corner was left alone" rather than merely "something is
        // still bound there".
        expect(await readTokenBinding(harness, 'Corner radius top left')).toBe(
          LENGTH,
        );
      });
    });

    it('TOK-TARGET-009 — a dimension Token sent to the bottom-right corner binds only that corner', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, LENGTH, [
          'Border radius',
          'Bottom Right',
        ]);

        await expectBoundAlone(
          harness,
          'Corner radius bottom right',
          LENGTH,
          RECTANGLE_WITNESS,
        );
        expect(
          await readTokenBinding(harness, 'Corner radius bottom left'),
        ).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-010 — a number Token sent to the bottom-left corner binds only that corner', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, COUNT, [
          'Border radius',
          'Bottom Left',
        ]);

        await expectBoundAlone(
          harness,
          'Corner radius bottom left',
          COUNT,
          RECTANGLE_WITNESS,
        );
        expect(
          await readTokenBinding(harness, 'Corner radius bottom right'),
        ).toBe(LENGTH);
      });
    });

    it('TOK-TARGET-011 — a dimension Token sent to Sizing → Width binds the width', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, LENGTH, ['Sizing', 'Width']);

        await waitForTokenBinding(harness, 'Width', LENGTH);
        await (
          await harness.editor.property('Width')
        ).waitForValue(libraryNumberText(LENGTH));
        expect(await readTokenBinding(harness, 'Height')).toBe(UNBOUND);
        expect(await readTokenBinding(harness, RECTANGLE_WITNESS)).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-012 — a number Token sent to Sizing → Height binds the height', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, COUNT, ['Sizing', 'Height']);

        await waitForTokenBinding(harness, 'Height', COUNT);
        await (
          await harness.editor.property('Height')
        ).waitForValue(libraryNumberText(COUNT));
        expect(await readTokenBinding(harness, 'Width')).toBe(LENGTH);
        expect(await readTokenBinding(harness, RECTANGLE_WITNESS)).toBe(
          UNBOUND,
        );
      });
    });

    // Position is never a Token target (spec §5.1). These two cases hold that
    // boundary where it would otherwise be crossed: the two umbrella types that
    // DO reach every other length on the rectangle.
    it('TOK-TARGET-013 — a dimension Token offers no X, and X carries no Token binding', async () => {
      await runTokensCase(async (harness) => {
        await selectNode(harness, RECTANGLE);

        const offer = await readTokenApplyOffer(harness, LENGTH);
        expect(offersLeaf(offer, 'X')).toBe(false);
        // The umbrella still reaches the rectangle's own lengths, so the
        // absence above is about X rather than an empty menu.
        expect(offersLeaf(offer, 'Width')).toBe(true);
        await expectNoTokenBinding(harness, 'X');
      });
    });

    it('TOK-TARGET-014 — a number Token offers no Y, and Y carries no Token binding', async () => {
      await runTokensCase(async (harness) => {
        await selectNode(harness, RECTANGLE);

        const offer = await readTokenApplyOffer(harness, COUNT);
        expect(offersLeaf(offer, 'Y')).toBe(false);
        expect(offersLeaf(offer, 'Rotation')).toBe(true);
        await expectNoTokenBinding(harness, 'Y');
      });
    });

    it('TOK-TARGET-015 — a number Token sent to Rotation turns the rectangle', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, RECTANGLE, COUNT, ['Rotation']);

        await waitForTokenBinding(harness, 'Rotation', COUNT);
        await (
          await harness.editor.property('Rotation')
        ).waitForValue(libraryNumberText(COUNT));
        expect(await readTokenBinding(harness, RECTANGLE_WITNESS)).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-016 — an opacity Token sent to the layer opacity binds the layer, not a fill', async () => {
      await runTokensCase(async (harness) => {
        await selectNode(harness, RECTANGLE);
        // Appearance is a collapsed section; its opacity is only on screen once
        // a designer opens it.
        await (await harness.editor.property('Appearance')).click();
        await applyTokenFromMenu(harness, RATIO, ['Opacity']);

        await expectBoundAlone(harness, 'Opacity', RATIO, RECTANGLE_WITNESS);
        // The fill opacity is driven by the same seeded Token — the library
        // holds one `opacity` Token — so this says the earlier binding SURVIVED
        // rather than that the two are distinguishable.
        expect(await readTokenBinding(harness, 'Fill 1 opacity')).toBe(RATIO);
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
        await harness.editor.property('Token binding: Padding top');
      });
    });

    it('TOK-TARGET-017 — a dimension Token sent to Spacing → Gap binds the gap', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, LENGTH, ['Spacing', 'Gap']);

        await waitForTokenBinding(harness, 'Gap', LENGTH);
        await (
          await harness.editor.property('Gap')
        ).waitForValue(libraryNumberText(LENGTH));
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-018 — a dimension Token sent to Spacing → Top binds the top padding', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, LENGTH, ['Spacing', 'Top']);

        await expectBoundAlone(
          harness,
          'Padding top',
          LENGTH,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Padding bottom')).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-019 — a number Token sent to Spacing → Right binds the right padding', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, COUNT, ['Spacing', 'Right']);

        await expectBoundAlone(
          harness,
          'Padding right',
          COUNT,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Padding left')).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-020 — a number Token sent to Spacing → Bottom binds the bottom padding', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, COUNT, ['Spacing', 'Bottom']);

        await expectBoundAlone(
          harness,
          'Padding bottom',
          COUNT,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Padding top')).toBe(LENGTH);
      });
    });

    it('TOK-TARGET-021 — a dimension Token sent to Spacing → Left binds the left padding', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_FRAME, LENGTH, ['Spacing', 'Left']);

        await expectBoundAlone(
          harness,
          'Padding left',
          LENGTH,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Padding right')).toBe(COUNT);
      });
    });
  });

  describe('a child of an auto-layout frame', () => {
    it('TOK-TARGET-022 — a dimension Token sent to Minimum Width clamps the child alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_ITEM_A, LENGTH, ['Minimum Width']);

        await (
          await harness.editor.property('Min width')
        ).waitForValue(libraryNumberText(LENGTH));
        expect(await readPropertyValue(harness, 'Max width')).not.toBe(
          libraryNumberText(LENGTH),
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-023 — a sizing Token sent to Maximum Width clamps the child alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_ITEM_A, BOUND_SIZE, [
          'Maximum Width',
        ]);

        await (
          await harness.editor.property('Max width')
        ).waitForValue(libraryNumberText(BOUND_SIZE));
        expect(await readPropertyValue(harness, 'Min width')).toBe(
          libraryNumberText(LENGTH),
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-024 — a dimension Token sent to Minimum Height clamps the child alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_ITEM_A, LENGTH, ['Minimum Height']);

        await (
          await harness.editor.property('Min height')
        ).waitForValue(libraryNumberText(LENGTH));
        expect(await readPropertyValue(harness, 'Max height')).not.toBe(
          libraryNumberText(LENGTH),
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-025 — a sizing Token sent to Maximum Height clamps the child alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, AUTO_ITEM_A, BOUND_SIZE, [
          'Maximum Height',
        ]);

        await (
          await harness.editor.property('Max height')
        ).waitForValue(libraryNumberText(BOUND_SIZE));
        expect(await readPropertyValue(harness, 'Min height')).toBe(
          libraryNumberText(LENGTH),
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

    it('TOK-TARGET-026 — a font-size Token sent to Font Size binds the size', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TYPE_SIZE, ['Font Size']);

        await waitForTokenBinding(harness, 'Size', TYPE_SIZE);
        await (
          await harness.editor.property('Size')
        ).waitForValue(libraryNumberText(TYPE_SIZE));
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-027 — a dimension Token sent to Line Height binds the line height', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, LENGTH, ['Line Height']);

        await expectBoundAlone(
          harness,
          'Line height',
          LENGTH,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Letter spacing')).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-028 — a letter-spacing Token sent to Letter Spacing binds the tracking', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, TRACKING, ['Letter Spacing']);

        await expectBoundAlone(
          harness,
          'Letter spacing',
          TRACKING,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Line height')).toBe(LENGTH);
      });
    });

    it('TOK-TARGET-029 — a dimension Token sent to Paragraph Spacing binds the paragraph gap', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, LENGTH, ['Paragraph Spacing']);

        await expectBoundAlone(
          harness,
          'Paragraph spacing',
          LENGTH,
          GEOMETRY_WITNESS,
        );
      });
    });

    it('TOK-TARGET-030 — a dimension Token sent to Paragraph Indent leaves every other text field alone', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, LENGTH, ['Paragraph Indent']);

        // The product exposes no paragraph-indent control, so the indent itself
        // cannot be read back. What CAN be read is that choosing it disturbed
        // nothing else: the two neighbouring text bindings still hold Tokens of
        // their own — different Tokens from the one just sent — and the layer's
        // width is still unbound.
        expect(await readTokenBinding(harness, 'Size')).toBe(TYPE_SIZE);
        expect(await readTokenBinding(harness, 'Letter spacing')).toBe(
          TRACKING,
        );
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });

    it('TOK-TARGET-031 — a font-weight Token sent to Font Weight binds the weight', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, WEIGHT, ['Font Weight']);

        await expectBoundAlone(
          harness,
          'Font weight',
          WEIGHT,
          GEOMETRY_WITNESS,
        );
        await (
          await harness.editor.property('Font weight')
        ).waitForValue(libraryNumberText(WEIGHT));
      });
    });

    it('TOK-TARGET-032 — a font-family Token sent to Font Family binds the family', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, FAMILY, ['Font Family']);

        await expectBoundAlone(
          harness,
          'Font family',
          FAMILY,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Font weight')).toBe(WEIGHT);
      });
    });

    it('TOK-TARGET-033 — a text-case Token sent to Text Case binds the casing', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, CASING, ['Text Case']);

        await expectBoundAlone(harness, 'Text case', CASING, GEOMETRY_WITNESS);
        expect(await readTokenBinding(harness, 'Text decoration')).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-034 — a text-decoration Token sent to Text Decoration binds the decoration', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, TEXT, DECORATION, ['Text Decoration']);

        await expectBoundAlone(
          harness,
          'Text decoration',
          DECORATION,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Text case')).toBe(CASING);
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
        await applyToTarget(harness, SHADOWED, LENGTH, ['Background blur']);

        await expectBoundAlone(
          harness,
          'Effect 1 radius',
          LENGTH,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Effect 1 spread')).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-036 — a number Token sent to Shadow Spread binds the spread', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, COUNT, ['Shadow Spread']);

        await expectBoundAlone(
          harness,
          'Effect 1 spread',
          COUNT,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Effect 1 radius')).toBe(LENGTH);
      });
    });

    it('TOK-TARGET-037 — a dimension Token sent to Shadow Offset X binds the horizontal offset', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, LENGTH, ['Shadow Offset X']);

        await expectBoundAlone(
          harness,
          'Effect 1 offset x',
          LENGTH,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Effect 1 offset y')).toBe(
          UNBOUND,
        );
      });
    });

    it('TOK-TARGET-038 — a number Token sent to Shadow Offset Y binds the vertical offset', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, COUNT, ['Shadow Offset Y']);

        await expectBoundAlone(
          harness,
          'Effect 1 offset y',
          COUNT,
          GEOMETRY_WITNESS,
        );
        expect(await readTokenBinding(harness, 'Effect 1 offset x')).toBe(
          LENGTH,
        );
      });
    });

    it('TOK-TARGET-039 — a colour Token sent to Shadow Color colours the shadow', async () => {
      await runTokensCase(async (harness) => {
        await applyToTarget(harness, SHADOWED, COLOUR_SHADOW, ['Shadow Color']);

        await waitForTokenBinding(harness, 'Effect 1 color', COLOUR_SHADOW);
        await (
          await harness.editor.property('Effect 1 color')
        ).waitForValue(librarySwatch(COLOUR_SHADOW));
        expect(await readTokenBinding(harness, GEOMETRY_WITNESS)).toBe(UNBOUND);
      });
    });
  });
});
