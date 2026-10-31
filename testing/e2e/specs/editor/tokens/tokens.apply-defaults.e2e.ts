import { expect } from '@wdio/globals';

import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../harness/editor/visual/canvasPixels.ts';
import type { Harness } from '../../../harness/index.ts';
import {
  TOKENS_FIXTURE,
  UNBOUND,
  applyToken,
  canvasPixelBelowRectangle,
  expectNoTokenBinding,
  libraryNumberText,
  libraryPart,
  librarySwatch,
  libraryTokenOfType,
  prepareTokensLibrary,
  readPropertyValue,
  readTokenBinding,
  rectangleComposite,
  runTokensCase,
  selectElsewhere,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

/**
 * A plain LEFT click on a Token, with a selection, applies it to the DEFAULT
 * property for its type — one case per Token type, plus the one node shape
 * where the default cannot be honoured.
 *
 * This is a different contract from the right-click one. Right click names the
 * target, so it proves that every target is REACHABLE. Left click names
 * nothing, so it proves only one thing — that the choice the product makes on
 * the designer's behalf is the obvious one — and it is the only gesture that
 * can land on several properties at once.
 *
 * THE TABLE BELOW IS A PRODUCT ASSERTION, NOT A MIRROR OF THE CODE. It is
 * transcribed from the ticket, and where today's product disagrees the case is
 * meant to FAIL and be decided, not to be edited into agreement.
 *
 * | type           | expected default                          |
 * | -------------- | ----------------------------------------- |
 * | color          | `fill.paint` of the FIRST fill            |
 * | sizing         | `geometry.width` AND `geometry.height`    |
 * | spacing        | `layout.gap`                              |
 * | borderRadius   | `cornerRadius.all`                        |
 * | strokeWidth    | `stroke.width` of EVERY stroke            |
 * | opacity        | `appearance.opacity`                      |
 * | number         | `geometry.width`                          |
 * | dimension      | `geometry.width`                          |
 * | fontSize       | `text.fontSize`                           |
 * | letterSpacing  | `text.letterSpacing`                      |
 * | fontFamily     | `text.fontFamily`                         |
 * | fontWeight     | `text.fontWeight`                         |
 * | textCase       | `text.textCase`                           |
 * | textDecoration | `text.textDecoration`                     |
 * | typography     | `text.typography`                         |
 * | effect         | `effect.all`                              |
 * | stroke         | `border.all`                              |
 *
 * Every case is DIFFERENTIAL: the expected property reads bound, and a
 * plausible WRONG property on the same node still reads `unbound`. Without the
 * second half a product that bound everything it could would pass every case
 * here.
 *
 * ONE TOKEN OF EACH TYPE IS SEEDED, and every expected value below comes from
 * that library rather than from a constant this file invents. Writing the
 * seventeen through the modal first — which is what this file used to do — put
 * a spec about APPLYING at the mercy of AUTHORING: when the loop broke, it broke
 * in `before()` and said nothing about defaults. `tokens.authoring` owns that
 * contract now, and it is the only file that pays for it.
 */

// ── The seeded Tokens, one per type ─────────────────────────────────────────

const COLOUR = libraryTokenOfType('color').path;
const NUMBER = libraryTokenOfType('number').path;
const DIMENSION = libraryTokenOfType('dimension').path;
const OPACITY = libraryTokenOfType('opacity').path;
const SIZING = libraryTokenOfType('sizing').path;
const SPACING = libraryTokenOfType('spacing').path;
const BORDER_RADIUS = libraryTokenOfType('borderRadius').path;
const STROKE_WIDTH = libraryTokenOfType('strokeWidth').path;
const FONT_SIZE_TOKEN = libraryTokenOfType('fontSize').path;
const LETTER_SPACING_TOKEN = libraryTokenOfType('letterSpacing').path;
const FONT_FAMILY_TOKEN = libraryTokenOfType('fontFamily').path;
const FONT_WEIGHT_TOKEN = libraryTokenOfType('fontWeight').path;
const TEXT_CASE_TOKEN = libraryTokenOfType('textCase').path;
const TEXT_DECORATION_TOKEN = libraryTokenOfType('textDecoration').path;
const TYPOGRAPHY = libraryTokenOfType('typography').path;
const EFFECT = libraryTokenOfType('effect').path;
const STROKE = libraryTokenOfType('stroke').path;

/**
 * A composite's colour part is authored with eight digits so the Token can
 * carry an alpha; the inspector's swatch reports six, because `rgbaToHex` drops
 * it. Same slice `librarySwatch` makes for a scalar colour Token.
 */
function partSwatch(path: string, key: string): string {
  return libraryPart(path, key).slice(0, 7);
}

// ── Property controls these cases read ──────────────────────────────────────

const WIDTH = 'Width';
const HEIGHT = 'Height';
const POSITION_X = 'X';
const POSITION_Y = 'Y';
const CORNER_RADIUS = 'Corner radius';
const GAP = 'Gap';
const FILL_1_COLOR = 'Fill 1 color';
const FILL_2_COLOR = 'Fill 2 color';
const FILL_1_OPACITY = 'Fill 1 opacity';
const STROKE_1_COLOR = 'Stroke 1 color';
const STROKE_1_WIDTH = 'Stroke 1 width';
const STROKE_2_WIDTH = 'Stroke 2 width';
const STROKE_1_OPACITY = 'Stroke 1 opacity';
const STROKE_2_OPACITY = 'Stroke 2 opacity';
const EFFECT_1_COLOR = 'Effect 1 color';
const EFFECT_1_RADIUS = 'Effect 1 radius';
const EFFECT_1_SPREAD = 'Effect 1 spread';
const EFFECT_1_OFFSET_X = 'Effect 1 offset x';
const EFFECT_1_OFFSET_Y = 'Effect 1 offset y';
const FONT_SIZE = 'Size';
const LINE_HEIGHT = 'Line height';
const LETTER_SPACING = 'Letter spacing';
const FONT_FAMILY = 'Font family';
const FONT_WEIGHT = 'Font weight';
const TEXT_CASE = 'Text case';
const TEXT_DECORATION = 'Text decoration';

/**
 * The whole-node opacity field carries no accessible name of its own — its
 * label is an icon — so the binding readout falls back to the target's key.
 * It is the one property here that a designer can see but a test can only
 * address by an internal spelling; recorded as an accessibility gap rather
 * than worked around.
 */
// Named for the PROPERTY, not the internal key: the opacity field's label is a
// glyph, so it published no accessible name and its binding readout fell back to
// `appearance:opacity`. The product now names it, which is what a designer would
// have called it all along.
const NODE_OPACITY_BINDING_FIELD = 'Opacity';

const SHOW_ADVANCED_TEXT = 'Show advanced text options';
const HIDE_ADVANCED_TEXT = 'Hide advanced text options';

// ── Pixels ──────────────────────────────────────────────────────────────────

/**
 * `Rectangle` carries a second fill — 20% white — over the first, so what the
 * canvas shows is that first fill seen through the tint. Both constants below
 * are that composite: the fixture's own blue before a Token lands, and the
 * seeded Token's colour after.
 */
const RECTANGLE_FIRST_FILL = '#3366ff';
const RECTANGLE_COMPOSITE_BEFORE: CanvasPixel =
  rectangleComposite(RECTANGLE_FIRST_FILL);
const RECTANGLE_COMPOSITE_AFTER: CanvasPixel = rectangleComposite(
  librarySwatch(COLOUR),
);

/** Per-channel slack absorbing the renderer's own rounding, nothing more. */
const PIXEL_DISTANCE_THRESHOLD = 6;

/**
 * Where to look for a corner: 2% into the node's own box, which on the 190x130
 * `Rectangle` is under 4px from each edge. The seeded radius is 24, so a
 * rounded corner leaves that point OUTSIDE the shape while a square one keeps
 * it inside — the largest difference the probe can read.
 */
const CORNER_PROBE = { x: 0.02, y: 0.02 } as const;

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

// ── Assertions ──────────────────────────────────────────────────────────────

/** The property the Token was meant to land on now names it. */
async function expectBoundTo(
  harness: Harness,
  field: string,
  tokenPath: string,
): Promise<void> {
  await waitForTokenBinding(harness, field, tokenPath);
}

/**
 * A property the Token was NOT meant to touch is still unbound.
 *
 * Read immediately rather than waited on: by the time this runs the positive
 * half has already settled, so a wait here would only be a wait for something
 * that must never happen.
 */
async function expectStillUnbound(
  harness: Harness,
  field: string,
  because: string,
): Promise<void> {
  const actual = await readTokenBinding(harness, field);
  if (actual !== UNBOUND) {
    throw new Error(`${because}: ${field} is bound to ${actual}`);
  }
}

/**
 * The layer did not move, and could not have been made to: position is never a
 * Token target (spec §5.1), so X and Y publish no binding readout and keep the
 * value they had before the click.
 */
async function expectPositionUntouched(
  harness: Harness,
  field: string,
  before: string,
  because: string,
): Promise<void> {
  await expectNoTokenBinding(harness, field);
  const after = await readPropertyValue(harness, field);
  if (after !== before) {
    throw new Error(`${because}: ${field} moved from ${before} to ${after}`);
  }
}

// ── Panel affordances a case has to open ────────────────────────────────────

/**
 * Reveal an effect's parameters. Idempotent, because a details disclosure the
 * user already opened stays open.
 */
async function openEffectDetails(
  harness: Harness,
  position: number,
): Promise<void> {
  const item = harness.editor.appearance('effect').item(position);
  if (await item.hasControl('radius')) return;
  await (await item.control('details')).click();
  await item.waitForControl('radius');
}

/**
 * Show the advanced text options, which is where Case and Decoration live.
 *
 * Opened and closed inside the one case that needs them, so every case starts
 * from the same collapsed panel and no case depends on what its neighbour left
 * behind.
 */
async function showAdvancedTextOptions(harness: Harness): Promise<void> {
  await (await harness.editor.property(SHOW_ADVANCED_TEXT)).click();
}

async function hideAdvancedTextOptions(harness: Harness): Promise<void> {
  await (await harness.editor.property(HIDE_ADVANCED_TEXT)).click();
}

describe('editor tokens — a left click applies the default property', () => {
  /**
   * The scene and its Token library, once. The panel opens on the enabled Set
   * that holds all seventeen exemplars, so a case can click one straight away.
   */
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
    });
  });

  // ── Rectangle ─────────────────────────────────────────────────────────────

  it('TOK-DEF-001 — a colour Token paints the first fill and leaves the second fill and the stroke alone', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      const before = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );
      expectSamePixel(
        before,
        RECTANGLE_COMPOSITE_BEFORE,
        'the fixture rectangle must start as its authored blue under a 20% white fill',
      );

      await applyToken(harness, COLOUR);

      await expectBoundTo(harness, FILL_1_COLOR, COLOUR);
      await waitForPropertyValue(harness, FILL_1_COLOR, librarySwatch(COLOUR));
      expect(await readPropertyValue(harness, FILL_2_COLOR)).toBe('#ffffff');
      expect(await readPropertyValue(harness, STROKE_1_COLOR)).toBe('#000000');
      expectSamePixel(
        await harness.editor.canvas.waitForNodePixel(
          TOKENS_FIXTURE.rectangle,
          RECTANGLE_COMPOSITE_AFTER,
          { tolerance: PIXEL_DISTANCE_THRESHOLD },
        ),
        RECTANGLE_COMPOSITE_AFTER,
        'the canvas must show the Token colour composited under the 20% white fill',
      );
    });
  });

  it('TOK-DEF-002 — a border-radius Token rounds every corner at once', async () => {
    await runTokensCase(async (harness) => {
      // The corner is the subject, and a corner is exactly where the editor
      // parks a resize handle — so both readings are taken with the chrome off
      // the shape. See `selectElsewhere`.
      const squareCorner = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
        { at: CORNER_PROBE },
      );

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, BORDER_RADIUS);

      await expectBoundTo(harness, CORNER_RADIUS, BORDER_RADIUS);
      await waitForPropertyValue(
        harness,
        CORNER_RADIUS,
        libraryNumberText(BORDER_RADIUS),
      );
      await expectStillUnbound(
        harness,
        WIDTH,
        'a corner radius is not a size, so width must be untouched',
      );

      await selectElsewhere(harness);
      expectDifferentPixel(
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle, {
          at: CORNER_PROBE,
        }),
        squareCorner,
        'the rounded corner must repaint what the square corner covered',
      );
    });
  });

  it('TOK-DEF-003 — a sizing Token fans out to BOTH width and height', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      // The seeded `sizing` Token is SMALLER than the fixture in both
      // dimensions, so this resize shrinks the shape. That is what makes the
      // canvas half of the case say anything: the box the renderer reports has
      // to have moved, and the shape has to still be painted inside it.
      const beforeBox = await (
        await harness.editor.node(TOKENS_FIXTURE.rectangle)
      ).bounds();
      const xBefore = await readPropertyValue(harness, POSITION_X);

      await applyToken(harness, SIZING);

      await expectBoundTo(harness, WIDTH, SIZING);
      await expectBoundTo(harness, HEIGHT, SIZING);
      await waitForPropertyValue(harness, WIDTH, libraryNumberText(SIZING));
      await waitForPropertyValue(harness, HEIGHT, libraryNumberText(SIZING));
      await expectPositionUntouched(
        harness,
        POSITION_X,
        xBefore,
        'sizing must resize the shape, not move it',
      );

      const afterBox = await (
        await harness.editor.node(TOKENS_FIXTURE.rectangle)
      ).bounds();
      expect(afterBox.width).toBeLessThan(beforeBox.width);
      expect(afterBox.height).toBeLessThan(beforeBox.height);
      // Still painted at its new size rather than resized into nothing. Sampled
      // dead centre: the corners this shape now carries a radius on are not the
      // subject here. The selection moves off first: the shrunken Rectangle's
      // size badge hangs below it, over the gap the background is read from.
      await selectElsewhere(harness);
      expectDifferentPixel(
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle),
        await canvasPixelBelowRectangle(harness),
        'the resized rectangle must still be painted at its centre',
      );
    });
  });

  it('TOK-DEF-004 — a stroke-width Token fans out to EVERY stroke', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      // A second stroke is what makes "every stroke" mean anything: with one,
      // a product that only ever bound the first would pass.
      await harness.editor.appearance('stroke').add();
      await harness.editor.appearance('stroke').waitForCount(2);

      await applyToken(harness, STROKE_WIDTH);

      await expectBoundTo(harness, STROKE_1_WIDTH, STROKE_WIDTH);
      await waitForPropertyValue(
        harness,
        STROKE_1_WIDTH,
        libraryNumberText(STROKE_WIDTH),
      );
      await expectStillUnbound(
        harness,
        STROKE_1_OPACITY,
        'a stroke width is not a stroke opacity',
      );
      // One stroke's settings show at a time: choose the second to read them.
      await (await harness.editor.property(STROKE_2_OPACITY)).click();
      await expectBoundTo(harness, STROKE_2_WIDTH, STROKE_WIDTH);
      await waitForPropertyValue(
        harness,
        STROKE_2_WIDTH,
        libraryNumberText(STROKE_WIDTH),
      );
    });
  });

  it('TOK-DEF-005 — a stroke Token writes the whole border: its colour and its width together', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      await applyToken(harness, STROKE);

      // The width was already driven by the stroke-width Token, so the
      // discriminating half is WHICH Token drives it now, not what it reads.
      await expectBoundTo(harness, STROKE_1_WIDTH, STROKE);
      await waitForPropertyValue(
        harness,
        STROKE_1_WIDTH,
        libraryPart(STROKE, 'width'),
      );
      await waitForPropertyValue(
        harness,
        STROKE_1_COLOR,
        partSwatch(STROKE, 'color'),
      );
      await expectStillUnbound(
        harness,
        STROKE_1_OPACITY,
        'a border Token carries colour, width and style — not opacity',
      );
    });
  });

  it('TOK-DEF-006 — an opacity Token dims the whole layer, not one of its fills', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      // Opacity sits in Appearance, which is open by default.

      await applyToken(harness, OPACITY);

      await expectBoundTo(harness, NODE_OPACITY_BINDING_FIELD, OPACITY);
      await expectStillUnbound(
        harness,
        FILL_1_OPACITY,
        'layer opacity is not fill opacity',
      );
    });
  });

  it('TOK-DEF-007 — a number Token lands on width', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const yBefore = await readPropertyValue(harness, POSITION_Y);

      await applyToken(harness, NUMBER);

      await expectBoundTo(harness, WIDTH, NUMBER);
      await waitForPropertyValue(harness, WIDTH, libraryNumberText(NUMBER));
      await expectPositionUntouched(
        harness,
        POSITION_Y,
        yBefore,
        'an unqualified number must not move the shape',
      );
    });
  });

  it('TOK-DEF-008 — a dimension Token lands on width', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const yBefore = await readPropertyValue(harness, POSITION_Y);

      await applyToken(harness, DIMENSION);

      await expectBoundTo(harness, WIDTH, DIMENSION);
      await waitForPropertyValue(harness, WIDTH, libraryNumberText(DIMENSION));
      await expectPositionUntouched(
        harness,
        POSITION_Y,
        yBefore,
        'a dimension must not move the shape',
      );
    });
  });

  // ── Auto Frame ────────────────────────────────────────────────────────────

  it('TOK-DEF-009 — a spacing Token lands on the auto-layout gap', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
      const xBefore = await readPropertyValue(harness, POSITION_X);

      await applyToken(harness, SPACING);

      // Auto-layout is read in the panel and never on the canvas: its
      // rendering is out of scope for this suite.
      await expectBoundTo(harness, GAP, SPACING);
      await waitForPropertyValue(harness, GAP, libraryNumberText(SPACING));
      await expectPositionUntouched(
        harness,
        POSITION_X,
        xBefore,
        'spacing is the distance between children, not the frame position',
      );
      await expectStillUnbound(
        harness,
        WIDTH,
        'spacing is the distance between children, not the frame size',
      );
    });
  });

  // ── Shadowed ──────────────────────────────────────────────────────────────

  it('TOK-DEF-010 — an Effect Token writes the whole drop shadow', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      await openEffectDetails(harness, 1);

      await applyToken(harness, EFFECT);

      await expectBoundTo(harness, EFFECT_1_RADIUS, EFFECT);
      await expectBoundTo(harness, EFFECT_1_OFFSET_X, EFFECT);
      await expectBoundTo(harness, EFFECT_1_OFFSET_Y, EFFECT);
      await expectBoundTo(harness, EFFECT_1_SPREAD, EFFECT);
      await waitForPropertyValue(
        harness,
        EFFECT_1_RADIUS,
        libraryPart(EFFECT, 'radius'),
      );
      await waitForPropertyValue(
        harness,
        EFFECT_1_OFFSET_X,
        libraryPart(EFFECT, 'x'),
      );
      await waitForPropertyValue(
        harness,
        EFFECT_1_OFFSET_Y,
        libraryPart(EFFECT, 'y'),
      );
      await waitForPropertyValue(
        harness,
        EFFECT_1_SPREAD,
        libraryPart(EFFECT, 'spread'),
      );
      await waitForPropertyValue(
        harness,
        EFFECT_1_COLOR,
        partSwatch(EFFECT, 'color'),
      );
      await expectStillUnbound(harness, WIDTH, 'a shadow is not a size');
    });
  });

  // ── Text ──────────────────────────────────────────────────────────────────
  //
  // These cases run consecutively on purpose. Each one opens and closes the
  // advanced disclosure it needs, so the order matters only for readability.

  it('TOK-DEF-011 — a font-size Token lands on the text size', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await applyToken(harness, FONT_SIZE_TOKEN);

      await expectBoundTo(harness, FONT_SIZE, FONT_SIZE_TOKEN);
      await waitForPropertyValue(
        harness,
        FONT_SIZE,
        libraryNumberText(FONT_SIZE_TOKEN),
      );
      await expectStillUnbound(
        harness,
        LINE_HEIGHT,
        'a font size is not a line height',
      );
    });
  });

  it('TOK-DEF-012 — a letter-spacing Token lands on letter spacing', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await applyToken(harness, LETTER_SPACING_TOKEN);

      await expectBoundTo(harness, LETTER_SPACING, LETTER_SPACING_TOKEN);
      await expectStillUnbound(
        harness,
        LINE_HEIGHT,
        'letter spacing is between glyphs, line height is between lines',
      );
    });
  });

  it('TOK-DEF-013 — a font-family Token lands on the family', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await applyToken(harness, FONT_FAMILY_TOKEN);

      await expectBoundTo(harness, FONT_FAMILY, FONT_FAMILY_TOKEN);
      await expectStillUnbound(
        harness,
        FONT_WEIGHT,
        'a family is not a weight',
      );
    });
  });

  it('TOK-DEF-014 — a font-weight Token lands on the weight', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await applyToken(harness, FONT_WEIGHT_TOKEN);

      await expectBoundTo(harness, FONT_WEIGHT, FONT_WEIGHT_TOKEN);
      await waitForPropertyValue(
        harness,
        FONT_WEIGHT,
        libraryNumberText(FONT_WEIGHT_TOKEN),
      );
      await expectStillUnbound(
        harness,
        LINE_HEIGHT,
        'a weight is not a line height',
      );
    });
  });

  it('TOK-DEF-015 — a text-case Token lands on case', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await applyToken(harness, TEXT_CASE_TOKEN);

      await showAdvancedTextOptions(harness);
      await expectBoundTo(harness, TEXT_CASE, TEXT_CASE_TOKEN);
      await expectStillUnbound(
        harness,
        TEXT_DECORATION,
        'case and decoration are two different choices',
      );
      await hideAdvancedTextOptions(harness);
    });
  });

  it('TOK-DEF-016 — a text-decoration Token lands on decoration', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await applyToken(harness, TEXT_DECORATION_TOKEN);

      await showAdvancedTextOptions(harness);
      await expectBoundTo(harness, TEXT_DECORATION, TEXT_DECORATION_TOKEN);
      await hideAdvancedTextOptions(harness);
      await expectStillUnbound(
        harness,
        LINE_HEIGHT,
        'a decoration is not a line height',
      );
    });
  });

  it('TOK-DEF-017 — a typography Token writes every text field at once', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await applyToken(harness, TYPOGRAPHY);

      // One click takes over every field the composite declares — including
      // the four that already named a Token of their own. WHICH Token drives
      // each field is the discriminating reading here: the seeded typography
      // shares its font size with the seeded font-size Token, deliberately, so
      // a product that left the old binding in place would still show 44.
      await expectBoundTo(harness, FONT_SIZE, TYPOGRAPHY);
      await expectBoundTo(harness, FONT_FAMILY, TYPOGRAPHY);
      await expectBoundTo(harness, FONT_WEIGHT, TYPOGRAPHY);
      await expectBoundTo(harness, LINE_HEIGHT, TYPOGRAPHY);
      await expectBoundTo(harness, LETTER_SPACING, TYPOGRAPHY);
      await waitForPropertyValue(
        harness,
        FONT_SIZE,
        libraryPart(TYPOGRAPHY, 'fontSize'),
      );
      await expectStillUnbound(
        harness,
        WIDTH,
        'a typography Token is about type, not about the text box',
      );
    });
  });

  // ── The default that cannot be honoured ───────────────────────────────────

  it('TOK-DEF-018 — a spacing Token on a layer with no auto-layout applies nothing and moves nothing', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const xBefore = await readPropertyValue(harness, POSITION_X);
      const yBefore = await readPropertyValue(harness, POSITION_Y);

      await applyToken(harness, SPACING);

      // `spacing` means the distance between things laid out. A layer with no
      // auto-layout has no such distance, so the honest outcome is that the
      // click does nothing — NOT that it falls through to the first property
      // that happens to accept a length and slides the shape sideways.
      await expectPositionUntouched(
        harness,
        POSITION_X,
        xBefore,
        'a spacing Token must not become a horizontal position',
      );
      await expectPositionUntouched(
        harness,
        POSITION_Y,
        yBefore,
        'a spacing Token must not become a vertical position',
      );
    });
  });
});
