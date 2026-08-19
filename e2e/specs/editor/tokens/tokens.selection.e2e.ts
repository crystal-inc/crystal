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
  authorToken,
  createTokenSet,
  prepareTokensScenario,
  readPropertyValue,
  readTokenBinding,
  runTokensCase,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

/**
 * Applying a Token is an act on the SELECTION, not on one shape.
 *
 * Two claims, and they are opposite halves of the same one. A designer who has
 * chosen two rectangles and clicks a colour expects not to do it twice — so the
 * gesture reaches EVERY layer it can. And a designer whose selection also holds
 * a shape the Token has nowhere to go on expects the click to work anyway — so
 * the gesture PASSES OVER what it cannot reach instead of refusing, or worse,
 * landing somewhere it was not asked to.
 *
 * Neither claim is visible from one node. Both cases therefore apply once, to a
 * selection, and then read each layer back on its own — because the inspector
 * describes a single node at a time, and "both of them" is a sentence only the
 * two readings together can say.
 *
 * Which properties each Token type lands on is NOT this file's question:
 * `tokens.apply-defaults` owns it. Here the target only has to be one both
 * members of the selection agree on (case one) or one exactly one of them can
 * hold (case two).
 */

// ── The prepared Set ────────────────────────────────────────────────────────

const TOKEN_SET = 'Core';

/**
 * A colour every fixture shape can take, and a font size only text can.
 *
 * The colour is the Token for the FIRST claim because every layer in the pair
 * carries a solid fill, so "did it reach both" has a pixel answer rather than
 * only a panel one. The font size is the Token for the SECOND because it is
 * genuinely unreachable on a rectangle — see the case for why.
 */
const BRAND_COLOUR = {
  path: 'color.brand',
  /** What the modal is given. */
  hex: '#FF00FF',
  /** What the swatch shows afterwards: a six-digit hex, in lower case. */
  swatch: '#ff00ff',
} as const;

const HEADING_SIZE = { path: 'fontSize.heading', value: '48' } as const;

// ── Property controls these cases read ──────────────────────────────────────

const WIDTH = 'Width';
const HEIGHT = 'Height';
const FILL_1_COLOR = 'Fill 1 color';
const FILL_1_OPACITY = 'Fill 1 opacity';
const FONT_SIZE = 'Size';
const FONT_FAMILY = 'Font family';

// ── Pixels ──────────────────────────────────────────────────────────────────

/**
 * `Rectangle` carries a second fill — 20% white — over the first, so what the
 * canvas shows once a colour lands on fill 1 is `0.8 * fill1 + 0.2 * white`.
 * `Shadowed` carries one opaque fill, so it shows the colour itself.
 */
const BRAND_OVER_RECTANGLE: CanvasPixel = { r: 255, g: 51, b: 255, a: 255 };
const BRAND_OVER_SHADOWED: CanvasPixel = { r: 255, g: 0, b: 255, a: 255 };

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

// ── Assertions ──────────────────────────────────────────────────────────────

/**
 * A property the Token was NOT meant to touch is still unbound.
 *
 * Read immediately rather than waited on: the positive half of each case has
 * already settled by the time this runs, so a wait here would only be a wait
 * for something that must never happen.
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

// ── Choosing more than one shape ────────────────────────────────────────────

/**
 * Choose shapes the way a designer does: click the first, then Shift-click each
 * of the rest.
 *
 * On the canvas rather than through the layer tree, because a multi-selection
 * IS a canvas gesture and this is the only file whose subject is the selection
 * itself. The kit's `selectNode` still owns choosing ONE layer, which is what
 * every read-back below does.
 *
 * A plain click collapses whatever was selected onto the layer under it — the
 * product's stated rule for a press inside a selection box — so a case never
 * inherits its neighbour's selection and never has to clear one first.
 */
async function selectNodes(
  harness: Harness,
  names: readonly [string, ...string[]],
): Promise<void> {
  const [first, ...rest] = names;
  await (await harness.editor.node(first)).click();
  await harness.editor.waitForSelectedNames([first]);
  const chosen = [first];
  for (const name of rest) {
    await (await harness.editor.node(name)).click({ whileHolding: ['Shift'] });
    chosen.push(name);
    await harness.editor.waitForSelectedNames(chosen);
  }
}

describe('editor tokens — applying to a selection', () => {
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await createTokenSet(harness, TOKEN_SET);
      // Both Tokens are written BEFORE anything is selected: the modal's fields
      // are not namespaced, so an inspector showing a node's properties would
      // offer a second control of the same name.
      await authorToken(harness, {
        type: 'color',
        path: BRAND_COLOUR.path,
        value: BRAND_COLOUR.hex,
      });
      await authorToken(harness, {
        type: 'fontSize',
        path: HEADING_SIZE.path,
        value: HEADING_SIZE.value,
      });
    });
  });

  it('TOK-SEL-001 — one click puts a Token on every layer in the selection', async () => {
    await runTokensCase(async (harness) => {
      await selectNodes(harness, [
        TOKENS_FIXTURE.rectangle,
        TOKENS_FIXTURE.shadowed,
      ]);

      // ONE click. Not one per shape — that is the whole claim. It is also the
      // only click this case may make: were every applicable layer already
      // bound, a second click would UNBIND them all.
      await applyToken(harness, BRAND_COLOUR.path);

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await waitForPropertyValue(harness, FILL_1_COLOR, BRAND_COLOUR.swatch);
      await expectStillUnbound(
        harness,
        FILL_1_OPACITY,
        'a colour lands on the fill it paints, not on how transparent it is',
      );
      // The composite pins WHICH fill took the colour, not merely that the
      // shape changed: had it landed on the 20% white fill instead, the same
      // rectangle would read (92, 82, 255).
      expectSamePixel(
        await harness.editor.canvas.waitForNodePixel(
          TOKENS_FIXTURE.rectangle,
          BRAND_OVER_RECTANGLE,
          { tolerance: PIXEL_DISTANCE_THRESHOLD },
        ),
        BRAND_OVER_RECTANGLE,
        'the first-chosen layer must show the Token colour under its 20% white fill',
      );

      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      await waitForPropertyValue(harness, FILL_1_COLOR, BRAND_COLOUR.swatch);
      await expectStillUnbound(
        harness,
        FILL_1_OPACITY,
        'a colour lands on the fill it paints, not on how transparent it is',
      );
      // The second layer is the one a product that stopped at the first member
      // of the selection would leave grey.
      expectSamePixel(
        await harness.editor.canvas.waitForNodePixel(
          TOKENS_FIXTURE.shadowed,
          BRAND_OVER_SHADOWED,
          { tolerance: PIXEL_DISTANCE_THRESHOLD },
        ),
        BRAND_OVER_SHADOWED,
        'the Shift-added layer must show the Token colour too',
      );
    });
  });

  it('TOK-SEL-002 — a mixed selection applies where the Token fits and passes over the rest', async () => {
    await runTokensCase(async (harness) => {
      // `fontSize` declares exactly one property — `text.fontSize` — and a
      // rectangle carries no text at all, so there is nothing on it for the
      // Token to hold. That is what makes the pair a real test: a type that
      // could fall back onto some other length would prove nothing about
      // skipping. Measured against the product's own target collection, which
      // offers text properties only for a layer that has text.
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const untouchedWidth = await readPropertyValue(harness, WIDTH);
      const untouchedHeight = await readPropertyValue(harness, HEIGHT);

      await selectNodes(harness, [
        TOKENS_FIXTURE.text,
        TOKENS_FIXTURE.rectangle,
      ]);

      // The selection does not have to be perfect for the gesture to be useful.
      await applyToken(harness, HEADING_SIZE.path);

      await selectNode(harness, [TOKENS_FIXTURE.text]);
      await waitForTokenBinding(harness, FONT_SIZE, HEADING_SIZE.path);
      await waitForPropertyValue(harness, FONT_SIZE, HEADING_SIZE.value);
      await expectStillUnbound(
        harness,
        FONT_FAMILY,
        'a font size is not a font family, even on the layer that took it',
      );

      // And on the layer it could not reach: nothing this click could have
      // touched was touched. The rectangle's size is where a length Token
      // WOULD have gone had the product fallen back rather than passed over,
      // and its fill opacity is the nearest thing it offers to a text field.
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await expectStillUnbound(
        harness,
        WIDTH,
        'a font size must not become a width on a layer that has no text',
      );
      await expectStillUnbound(
        harness,
        HEIGHT,
        'a font size must not become a height on a layer that has no text',
      );
      await expectStillUnbound(
        harness,
        FILL_1_OPACITY,
        'a font size must not become a fill opacity on a layer that has no text',
      );
      expect(await readPropertyValue(harness, WIDTH)).toBe(untouchedWidth);
      expect(await readPropertyValue(harness, HEIGHT)).toBe(untouchedHeight);
    });
  });
});
