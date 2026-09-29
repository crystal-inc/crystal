import { expect } from '@wdio/globals';

import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../harness/editor/visual/canvasPixels.ts';
import {
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_CASES,
  TOKENS_LIBRARY_SETS,
  UNBOUND,
  applyToken,
  libraryAuthoredColour,
  librarySwatch,
  prepareTokensLibrary,
  readPropertyValue,
  readTokenBinding,
  readTokenChipLines,
  rectangleComposite,
  runTokensCase,
  selectNode,
  showTokenSet,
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
 * selected Set's Tokens whatever its status, and the right-click offer is
 * computed from the NODE alone, so neither the chip nor the offer disappears.
 * The refusal happens on the write: `setPropertySource` fails with
 * `missing-reference` for a disabled Set (its Tokens are not in the resolution
 * context at all) and with `reference-only` for a reference-only one (in the
 * context, absent from the enabled paths). Nothing is written, and the property
 * keeps both the value and the binding it had.
 *
 * So the observables are the swatch and the binding readout, which is also what
 * a designer sees: the fill does not change, and the property still says it is
 * driven by nothing. The product ALSO raises an error toast, but a toast is
 * `role="status"` and takes its text from its contents, which that role does not
 * name — so it has no accessible name and this file cannot assert it.
 *
 * THE THREE SETS ARE SEEDED, one per status, and so are the Tokens in them.
 * Founding a Set and writing a Token are `tokens.authoring`'s subject; a status
 * spec that built its own preconditions through the panel spent its whole
 * `before()` on somebody else's contract, and — because a Set's status control
 * names the STATUS and never the SET — could only reach each status once, on the
 * way in. That constraint is a real product gap and is reported as one; seeding
 * removes this file's dependence on it rather than hiding it.
 */

// ── The Sets, and the Tokens that live in them ──────────────────────────────

const CORE_SET = TOKENS_LIBRARY_SETS.core.name;
const PRIMITIVES_SET = TOKENS_LIBRARY_SETS.primitives.name;
const RETIRED_SET = TOKENS_LIBRARY_SETS.retired.name;

/** In the enabled Set: a literal colour, and a colour that ALIASES a primitive. */
const BRAND_INK = TOKENS_LIBRARY_CASES.folderMember;
const ALIASED_INK = TOKENS_LIBRARY_CASES.reference;

/** In the reference-only Set: the primitive `ALIASED_INK` is built on. */
const BASE_INK = TOKENS_LIBRARY_CASES.referenceOnlyBase;

/** In the disabled Set. */
const OLD_INK = TOKENS_LIBRARY_CASES.disabledColor;

// ── Accessible names this file reads ────────────────────────────────────────

/** The first fill's colour control. Its value IS the fill's hex. */
const FILL_COLOUR = 'Fill 1 color';

// ── Pixel oracles ───────────────────────────────────────────────────────────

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

describe('editor tokens — Set status', () => {
  /**
   * One prepared scene and one seeded vocabulary for the whole file.
   *
   * The panel opens on `Core`, which is the first Set in cascade order, so the
   * two cases that act on an enabled Token need no set-up gesture at all; the
   * other two say which Set they are showing.
   */
  before(async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensLibrary(harness);
    });
  });

  it('TOK-SET-001 — a Token in an enabled Set applies, and the canvas shows it', async () => {
    await runTokensCase(async (harness) => {
      await showTokenSet(harness, CORE_SET);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      await applyToken(harness, BRAND_INK);

      await waitForTokenBinding(harness, FILL_COLOUR, BRAND_INK);
      await waitForPropertyValue(
        harness,
        FILL_COLOUR,
        librarySwatch(BRAND_INK),
      );
      expectSamePixel(
        await harness.editor.canvas.waitForNodePixel(
          TOKENS_FIXTURE.rectangle,
          rectangleComposite(librarySwatch(BRAND_INK)),
          { tolerance: PIXEL_DISTANCE_THRESHOLD },
        ),
        rectangleComposite(librarySwatch(BRAND_INK)),
        `${TOKENS_FIXTURE.rectangle} did not paint ${BRAND_INK}`,
      );
    });
  });

  it('TOK-SET-002 — a Token in a disabled Set cannot be applied', async () => {
    await runTokensCase(async (harness) => {
      await showTokenSet(harness, RETIRED_SET);
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);

      // The pill is listed when the list is narrowed to its Set — dimmed and
      // inert, because a disabled Set lends nothing — and a click leaves the
      // fill as it was. Inert rather than disabled (it still opens its editor),
      // so it SAYS so in its tooltip.
      // Compared against the colour the Token was WRITTEN with, not one it
      // resolves to: a disabled Set is absent from the resolution context, so
      // this Token has no resolved value — which is the rule under test.
      const before = await readPropertyValue(harness, FILL_COLOUR);
      expect(before).not.toBe(libraryAuthoredColour(OLD_INK));

      expect(
        (await readTokenChipLines(harness, OLD_INK)).some((line) =>
          line.includes('is disabled'),
        ),
      ).toBe(true);
      await applyToken(harness, OLD_INK);

      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(before);
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(UNBOUND);
    });
  });

  it('TOK-SET-003 — a Token in a reference-only Set cannot be applied directly', async () => {
    await runTokensCase(async (harness) => {
      await showTokenSet(harness, PRIMITIVES_SET);
      await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);

      const before = await readPropertyValue(harness, FILL_COLOUR);
      expect(before).not.toBe(librarySwatch(BASE_INK));

      await applyToken(harness, BASE_INK);

      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(before);
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(UNBOUND);
    });
  });

  it('TOK-SET-004 — a Token referencing a reference-only Token applies, and resolves to it', async () => {
    await runTokensCase(async (harness) => {
      await showTokenSet(harness, CORE_SET);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      const beforeAlias = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );

      await applyToken(harness, ALIASED_INK);

      // The binding is to the Token that was clicked; the VALUE could only have
      // come from the one it references, which no enabled Set holds — and which
      // case 3 has just proved cannot be put on a property itself.
      await waitForTokenBinding(harness, FILL_COLOUR, ALIASED_INK);
      await waitForPropertyValue(
        harness,
        FILL_COLOUR,
        librarySwatch(ALIASED_INK),
      );
      expect(librarySwatch(ALIASED_INK)).toBe(librarySwatch(BASE_INK));

      // And it reached the canvas — a different paint from the one case 1 left,
      // and exactly the referenced colour under the fixture's own white tint.
      const painted = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(librarySwatch(ALIASED_INK)),
        { tolerance: PIXEL_DISTANCE_THRESHOLD },
      );
      expectDifferentPixel(
        painted,
        beforeAlias,
        `${TOKENS_FIXTURE.rectangle} kept the paint it already had`,
      );
      expectSamePixel(
        painted,
        rectangleComposite(librarySwatch(ALIASED_INK)),
        `${TOKENS_FIXTURE.rectangle} did not resolve ${ALIASED_INK} through ${BASE_INK}`,
      );
    });
  });
});
