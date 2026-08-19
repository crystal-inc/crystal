import { expect } from '@wdio/globals';

import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../harness/editor/visual/canvasPixels.ts';
import type { Harness } from '../../../harness/index.ts';
import {
  TOKENS_FIXTURE,
  TOKEN_TYPES,
  UNBOUND,
  authorToken,
  createTokenSet,
  prepareTokensScenario,
  readPropertyValue,
  readTokenBinding,
  runTokensCase,
  selectNode,
  applyToken,
  waitForPropertyValue,
  waitForTokenBinding,
  type TokenSpec,
  type TokenType,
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
 * | shadow         | `effect.boxShadow`                        |
 * | stroke         | `border.all`                              |
 *
 * Every case is DIFFERENTIAL: the expected property reads bound, and a
 * plausible WRONG property on the same node still reads `unbound`. Without the
 * second half a product that bound everything it could would pass every case
 * here.
 */

// ── The prepared Set ────────────────────────────────────────────────────────

const TOKEN_SET = 'Core';

/**
 * One Token per registered type, written once in `before()`.
 *
 * The values are chosen to be VISIBLE where the ticket asks for a pixel and
 * unmistakable everywhere else — a magenta that no fixture colour is near, a
 * corner radius that actually rounds, sizes that differ from each other so a
 * case cannot pass on the value a neighbour left behind.
 */
const TOKENS = {
  color: { type: 'color', path: 'color.brand', value: '#FF00FF' },
  number: { type: 'number', path: 'number.wide', value: '220' },
  dimension: { type: 'dimension', path: 'dimension.wide', value: '180' },
  opacity: { type: 'opacity', path: 'opacity.muted', value: '0.5' },
  sizing: { type: 'sizing', path: 'sizing.card', value: '260' },
  spacing: { type: 'spacing', path: 'spacing.gutter', value: '32' },
  borderRadius: { type: 'borderRadius', path: 'borderRadius.card', value: '12' },
  strokeWidth: { type: 'strokeWidth', path: 'strokeWidth.heavy', value: '6' },
  fontSize: { type: 'fontSize', path: 'fontSize.heading', value: '28' },
  letterSpacing: {
    type: 'letterSpacing',
    path: 'letterSpacing.wide',
    value: '3',
  },
  fontFamily: { type: 'fontFamily', path: 'fontFamily.body', value: 'Inter' },
  fontWeight: { type: 'fontWeight', path: 'fontWeight.bold', value: '700' },
  textCase: { type: 'textCase', path: 'textCase.caps', value: 'upper' },
  textDecoration: {
    type: 'textDecoration',
    path: 'textDecoration.rule',
    value: 'underline',
  },
  typography: {
    type: 'typography',
    path: 'typography.display',
    value: {
      fontFamily: 'Inter',
      fontSize: '40',
      fontWeight: '700',
      lineHeight: '48',
      letterSpacing: '1',
    },
  },
  shadow: {
    type: 'shadow',
    path: 'shadow.card',
    value: {
      type: 'dropShadow',
      color: '#112233ff',
      x: '6',
      y: '10',
      blur: '18',
      spread: '2',
    },
  },
  stroke: {
    type: 'stroke',
    path: 'stroke.card',
    value: { color: '#00AA00ff', width: '5', style: 'solid' },
  },
} as const satisfies Record<TokenType, TokenSpec>;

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
const NODE_OPACITY_BINDING_FIELD = 'appearance:opacity';

const APPEARANCE_SECTION = 'Appearance';
const SHOW_ADVANCED_TEXT = 'Show advanced text options';
const HIDE_ADVANCED_TEXT = 'Hide advanced text options';

// ── Pixels ──────────────────────────────────────────────────────────────────

/**
 * `Rectangle` carries a second fill — 20% white — over the first, so what the
 * canvas shows is `0.8 * fill0 + 0.2 * white`. Both constants below are that
 * composite: the fixture's own blue before a Token lands, and the Token's
 * magenta after.
 */
const RECTANGLE_COMPOSITE_BEFORE: CanvasPixel = {
  r: 92,
  g: 133,
  b: 255,
  a: 255,
};
const RECTANGLE_COMPOSITE_AFTER: CanvasPixel = {
  r: 255,
  g: 51,
  b: 255,
  a: 255,
};

/** Per-channel slack absorbing the renderer's own rounding, nothing more. */
const PIXEL_DISTANCE_THRESHOLD = 6;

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
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await createTokenSet(harness, TOKEN_SET);
      // Every Token is written BEFORE anything is selected: the modal's fields
      // are not namespaced, so an inspector showing a node's properties offers
      // a second control of the same name (`Width`, `Color`, `Font size`…).
      for (const type of TOKEN_TYPES) {
        await authorToken(harness, TOKENS[type]);
      }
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

      await applyToken(harness, TOKENS.color.path);

      await waitForPropertyValue(harness, FILL_1_COLOR, '#ff00ff');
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
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const squareCorner = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
        { at: { x: 0.02, y: 0.02 } },
      );

      await applyToken(harness, TOKENS.borderRadius.path);

      await expectBoundTo(harness, CORNER_RADIUS, TOKENS.borderRadius.path);
      await waitForPropertyValue(
        harness,
        CORNER_RADIUS,
        TOKENS.borderRadius.value,
      );
      await expectStillUnbound(
        harness,
        WIDTH,
        'a corner radius is not a size, so width must be untouched',
      );
      expectDifferentPixel(
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle, {
          at: { x: 0.02, y: 0.02 },
        }),
        squareCorner,
        'the rounded corner must repaint what the square corner covered',
      );
    });
  });

  it('TOK-DEF-003 — a sizing Token fans out to BOTH width and height', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      await applyToken(harness, TOKENS.sizing.path);

      await expectBoundTo(harness, WIDTH, TOKENS.sizing.path);
      await expectBoundTo(harness, HEIGHT, TOKENS.sizing.path);
      await waitForPropertyValue(harness, WIDTH, TOKENS.sizing.value);
      await waitForPropertyValue(harness, HEIGHT, TOKENS.sizing.value);
      await expectStillUnbound(
        harness,
        POSITION_X,
        'sizing must resize the shape, not move it',
      );

      // The renderer has to have GROWN the shape, not merely re-reported its
      // box: a point far into the enlarged rectangle lay outside the original
      // one, so it can only carry the fill if the paint followed the model.
      expectSamePixel(
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle, {
          at: { x: 0.9, y: 0.9 },
        }),
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle),
        'the enlarged rectangle must be painted out to its new far corner',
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

      await applyToken(harness, TOKENS.strokeWidth.path);

      await expectBoundTo(harness, STROKE_1_WIDTH, TOKENS.strokeWidth.path);
      await expectBoundTo(harness, STROKE_2_WIDTH, TOKENS.strokeWidth.path);
      await waitForPropertyValue(
        harness,
        STROKE_1_WIDTH,
        TOKENS.strokeWidth.value,
      );
      await waitForPropertyValue(
        harness,
        STROKE_2_WIDTH,
        TOKENS.strokeWidth.value,
      );
      await expectStillUnbound(
        harness,
        STROKE_1_OPACITY,
        'a stroke width is not a stroke opacity',
      );
    });
  });

  it('TOK-DEF-005 — a stroke Token writes the whole border: its colour and its width together', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      await applyToken(harness, TOKENS.stroke.path);

      await expectBoundTo(harness, STROKE_1_WIDTH, TOKENS.stroke.path);
      await waitForPropertyValue(
        harness,
        STROKE_1_WIDTH,
        TOKENS.stroke.value.width,
      );
      await waitForPropertyValue(harness, STROKE_1_COLOR, '#00aa00');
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
      // Appearance is a collapsed section; a designer opens it to see opacity.
      await (await harness.editor.property(APPEARANCE_SECTION)).click();

      await applyToken(harness, TOKENS.opacity.path);

      await expectBoundTo(
        harness,
        NODE_OPACITY_BINDING_FIELD,
        TOKENS.opacity.path,
      );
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

      await applyToken(harness, TOKENS.number.path);

      await expectBoundTo(harness, WIDTH, TOKENS.number.path);
      await waitForPropertyValue(harness, WIDTH, TOKENS.number.value);
      await expectStillUnbound(
        harness,
        POSITION_Y,
        'an unqualified number must not move the shape',
      );
    });
  });

  it('TOK-DEF-008 — a dimension Token lands on width', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      await applyToken(harness, TOKENS.dimension.path);

      await expectBoundTo(harness, WIDTH, TOKENS.dimension.path);
      await waitForPropertyValue(harness, WIDTH, TOKENS.dimension.value);
      await expectStillUnbound(
        harness,
        POSITION_Y,
        'a dimension must not move the shape',
      );
    });
  });

  // ── Auto Frame ────────────────────────────────────────────────────────────

  it('TOK-DEF-009 — a spacing Token lands on the auto-layout gap', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);

      await applyToken(harness, TOKENS.spacing.path);

      // Auto-layout is read in the panel and never on the canvas: its
      // rendering is out of scope for this suite.
      await expectBoundTo(harness, GAP, TOKENS.spacing.path);
      await waitForPropertyValue(harness, GAP, TOKENS.spacing.value);
      await expectStillUnbound(
        harness,
        POSITION_X,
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

  it('TOK-DEF-010 — a shadow Token writes the whole drop shadow', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      await openEffectDetails(harness, 1);

      await applyToken(harness, TOKENS.shadow.path);

      await expectBoundTo(harness, EFFECT_1_RADIUS, TOKENS.shadow.path);
      await expectBoundTo(harness, EFFECT_1_OFFSET_X, TOKENS.shadow.path);
      await expectBoundTo(harness, EFFECT_1_OFFSET_Y, TOKENS.shadow.path);
      await expectBoundTo(harness, EFFECT_1_SPREAD, TOKENS.shadow.path);
      await waitForPropertyValue(
        harness,
        EFFECT_1_RADIUS,
        TOKENS.shadow.value.blur,
      );
      await waitForPropertyValue(
        harness,
        EFFECT_1_OFFSET_X,
        TOKENS.shadow.value.x,
      );
      await waitForPropertyValue(
        harness,
        EFFECT_1_OFFSET_Y,
        TOKENS.shadow.value.y,
      );
      await waitForPropertyValue(
        harness,
        EFFECT_1_SPREAD,
        TOKENS.shadow.value.spread,
      );
      await waitForPropertyValue(harness, EFFECT_1_COLOR, '#112233');
      await expectStillUnbound(
        harness,
        WIDTH,
        'a shadow is not a size',
      );
    });
  });

  // ── Text ──────────────────────────────────────────────────────────────────
  //
  // These cases run consecutively on purpose. Each one opens and closes the
  // advanced disclosure it needs, so the order matters only for readability.

  it('TOK-DEF-011 — a font-size Token lands on the text size', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.text]);

      await applyToken(harness, TOKENS.fontSize.path);

      await expectBoundTo(harness, FONT_SIZE, TOKENS.fontSize.path);
      await waitForPropertyValue(harness, FONT_SIZE, TOKENS.fontSize.value);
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

      await applyToken(harness, TOKENS.letterSpacing.path);

      await expectBoundTo(harness, LETTER_SPACING, TOKENS.letterSpacing.path);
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

      await applyToken(harness, TOKENS.fontFamily.path);

      await expectBoundTo(harness, FONT_FAMILY, TOKENS.fontFamily.path);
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

      await applyToken(harness, TOKENS.fontWeight.path);

      await expectBoundTo(harness, FONT_WEIGHT, TOKENS.fontWeight.path);
      await waitForPropertyValue(harness, FONT_WEIGHT, TOKENS.fontWeight.value);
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

      await applyToken(harness, TOKENS.textCase.path);

      await showAdvancedTextOptions(harness);
      await expectBoundTo(harness, TEXT_CASE, TOKENS.textCase.path);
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

      await applyToken(harness, TOKENS.textDecoration.path);

      await showAdvancedTextOptions(harness);
      await expectBoundTo(harness, TEXT_DECORATION, TOKENS.textDecoration.path);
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

      await applyToken(harness, TOKENS.typography.path);

      // One click takes over every field the composite declares — including
      // the three that already named a Token of their own.
      await expectBoundTo(harness, FONT_SIZE, TOKENS.typography.path);
      await expectBoundTo(harness, FONT_FAMILY, TOKENS.typography.path);
      await expectBoundTo(harness, FONT_WEIGHT, TOKENS.typography.path);
      await expectBoundTo(harness, LINE_HEIGHT, TOKENS.typography.path);
      await expectBoundTo(harness, LETTER_SPACING, TOKENS.typography.path);
      await waitForPropertyValue(
        harness,
        FONT_SIZE,
        TOKENS.typography.value.fontSize,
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
      const positionBefore = await readPropertyValue(harness, POSITION_X);

      await applyToken(harness, TOKENS.spacing.path);

      // `spacing` means the distance between things laid out. A layer with no
      // auto-layout has no such distance, so the honest outcome is that the
      // click does nothing — NOT that it falls through to the first property
      // that happens to accept a length and slides the shape sideways.
      await expectStillUnbound(
        harness,
        POSITION_X,
        'a spacing Token must not become a horizontal position',
      );
      await expectStillUnbound(
        harness,
        POSITION_Y,
        'a spacing Token must not become a vertical position',
      );
      expect(await readPropertyValue(harness, POSITION_X)).toBe(
        positionBefore,
      );
    });
  });
});
