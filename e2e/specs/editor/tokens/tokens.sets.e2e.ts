import { expect } from '@wdio/globals';

import {
  accessibleElementBounds,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import type { Rect } from '../../../harness/core/input/input.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../harness/editor/visual/canvasPixels.ts';
import type { Harness } from '../../../harness/index.ts';
import {
  TOKENS_FIXTURE,
  applyToken,
  authorToken,
  createTokenSet,
  prepareTokensScenario,
  readPropertyValue,
  runTokensCase,
  selectNode,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

/**
 * What a Token Set's STATUS decides.
 *
 * Three statuses exist, and they are not three degrees of one thing:
 *
 *   enabled         its Tokens can be put on a property
 *   disabled        the Set is ignored entirely; its Tokens can go nowhere
 *   reference-only  its Tokens cannot be put on a property, but they REMAIN
 *                   AVAILABLE for other Tokens to reference
 *
 * The second half of that last sentence is the whole reason the status exists —
 * it is what a primitives palette is for — and it is why the fourth case here
 * is not optional. Without it, `disabled` and `reference-only` are two spellings
 * of "this Set does nothing", and a product that had simply broken
 * reference-only would pass every other case in this file.
 *
 * WHAT "CANNOT BE APPLIED" LOOKS LIKE, read from the product rather than
 * guessed: the chip is PRESENT and INERT. The panel's Token list shows the
 * selected Set's Tokens whatever its status (`panel/views/ListView.tsx` and
 * `shared/components/TokenList.tsx` consult no status), and the right-click
 * offer is computed from the NODE alone (`TokenRow`'s `compatibleTargetsForToken`),
 * so neither the chip nor the offer disappears. The refusal happens on the
 * write: every applicable target here is a Property source, so
 * `useApplyToken` routes through `setPropertySource` into the engine's
 * `preparePropertySource`, which fails with `missing-reference` for a disabled
 * Set (its Tokens are not in the resolution context at all) and with
 * `reference-only` for a reference-only one (in the context, absent from
 * `enabledPaths`). Nothing is written, and the property keeps the value it had.
 *
 * So the observable is the property itself, which is also what a designer sees:
 * the fill does not change. The product ALSO raises an error toast, but a toast
 * is `role="status"` and takes its text from its contents, which that role does
 * not name — so it has no accessible name and this file cannot assert it.
 *
 * Case 4 is authored as a DIMENSION rather than a colour, which the unit's
 * sketch asked for, because a colour Token whose value is a reference cannot be
 * written through the panel at all: the create modal's colour editor renders a
 * swatch button plus an unnamed hex field, the swatch claims the surrounding
 * `Value` label with its own `aria-label`, and the hex field rejects anything
 * that is not six-digit hex. The reference arm of that editor is reachable only
 * once the value ALREADY is a reference. A `borderRadius` Token is authored
 * through the ordinary named `Value` source field, and its corner is visible on
 * the canvas — so the case keeps both oracles the rule deserves.
 */

// ── The Sets, and the Tokens that live in them ──────────────────────────────

const CORE_SET = 'Core';
const PRIMITIVES_SET = 'Primitives';
const RETIRED_SET = 'Retired';

/** In the enabled Set: a literal colour, and a radius that ALIASES a primitive. */
const BRAND_INK = 'brand.ink';
const BRAND_INK_HEX = '#FF00FF';
const BRAND_RADIUS = 'brand.radius';

/** In the reference-only Set: the primitives `brand.radius` is built on. */
const BASE_INK = 'base.ink';
const BASE_INK_HEX = '#00CC66';
const BASE_RADIUS = 'base.radius';
const BASE_RADIUS_VALUE = '60';

/** In the disabled Set. */
const OLD_INK = 'old.ink';
const OLD_INK_HEX = '#FFAA00';

/**
 * How the inspector's swatch reports a colour: `rgbaToHex`, which is lower case
 * and six digits. The authored hex is upper case because that is what a person
 * types, so the two spellings of one colour are both named here rather than
 * being converted at an assertion.
 */
const BRAND_INK_SWATCH = '#ff00ff';
const OLD_INK_SWATCH = '#ffaa00';
const BASE_INK_SWATCH = '#00cc66';

// ── Accessible names this file reads ────────────────────────────────────────

/** The first fill's colour control. Its value IS the fill's hex. */
const FILL_COLOUR = 'Fill 1 color';
const CORNER_RADIUS = 'Corner radius';

const STATUS_ENABLED = 'Enabled';
const STATUS_REFERENCE_ONLY = 'Reference only';
const STATUS_DISABLED = 'Disabled';

/**
 * A Set row's status control names the STATUS it currently shows and never the
 * Set it belongs to (`Set status: Enabled`). Two Sets sharing a status therefore
 * answer to one name, and an accessible-name lookup treats that as the
 * ambiguity it is.
 *
 * That is what shapes `before()` below: each Set's status is settled while it is
 * the ONLY Set showing `Enabled`, which is possible exactly once, on the way in.
 * A status cannot be changed again later in the file without first changing
 * another one, and there is no gesture that reaches a named Set's control
 * directly. Reported as a product gap rather than worked around here.
 */
function statusControlName(status: string): string {
  return `Set status: ${status}`;
}

// ── Pixel oracles ───────────────────────────────────────────────────────────

/**
 * Where a rounded corner takes the fill away.
 *
 * 5% into the node's own box — far enough inside to clear the rectangle's 4-unit
 * centre stroke, far enough into the corner that a 60-unit radius has removed
 * it. Sampled as a fraction of the node, so it says the same thing at any zoom
 * or device pixel ratio.
 */
const CORNER = { at: { x: 0.05, y: 0.05 } } as const;

/**
 * The threshold both pixel questions are asked at, matching the creation
 * suite's: below it two samples are the same colour under antialiasing, above it
 * they are visibly different.
 */
const PIXEL_DISTANCE_THRESHOLD = 12;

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
 * The rendered colour carries the Token's hue.
 *
 * Relational rather than an exact triple, like every other pixel assertion in
 * this suite: colour management, antialiasing and device pixel ratios all move
 * an absolute value without moving the contract. `Rectangle` also paints a
 * second fill — 20% white over the first — so a magenta first fill composites to
 * (255, 51, 255) rather than the Token's own (255, 0, 255). What survives that
 * tint is the SHAPE of the colour: red and blue far above green, which the
 * fixture's own blue (92, 133, 255) is not.
 */
function expectMagentaDominant(pixel: CanvasPixel, because: string): void {
  if (Math.min(pixel.r, pixel.b) - pixel.g < 100) {
    throw new Error(`${because}: rendered ${formatPixel(pixel)}`);
  }
}

// ── Driving the panel ───────────────────────────────────────────────────────

/**
 * Show one Set's Tokens, by clicking its row.
 *
 * The list holds the SELECTED Set alone, so this is the precondition for
 * reaching any of its chips. It needs no wait of its own: every gesture that
 * follows finds its chip by the dotted path in the chip's tooltip and waits for
 * it, and a chip is in the document only while its Set is the one on show.
 */
async function showTokenSet(harness: Harness, name: string): Promise<void> {
  await (await harness.editor.property(name)).click();
}

/** Where the status control of the one Set currently showing `status` is. */
async function statusControlBounds(
  harness: Harness,
  status: string,
): Promise<Rect> {
  return accessibleElementBounds(
    harness.target,
    harness.automationProfile,
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      statusControlName(status),
    ),
  );
}

/**
 * Turn the one enabled Set off, with the plain click the control offers for it.
 * Settles on the control renaming itself, which is the change becoming visible.
 */
async function disableTheEnabledSet(harness: Harness): Promise<void> {
  await (
    await harness.editor.property(statusControlName(STATUS_ENABLED))
  ).click();
  await harness.editor.property(statusControlName(STATUS_DISABLED));
}

/**
 * Make the one enabled Set reference-only.
 *
 * A plain click only toggles Enabled and Disabled; the deliberate third state
 * lives in the status control's own context menu, so this is the gesture a
 * designer makes for it.
 */
async function makeTheEnabledSetReferenceOnly(harness: Harness): Promise<void> {
  await harness.editor.contextMenu.openAt(
    await statusControlBounds(harness, STATUS_ENABLED),
  );
  await harness.editor.contextMenu.select([STATUS_REFERENCE_ONLY]);
  await harness.editor.property(statusControlName(STATUS_REFERENCE_ONLY));
}

describe('editor tokens — Set status', () => {
  /**
   * One prepared scene and one authored vocabulary for the whole file.
   *
   * The order is not free. Founding a Set leaves it enabled AND selected, and a
   * status control is addressable only while its status is unique, so each Set
   * is founded, filled, and settled into its final status before the next one
   * is founded. Read downwards: Primitives is enabled while it is alone, then
   * becomes the reference-only palette; Retired is then the only enabled Set,
   * takes its Token, and goes off; Core is founded last and stays on.
   *
   * Nothing is selected on the canvas throughout, which the create modal
   * requires: its `Name` and `Value` fields are not namespaced to it, so an
   * inspector showing a selected node's properties can offer a second control
   * of the same name.
   */
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);

      await createTokenSet(harness, PRIMITIVES_SET);
      await authorToken(harness, {
        type: 'color',
        path: BASE_INK,
        value: BASE_INK_HEX,
      });
      await authorToken(harness, {
        type: 'borderRadius',
        path: BASE_RADIUS,
        value: BASE_RADIUS_VALUE,
      });
      await makeTheEnabledSetReferenceOnly(harness);

      await createTokenSet(harness, RETIRED_SET);
      await authorToken(harness, {
        type: 'color',
        path: OLD_INK,
        value: OLD_INK_HEX,
      });
      await disableTheEnabledSet(harness);

      await createTokenSet(harness, CORE_SET);
      await authorToken(harness, {
        type: 'color',
        path: BRAND_INK,
        value: BRAND_INK_HEX,
      });
      // The alias: an enabled Token whose whole value is a reference INTO the
      // reference-only Set. Authored through the panel's own source field, and
      // accepted there — the autocomplete offers reference-only Tokens on
      // purpose, which is the same claim case 4 makes on the canvas.
      await authorToken(harness, {
        type: 'borderRadius',
        path: BRAND_RADIUS,
        value: `{${BASE_RADIUS}}`,
      });
    });
  });

  it('TOK-SET-001 — a Token in an enabled Set applies, and the canvas shows it', async () => {
    await runTokensCase(async (harness) => {
      await showTokenSet(harness, CORE_SET);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      await applyToken(harness, BRAND_INK);

      await waitForPropertyValue(harness, FILL_COLOUR, BRAND_INK_SWATCH);
      expectMagentaDominant(
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle),
        `${TOKENS_FIXTURE.rectangle} did not paint ${BRAND_INK}`,
      );
    });
  });

  it('TOK-SET-002 — a Token in a disabled Set cannot be applied', async () => {
    await runTokensCase(async (harness) => {
      await showTokenSet(harness, RETIRED_SET);
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);

      // The chip is there to be clicked — a disabled Set still shows its
      // Tokens, because the panel is where they are authored and moved. The
      // rule is about what the click can DO.
      const before = await readPropertyValue(harness, FILL_COLOUR);
      expect(before).not.toBe(OLD_INK_SWATCH);

      await applyToken(harness, OLD_INK);

      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(before);
    });
  });

  it('TOK-SET-003 — a Token in a reference-only Set cannot be applied directly', async () => {
    await runTokensCase(async (harness) => {
      await showTokenSet(harness, PRIMITIVES_SET);
      await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);

      const before = await readPropertyValue(harness, FILL_COLOUR);
      expect(before).not.toBe(BASE_INK_SWATCH);

      await applyToken(harness, BASE_INK);

      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(before);
    });
  });

  it('TOK-SET-004 — a Token referencing a reference-only Token applies, and resolves to it', async () => {
    await runTokensCase(async (harness) => {
      await showTokenSet(harness, CORE_SET);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      const cornerBefore = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
        CORNER,
      );
      const bodyBefore = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );

      await applyToken(harness, BRAND_RADIUS);

      // The binding is to the Token that was clicked; the VALUE could only have
      // come from the one it references, which no enabled Set holds.
      await waitForTokenBinding(harness, CORNER_RADIUS, BRAND_RADIUS);
      expect(await readPropertyValue(harness, CORNER_RADIUS)).toBe(
        BASE_RADIUS_VALUE,
      );

      // And it reached the canvas: the corner is gone while the body is
      // untouched, which is a rounded rectangle rather than a repainted or
      // vanished one.
      expectDifferentPixel(
        await harness.editor.canvas.nodePixel(
          TOKENS_FIXTURE.rectangle,
          CORNER,
        ),
        cornerBefore,
        `${TOKENS_FIXTURE.rectangle} kept its square corner`,
      );
      expectSamePixel(
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle),
        bodyBefore,
        `${TOKENS_FIXTURE.rectangle} changed more than its corners`,
      );
    });
  });
});
