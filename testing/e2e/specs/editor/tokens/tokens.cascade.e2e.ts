import { expect } from '@wdio/globals';

import { waitForUniqueByAccessibleName } from '../../../harness/core/accessibility/element.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../harness/editor/visual/canvasPixels.ts';
import type { Harness } from '../../../harness/index.ts';
import {
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_CASES,
  TOKENS_LIBRARY_SETS,
  TOKEN_SET_STATUS_LABEL,
  UNBOUND,
  activateTokenThemes,
  applyToken,
  authorToken,
  authorTokenTheme,
  closeTokenThemeManager,
  createTokenSet,
  deleteTokenSet,
  libraryNumberText,
  librarySwatch,
  libraryTokenOfType,
  moveTokenSet,
  openTokenThemeManager,
  prepareTokensLibrary,
  prepareTokensScenario,
  readPropertyValue,
  readTokenBinding,
  rectangleComposite,
  runTokensCase,
  selectNode,
  showTokenSet,
  toggleOnlyTokenSetStatus,
  waitForPropertyValue,
  waitForTokenBinding,
  withTokenSetManager,
} from './_tokensTestKit.ts';

/**
 * WHICH SET A PATH RESOLVES IN.
 *
 * A binding names a PATH — `{color.surface}` — and never a Set. Everything that
 * decides which Set answers to that path therefore decides what the binding is
 * worth, without the binding itself ever changing. Three things decide it, and
 * this file is the three:
 *
 *   ORDER      the same path may live in several participating Sets, and the
 *              LAST one in the cascade is the one a Property gets
 *   THEMES     an active Token Theme states a status per Set, and that union
 *              REPLACES the manual statuses entirely — a Set switched off by
 *              hand comes back on because the Theme says so
 *   EXISTENCE  a Set can be deleted out from under a binding
 *
 * `tokens.sets` is the neighbouring file and asks a narrower question: what one
 * Set's STATUS decides, holding the cascade still. This one moves the cascade.
 *
 * ## Why these cases write their own world
 *
 * Four of the five open on `tokens`, the empty-vocabulary scenario, and found
 * their own Sets through the panel. The seeded `tokens-library` cannot serve
 * them: its three Sets deliberately share no path, because a shadowed path
 * would make every other spec's readings ambiguous — and a shadowed path is
 * precisely the condition the first two are about. Only 003 needs an ordinary
 * bound Token and nothing unusual, so that one takes the library.
 *
 * Like `tokens.edges`, the scenario is prepared PER CASE: each case here starts
 * from a different arrangement of Sets, statuses and Themes, and a shared world
 * would make the file a test of the order its cases happened to run in.
 *
 * ## Why the two Token Theme cases are last
 *
 * The Themes manager cannot currently be put away — it names no close control
 * and Escape does not reach it once its edit form has been saved — so a case
 * that opens it leaves a full-screen modal standing that the next case's own
 * preparation cannot click past. That is a product gap, reported as one and not
 * worked around here; ordering the two cases that touch it last keeps a gap in
 * the Themes UI from being reported as three failures in the cascade.
 */

// ── The worlds these cases build ────────────────────────────────────────────

/** The one path two Sets are made to share. */
const SHARED_PATH = 'color.surface';

/**
 * The two Sets that hold it, in the order they are founded — which is the
 * order they land in, since a new Set joins at the END of the cascade.
 *
 * Their colours are far apart in every channel so a pixel can tell them apart
 * without leaning on the tolerance, and neither is a colour the fixture's
 * `Rectangle` already wears.
 */
const EARLIER = { set: 'Light', hex: '#f5a623' } as const;
const LATER = { set: 'Dark', hex: '#1b1f3b' } as const;

/** The Set one Token Theme is made to switch on, and the Token in it. */
const THEMED = { set: 'Brand', path: 'color.ink', hex: '#e91e63' } as const;

/** Two Sets under two INDEPENDENT Token Theme Groups. */
const SURFACE = {
  set: 'Surface',
  path: 'color.page',
  hex: '#00838f',
  group: 'Surface mode',
  theme: 'Surface on',
} as const;
const ACCENT = {
  set: 'Accent',
  path: 'color.highlight',
  hex: '#7b1fa2',
  group: 'Accent mode',
  theme: 'Accent on',
} as const;

/** The seeded library Tokens case 003 binds before deleting their Set. */
const LIBRARY_COLOUR = TOKENS_LIBRARY_CASES.folderMember;
const LIBRARY_LENGTH = libraryTokenOfType('dimension').path;

/** The first fill's colour control. Its value IS the fill's hex. */
const FILL_COLOUR = 'Fill 1 color';

/** How the `Rectangle`'s first fill reads before anything is applied to it. */
const SEEDED_FIRST_FILL = '#3366ff';

// ── Pixels ──────────────────────────────────────────────────────────────────

/** How far two sampled colours may drift and still be the same paint. */
const PIXEL_TOLERANCE = 8;

function expectSamePixel(
  actual: CanvasPixel,
  expected: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, expected) > PIXEL_TOLERANCE) {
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
  if (channelDistance(actual, other) <= PIXEL_TOLERANCE) {
    throw new Error(
      `${because}: both rendered ${formatPixel(actual)} and ${formatPixel(other)}`,
    );
  }
}

// ── Building a world ────────────────────────────────────────────────────────

/**
 * Found one Set and write one colour Token into it.
 *
 * Founding a Set SELECTS it, so the Token that follows lands there — which is
 * also the only way a spec can put two Tokens on one path, since the panel
 * writes into whichever Set is on show.
 */
async function foundSetHolding(
  harness: Harness,
  set: string,
  path: string,
  hex: string,
): Promise<void> {
  await createTokenSet(harness, set);
  await authorToken(harness, { type: 'color', path, value: hex });
}

/** The two Sets that share {@link SHARED_PATH}, founded earlier-first. */
async function foundSharedPath(harness: Harness): Promise<void> {
  await foundSetHolding(harness, EARLIER.set, SHARED_PATH, EARLIER.hex);
  await foundSetHolding(harness, LATER.set, SHARED_PATH, LATER.hex);
}

describe('editor tokens — the Set cascade', () => {
  it('TOK-CASCADE-001 — with one path in two enabled Sets, the later Set is the one a layer gets', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await foundSharedPath(harness);

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // Clicked in the EARLIER Set, deliberately. A chip is a way of naming a
      // PATH, not a way of naming the Token under the pointer: what a Property
      // is given is `{color.surface}`, and which Set answers to that is the
      // cascade's decision rather than the click's.
      await showTokenSet(harness, EARLIER.set);
      await applyToken(harness, SHARED_PATH);

      await waitForTokenBinding(harness, FILL_COLOUR, SHARED_PATH);
      await waitForPropertyValue(harness, FILL_COLOUR, LATER.hex);
      expect(await readPropertyValue(harness, FILL_COLOUR)).not.toBe(
        EARLIER.hex,
      );

      expectSamePixel(
        await harness.editor.canvas.waitForNodePixel(
          TOKENS_FIXTURE.rectangle,
          rectangleComposite(LATER.hex),
          { tolerance: PIXEL_TOLERANCE },
        ),
        rectangleComposite(LATER.hex),
        `${TOKENS_FIXTURE.rectangle} did not take the last Set's ${SHARED_PATH}`,
      );
    });
  });

  it('TOK-CASCADE-002 — reordering the Sets changes what the same untouched binding is worth', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await foundSharedPath(harness);

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, SHARED_PATH);
      await waitForPropertyValue(harness, FILL_COLOUR, LATER.hex);
      const underLater = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(LATER.hex),
        { tolerance: PIXEL_TOLERANCE },
      );

      // The ONLY act. Nothing is applied again, nothing is edited, and the
      // binding is not touched — the two Sets simply swap places, and the
      // winner of the path swaps with them.
      //
      // Through the row's own menu rather than its grip: reordering is one
      // command with two affordances, and only one of them has a name.
      await moveTokenSet(harness, LATER.set, 'earlier');

      await waitForPropertyValue(harness, FILL_COLOUR, EARLIER.hex);
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(SHARED_PATH);

      const underEarlier = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(EARLIER.hex),
        { tolerance: PIXEL_TOLERANCE },
      );
      expectDifferentPixel(
        underEarlier,
        underLater,
        'reordering the Sets must repaint the bound property',
      );
      expectSamePixel(
        underEarlier,
        rectangleComposite(EARLIER.hex),
        'the last Set in the cascade is the one the path resolves in',
      );
    });
  });

  it('TOK-CASCADE-003 — deleting a Set leaves the layers it drove showing what it last gave them', async () => {
    await runTokensCase(async (harness) => {
      // The one case here that needs no unusual arrangement of Sets, so it
      // takes the seeded library rather than writing a world of its own.
      await prepareTokensLibrary(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // A colour and a length from the SAME Set: the length is what the panel
      // answers about, and the colour is what the canvas can be asked about.
      await applyToken(harness, LIBRARY_COLOUR);
      await waitForTokenBinding(harness, FILL_COLOUR, LIBRARY_COLOUR);
      await applyToken(harness, LIBRARY_LENGTH);
      await waitForTokenBinding(harness, 'Width', LIBRARY_LENGTH);
      const painted = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(librarySwatch(LIBRARY_COLOUR)),
        { tolerance: PIXEL_TOLERANCE },
      );

      await deleteTokenSet(harness, TOKENS_LIBRARY_SETS.core.name);

      // What a designer is owed here is the same thing a deleted TOKEN owes
      // them: the layer still SAYS what it is asking for, so a Set removed by
      // mistake is a visible break to repair rather than a silent revert. The
      // value it was last given stays, because nothing else would be truer —
      // there is no earlier value to go back to and no new one to compute.
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(LIBRARY_COLOUR);
      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(
        librarySwatch(LIBRARY_COLOUR),
      );
      expect(await readTokenBinding(harness, 'Width')).toBe(LIBRARY_LENGTH);
      expect(await readPropertyValue(harness, 'Width')).toBe(
        libraryNumberText(LIBRARY_LENGTH),
      );

      // And the layer is still there, still wearing it. A break that blanked
      // the paint, or dropped the node, would leave every readout above saying
      // exactly what it says now.
      expectSamePixel(
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle),
        painted,
        'deleting a Set must leave the layers it drove painted as they were',
      );

      // Nothing exploded: the editor still answers about another layer, and the
      // Sets that survived are still there to be shown.
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(UNBOUND);
      await showTokenSet(harness, TOKENS_LIBRARY_SETS.primitives.name);
    });
  });

  it('TOK-CASCADE-004 — an active Token Theme overrides the Set statuses set by hand', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await foundSetHolding(harness, THEMED.set, THEMED.path, THEMED.hex);

      // Switched off BY HAND, and before any Theme exists. The order is the
      // product's own: asserting a manual status IS the act of saying the
      // document no longer derives them, so it clears every active Theme —
      // doing this second would undo the very thing under test.
      await toggleOnlyTokenSetStatus(harness, 'enabled');

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, THEMED.path);

      // The precondition, stated rather than assumed: a Set switched off is a
      // Set whose Tokens can go nowhere.
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(UNBOUND);
      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(
        SEEDED_FIRST_FILL,
      );

      const manager = await openTokenThemeManager(harness);
      await authorTokenTheme(harness, manager, {
        group: 'Mode',
        name: 'Full',
        enables: [THEMED.set],
      });
      await closeTokenThemeManager(harness, manager);

      await activateTokenThemes(harness, ['Full']);

      // The row inside Manage sets says so itself: nobody touched the pill,
      // and it now reads Enabled because the active Theme decides, and the
      // hand-set fallback only decides while no Theme does.
      await withTokenSetManager(harness, async () => {
        await waitForUniqueByAccessibleName(
          harness.target,
          harness.automationProfile,
          `Set status: ${TOKEN_SET_STATUS_LABEL.enabled}`,
        );
      });

      await applyToken(harness, THEMED.path);

      await waitForTokenBinding(harness, FILL_COLOUR, THEMED.path);
      await waitForPropertyValue(harness, FILL_COLOUR, THEMED.hex);
      expectSamePixel(
        await harness.editor.canvas.waitForNodePixel(
          TOKENS_FIXTURE.rectangle,
          rectangleComposite(THEMED.hex),
          { tolerance: PIXEL_TOLERANCE },
        ),
        rectangleComposite(THEMED.hex),
        'a Set the active Theme switches on is a Set whose Tokens apply',
      );
    });
  });

  it('TOK-CASCADE-005 — two Token Theme Groups are active at once, each deciding its own Sets', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);
      await foundSetHolding(harness, SURFACE.set, SURFACE.path, SURFACE.hex);
      await foundSetHolding(harness, ACCENT.set, ACCENT.path, ACCENT.hex);

      // Two Groups, one Theme each. A Group is made by NAMING one, so two
      // different names make two Groups — and a Group holds at most one active
      // Theme, which is what makes these two independent rather than exclusive.
      const manager = await openTokenThemeManager(harness);
      await authorTokenTheme(harness, manager, {
        group: SURFACE.group,
        name: SURFACE.theme,
        enables: [SURFACE.set],
      });
      await authorTokenTheme(harness, manager, {
        group: ACCENT.group,
        name: ACCENT.theme,
        enables: [ACCENT.set],
      });
      await closeTokenThemeManager(harness, manager);

      // ONE Group active. Every Set starts off under an active Theme and is
      // raised only by a Theme that names it, so `Accent` — which nobody
      // switched off — is off, because no active Theme speaks for it.
      await activateTokenThemes(harness, [SURFACE.theme]);

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await showTokenSet(harness, SURFACE.set);
      await applyToken(harness, SURFACE.path);
      await waitForTokenBinding(harness, FILL_COLOUR, SURFACE.path);
      await waitForPropertyValue(harness, FILL_COLOUR, SURFACE.hex);

      await showTokenSet(harness, ACCENT.set);
      await applyToken(harness, ACCENT.path);
      expect(await readTokenBinding(harness, FILL_COLOUR)).toBe(SURFACE.path);
      expect(await readPropertyValue(harness, FILL_COLOUR)).toBe(SURFACE.hex);

      // The SECOND Group joins the first rather than replacing it: they answer
      // for different Sets, so switching one on cannot switch the other's off.
      await activateTokenThemes(harness, [ACCENT.theme]);

      await applyToken(harness, ACCENT.path);
      await waitForTokenBinding(harness, FILL_COLOUR, ACCENT.path);
      await waitForPropertyValue(harness, FILL_COLOUR, ACCENT.hex);

      // …and the first Group is still deciding for its own Set, which is the
      // whole of "independently": a second Set, still reachable, on a layer the
      // first case never touched.
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      await showTokenSet(harness, SURFACE.set);
      await applyToken(harness, SURFACE.path);
      await waitForTokenBinding(harness, FILL_COLOUR, SURFACE.path);
      await waitForPropertyValue(harness, FILL_COLOUR, SURFACE.hex);
    });
  });
});
