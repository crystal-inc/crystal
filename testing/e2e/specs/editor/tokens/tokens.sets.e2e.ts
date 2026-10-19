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
  readTokenSetStatus,
  showTableSet,
  readTableCell,
  libraryToken,
  openTokensList,
  waitForTokenChipAbsent,
  rectangleComposite,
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
 * The effective List offers only applicable paths. Manage still exposes the
 * stored Tokens in disabled/reference-only Sets, so these cases prove the
 * storage remains intact, the List offers no apply gesture, and the selected
 * property's value and binding remain unchanged.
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
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);

      // Storage remains inspectable in Manage; the effective List deliberately
      // offers no direct apply action for a disabled path.
      const before = await readPropertyValue(harness, FILL_COLOUR);
      expect(before).not.toBe(libraryAuthoredColour(OLD_INK));

      expect(await readTokenSetStatus(harness, RETIRED_SET)).toBe('disabled');
      await showTableSet(harness, RETIRED_SET);
      expect((await readTableCell(harness, `Value of ${OLD_INK}`)).text).toBe(
        libraryToken(OLD_INK).source,
      );
      await openTokensList(harness);
      await waitForTokenChipAbsent(harness, OLD_INK);

      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(before);
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(UNBOUND);
    });
  });

  it('TOK-SET-003 — a Token in a reference-only Set cannot be applied directly', async () => {
    await runTokensCase(async (harness) => {
      await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);

      const before = await readPropertyValue(harness, FILL_COLOUR);
      expect(before).not.toBe(librarySwatch(BASE_INK));

      expect(await readTokenSetStatus(harness, PRIMITIVES_SET)).toBe(
        'reference-only',
      );
      await showTableSet(harness, PRIMITIVES_SET);
      expect((await readTableCell(harness, `Value of ${BASE_INK}`)).text).toBe(
        libraryToken(BASE_INK).source,
      );
      await openTokensList(harness);
      await waitForTokenChipAbsent(harness, BASE_INK);

      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(before);
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(UNBOUND);
    });
  });

  it('TOK-SET-004 — a Token referencing a reference-only Token applies, and resolves to it', async () => {
    await runTokensCase(async (harness) => {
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
