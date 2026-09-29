import { expect } from '@wdio/globals';

import {
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../harness/editor/visual/canvasPixels.ts';
import type { Harness } from '../../../harness/index.ts';
import type { PrepareScenarioOptions } from '../../../harness/core/lifecycle/scenario.ts';
import {
  TOKENS_EMPTY_CANVAS_VIEWPORT,
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_CASES,
  UNBOUND,
  activateTokenThemes,
  applyToken,
  applyTokenFromMenu,
  authorToken,
  createTokenSet,
  libraryNumberText,
  librarySwatch,
  libraryTokenOfType,
  openTokenForm,
  openTokenThemeManager,
  prepareTokensLibrary,
  prepareTokensScenario,
  readBoundTokenPillTitle,
  readPropertyValue,
  readTokenBinding,
  readTokenChipLines,
  rectangleComposite,
  runTokensCase,
  saveTokenForm,
  selectNode,
  solidPixel,
  tokenBindingControl,
  tokenChipControl,
  unbindToken,
  waitForPropertyValue,
  waitForTokenBinding,
  waitForTokenChipAbsent,
} from './_tokensTestKit.ts';

/**
 * The fifteen edge cases of the Token domain — the places where applying a
 * Token is not simply "the value lands on the property".
 *
 * Unlike every sibling Tokens spec, this file prepares the scenario PER CASE
 * rather than once in `before()`. Each case here starts from its own condition
 * — one needs an already-bound node, one needs a hand-typed value, one needs a
 * shape that has only just been drawn — so a shared prepared state would turn
 * the file into a test of the order its cases happen to run in.
 *
 * ## Which half of a case is seeded, and which is performed
 *
 * The starting VOCABULARY is seeded: every case below opens on the
 * `tokens-library` scenario, which already holds a Token of each type plus the
 * reference, the modifier and the arithmetic. What a case then DOES through the
 * real UI is whatever it is about.
 *
 * Six cases are about authoring or editing a Token, so they keep driving the
 * modal, the rename field, the delete confirmation, the shape tool or the
 * colour picker: 009 (editing a value), 011 (renaming), 012 (deleting), 013 (a
 * shape drawn a moment ago), 014 (a fill turned into a gradient) and 015 (two
 * Tokens written to name each other). One case, 010, cannot use the library at
 * all — switching Theme needs two Sets holding the SAME path, and the library's
 * three Sets deliberately share none — so it opens on `tokens` and writes its
 * own world, which is what it is about.
 */

/** How far two sampled colours may drift and still be the same paint. */
const PIXEL_TOLERANCE = 8;

/** Rows the Token chip's own context menu offers besides the apply targets. */
const DELETE_TOKEN_ROW = 'Delete';

/** How the delete confirmation names itself. */
const DELETE_TOKEN_DIALOG = 'Delete Token';

/** The Token colour picker, as the Token form names its two controls. */
const EDIT_TOKEN_COLOR = 'Edit token color';
const HEX_COLOR = 'Hex color';

const SAVE = 'Save';

/** The seeded `Rectangle`'s colour properties and box, as the panel reports them. */
const SEEDED_RECTANGLE = {
  firstFill: '#3366ff',
  secondFill: '#ffffff',
  stroke: '#000000',
  width: '190',
  height: '130',
} as const;

/** The seeded Tokens these cases reach for, by what each one is FOR. */
const BRAND_COLOUR = TOKENS_LIBRARY_CASES.folderMember;
const ACCENT_COLOUR = TOKENS_LIBRARY_CASES.folderSibling;
const ALIASED_COLOUR = TOKENS_LIBRARY_CASES.reference;
const MODIFIED_COLOUR = TOKENS_LIBRARY_CASES.modifier;
const ARITHMETIC = TOKENS_LIBRARY_CASES.arithmetic;
const LENGTH = libraryTokenOfType('dimension').path;
const COUNT = libraryTokenOfType('number').path;
const SIZING = libraryTokenOfType('sizing').path;

/** The two Tokens the cycle case writes, each naming the other. */
const CYCLE_A = 'cycle.first';
const CYCLE_B = 'cycle.second';

/** How a chip reports a value the resolver could not work out. */
/** The start of an unresolved chip's resolution line (a reason may follow). */
const UNRESOLVED = 'Resolved: unresolved';

/** Whether a chip's tooltip reports it as unresolved. */
function reportsUnresolved(lines: readonly string[]): boolean {
  return lines.some((line) => line.startsWith(UNRESOLVED));
}

/** The colour controls of the seeded `Rectangle`, in paint order. */
const FILL_1_COLOR = 'Fill 1 color';
const FILL_2_COLOR = 'Fill 2 color';
const STROKE_1_COLOR = 'Stroke 1 color';

// ── Preparation ─────────────────────────────────────────────────────────────

/**
 * The starting condition most cases here share: the prepared scene, both panels
 * open, and the seeded Token library on show. Everything a case needs BEYOND
 * that — the selection, the binding, the edit — the case states for itself,
 * because that is the thing it is about.
 */
async function prepare(
  harness: Harness,
  options?: PrepareScenarioOptions,
): Promise<void> {
  await prepareTokensLibrary(harness, options);
}

/**
 * Where to drag a shape the document does not already contain, once
 * {@link TOKENS_EMPTY_CANVAS_VIEWPORT} has cleared the canvas.
 *
 * Screen coordinates, measured at the 1200 x 608 viewport these specs run in:
 * the free column runs from x 690 (the Layers card's right edge) to x 918 (the
 * inspector's left), and from y 42 (below the top bar) to y 438 (the AI
 * composer's container, which takes pointer events across the whole canvas
 * width and not merely under its visible card). This 80 x 80 box sits well
 * inside all four.
 */
const FRESH_SHAPE_DRAG = {
  from: { x: 720, y: 110 },
  to: { x: 800, y: 190 },
} as const;

// ── Reading colour back ─────────────────────────────────────────────────────

function paintSwatch(
  harness: Harness,
  kind: 'fill' | 'stroke',
  position: number,
) {
  return harness.editor.appearance(kind).item(position).control('color');
}

async function readPaint(
  harness: Harness,
  kind: 'fill' | 'stroke',
  position: number,
): Promise<string> {
  return (await paintSwatch(harness, kind, position)).value();
}

async function waitForPaint(
  harness: Harness,
  kind: 'fill' | 'stroke',
  position: number,
  expected: string,
): Promise<void> {
  await (await paintSwatch(harness, kind, position)).waitForValue(expected);
}

/**
 * What each of the selected node's three colour properties is driven by.
 *
 * A colour publishes the same `Token binding: <property>` pair every other
 * property does — the name says WHICH property, the value says to what, or
 * `unbound` — so "is this fill driven by a Token" is one reading rather than a
 * count of affordances.
 */
async function colourBindings(
  harness: Harness,
): Promise<Readonly<Record<string, string>>> {
  return {
    [FILL_1_COLOR]: await readTokenBinding(harness, FILL_1_COLOR),
    [FILL_2_COLOR]: await readTokenBinding(harness, FILL_2_COLOR),
    [STROKE_1_COLOR]: await readTokenBinding(harness, STROKE_1_COLOR),
  };
}

// ── Pixels ──────────────────────────────────────────────────────────────────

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

function brightness(pixel: CanvasPixel): number {
  return pixel.r + pixel.g + pixel.b;
}

// ── The Token's own context menu ────────────────────────────────────────────

/**
 * Rewrite the colour a Token holds, through the picker its swatch opens.
 *
 * The picker is left OPEN, exactly as the authoring kit leaves it: pressing into
 * the form's own Name field does not close it, and Escape closes the picker AND
 * the form under it, taking the unsaved draft along. Saving unmounts both.
 */
async function editTokenColour(harness: Harness, hex: string): Promise<void> {
  await (await harness.editor.property(EDIT_TOKEN_COLOR)).click();
  const hexField = await harness.editor.property(HEX_COLOR);
  await hexField.setValue(hex);
  await hexField.waitForValue(hex.toUpperCase());
}

/** Delete one Token through its chip, confirming as the product asks. */
async function deleteToken(harness: Harness, path: string): Promise<void> {
  await harness.editor.contextMenu.openOn(
    await tokenChipControl(harness, path),
  );
  await harness.editor.contextMenu.select([DELETE_TOKEN_ROW]);
  const confirmation = harness.editor.dialog(DELETE_TOKEN_DIALOG);
  await confirmation.waitForOpen();
  await (await confirmation.property('Delete')).click();
  await confirmation.waitForClosed();
}

// ── Editing a node's paint ──────────────────────────────────────────────────

/**
 * Turn the selected node's first fill into a gradient, through the inspector's
 * own colour picker.
 *
 * Switching category seeds a linear gradient from the fill's previous colour to
 * black; what matters to the case using it is only that the paint is no longer
 * SOLID. Escape is safe here because no Token form is open — inside the Token
 * form it would close the form with the picker.
 */
async function makeFirstFillGradient(harness: Harness): Promise<void> {
  await (await paintSwatch(harness, 'fill', 1)).click();
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Color picker',
  );
  await (await harness.editor.property('Gradient')).click();
  // The gradient-type chooser exists only once the paint really is a gradient.
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Gradient type',
  );
  await harness.input.keyboard.press('Escape');
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Color picker',
  );
}

// ── Themes ──────────────────────────────────────────────────────────────────

/**
 * Author one Theme that enables exactly one Set, through the real Themes UI.
 *
 * A Theme Group is created by NAMING one — typing a name that does not exist
 * yet makes it, typing one that does joins it — which is why both Themes below
 * are written with the same Group name and end up exclusive of each other.
 *
 * The Set rows are cycled `enabled → reference-only → disabled`, and every Set
 * a Theme has never been told about reads as `disabled`, so one press on a
 * fresh row is what turns it on.
 */
async function authorTheme(
  harness: Harness,
  theme: Readonly<{ group: string; name: string; enables: string }>,
): Promise<void> {
  const manager = harness.editor.dialog('Manage themes');
  await manager.waitForOpen();
  await (await harness.editor.property('New Theme')).click();
  await (await manager.property('Theme Group')).setValue(theme.group);
  await (await manager.property('Theme name')).setValue(theme.name);
  await (await manager.property(theme.enables)).click();
  await (await harness.editor.property(SAVE)).click();
  // The form is gone before the next Theme starts — otherwise a second
  // "New Theme" could land on a form the first one has not finished closing.
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Theme Group',
  );
}

// ── The cases ───────────────────────────────────────────────────────────────

describe('editor tokens — edge cases', () => {
  it('TOK-EDGE-001 — applying the same Token a second time leaves it bound, and its ✕ unbinds it', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const before = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );
      expect(await colourBindings(harness)).toEqual({
        [FILL_1_COLOR]: UNBOUND,
        [FILL_2_COLOR]: UNBOUND,
        [STROKE_1_COLOR]: UNBOUND,
      });

      await applyToken(harness, BRAND_COLOUR);

      // The chosen property moved and its siblings did not — the fixture has a
      // SECOND fill and a stroke precisely so "the colour landed somewhere" is
      // not mistaken for "the colour landed here".
      await waitForPaint(harness, 'fill', 1, librarySwatch(BRAND_COLOUR));
      expect(await readPaint(harness, 'fill', 2)).toBe(
        SEEDED_RECTANGLE.secondFill,
      );
      expect(await readPaint(harness, 'stroke', 1)).toBe(
        SEEDED_RECTANGLE.stroke,
      );
      expect(await colourBindings(harness)).toEqual({
        [FILL_1_COLOR]: BRAND_COLOUR,
        [FILL_2_COLOR]: UNBOUND,
        [STROKE_1_COLOR]: UNBOUND,
      });

      const bound = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(librarySwatch(BRAND_COLOUR)),
        { tolerance: PIXEL_TOLERANCE },
      );
      expectDifferentPixel(
        bound,
        before,
        'applying a colour Token must repaint the shape',
      );
      expectSamePixel(
        bound,
        rectangleComposite(librarySwatch(BRAND_COLOUR)),
        'the canvas must show the Token colour under the fixture tint',
      );

      await applyToken(harness, BRAND_COLOUR);

      // A second click is not an undo: the property stays bound to the Token.
      await waitForTokenBinding(harness, FILL_1_COLOR, BRAND_COLOUR);
      expect(await readPaint(harness, 'fill', 1)).toBe(
        librarySwatch(BRAND_COLOUR),
      );

      // The pill's ✕ is how a Token comes off the selection.
      await unbindToken(harness, BRAND_COLOUR);
      await waitForTokenBinding(harness, FILL_1_COLOR, UNBOUND);
      expect(await readPaint(harness, 'fill', 1)).toBe(
        librarySwatch(BRAND_COLOUR),
      );
    });
  });

  it('TOK-EDGE-002 — a partly bound fan-out binds what is missing instead of unbinding what is there', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // One leg of the fan-out, chosen explicitly.
      await applyTokenFromMenu(harness, SIZING, ['Width']);
      await waitForTokenBinding(harness, 'Width', SIZING);
      expect(await readTokenBinding(harness, 'Height')).toBe(UNBOUND);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(SIZING));
      expect(await readPropertyValue(harness, 'Height')).toBe(
        SEEDED_RECTANGLE.height,
      );

      // The plain click now completes the fan-out. It does NOT read the one
      // bound leg as "already applied" and undo it.
      await applyToken(harness, SIZING);
      await waitForTokenBinding(harness, 'Height', SIZING);
      expect(await readTokenBinding(harness, 'Width')).toBe(SIZING);
      await waitForPropertyValue(harness, 'Height', libraryNumberText(SIZING));
    });
  });

  it('TOK-EDGE-003 — a second Token applied to the same property replaces the first', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // Two Tokens of different types whose default is the same property: a
      // width answers to exactly one of them at a time.
      await applyToken(harness, LENGTH);
      await waitForTokenBinding(harness, 'Width', LENGTH);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(LENGTH));

      await applyToken(harness, COUNT);
      await waitForTokenBinding(harness, 'Width', COUNT);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(COUNT));
    });
  });

  it('TOK-EDGE-004 — typing a value by hand releases the property from its Token', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, LENGTH);
      await waitForTokenBinding(harness, 'Width', LENGTH);

      await (await harness.editor.property('Width')).setNumber(123);

      await waitForTokenBinding(harness, 'Width', UNBOUND);
      await waitForPropertyValue(harness, 'Width', '123');
      // The Token itself is untouched — only this node stopped listening to it.
      expect(await readTokenBinding(harness, 'Height')).toBe(UNBOUND);
    });
  });

  it('TOK-EDGE-005 — applying a Token is one step in history, and undo puts the property back', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, LENGTH);
      await waitForTokenBinding(harness, 'Width', LENGTH);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(LENGTH));

      await harness.input.keyboard.press('Meta+z');
      await waitForTokenBinding(harness, 'Width', UNBOUND);
      await waitForPropertyValue(harness, 'Width', SEEDED_RECTANGLE.width);

      await harness.input.keyboard.press('Meta+Shift+z');
      await waitForTokenBinding(harness, 'Width', LENGTH);
      await waitForPropertyValue(harness, 'Width', libraryNumberText(LENGTH));
    });
  });

  it('TOK-EDGE-006 — a Token that references another resolves through the chain', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // The seeded alias points into the reference-only Set, so the value it
      // carries exists nowhere a Property could have taken it from directly.
      await applyToken(harness, ALIASED_COLOUR);

      // The property is bound to the alias — not silently to what it points at
      // — and still carries the value the chain ends on.
      await waitForTokenBinding(harness, FILL_1_COLOR, ALIASED_COLOUR);
      await waitForPaint(harness, 'fill', 1, librarySwatch(ALIASED_COLOUR));
      expect(librarySwatch(ALIASED_COLOUR)).not.toBe(
        SEEDED_RECTANGLE.firstFill,
      );
    });
  });

  it('TOK-EDGE-007 — a Token written as arithmetic resolves to the computed value', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);

      // `{primitives.spacing.base} * 2` — an expression over a Token in the
      // reference-only Set, which is a value and not a label.
      await applyToken(harness, ARITHMETIC);

      await waitForTokenBinding(harness, 'Gap', ARITHMETIC);
      await waitForPropertyValue(harness, 'Gap', libraryNumberText(ARITHMETIC));
    });
  });

  it('TOK-EDGE-008 — a colour Token carrying a modifier renders the modified colour', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // The two seeded colours share one base: `MODIFIED_COLOUR` is
      // `ALIASED_COLOUR` lightened. Applying each in turn is what makes the
      // modifier the only difference between the two readings.
      await applyToken(harness, ALIASED_COLOUR);
      await waitForPaint(harness, 'fill', 1, librarySwatch(ALIASED_COLOUR));
      const unmodified = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(librarySwatch(ALIASED_COLOUR)),
        { tolerance: PIXEL_TOLERANCE },
      );

      await applyToken(harness, MODIFIED_COLOUR);

      await waitForTokenBinding(harness, FILL_1_COLOR, MODIFIED_COLOUR);
      await waitForPaint(harness, 'fill', 1, librarySwatch(MODIFIED_COLOUR));
      const modified = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(librarySwatch(MODIFIED_COLOUR)),
        { tolerance: PIXEL_TOLERANCE },
      );
      expectDifferentPixel(
        modified,
        unmodified,
        'a lighten modifier must reach the canvas',
      );
      // Deliberately not recomputed here: `lighten` shifts OKLCH lightness, and
      // a spec that did that arithmetic would only be testing its own copy of
      // it. What the product promises is that the canvas shows the MODIFIED
      // colour, and lighter is what lighter means.
      expect(brightness(modified)).toBeGreaterThan(brightness(unmodified));
      // The panel agrees: the bound fill no longer holds the base colour.
      expect(await readPaint(harness, 'fill', 1)).not.toBe(
        librarySwatch(ALIASED_COLOUR),
      );
    });
  });

  it('TOK-EDGE-009 — editing a Token value updates every property bound to it', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);

      // A COLOUR, and not the length this case used to move. The claim is that
      // the change reaches every SHAPE, and `nodePixel` samples inside the
      // node's own box: a width the shape shrinks to leaves the centre of what
      // remains looking exactly as it did, so the panel could be right and the
      // canvas stale and no sample would ever say so. A colour is visible at
      // the one place the probe can look.
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, BRAND_COLOUR);
      await waitForPaint(harness, 'fill', 1, librarySwatch(BRAND_COLOUR));
      const rectangleBefore = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(librarySwatch(BRAND_COLOUR)),
        { tolerance: PIXEL_TOLERANCE },
      );

      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      await applyToken(harness, BRAND_COLOUR);
      await waitForPaint(harness, 'fill', 1, librarySwatch(BRAND_COLOUR));
      const shadowedBefore = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.shadowed,
        solidPixel(librarySwatch(BRAND_COLOUR)),
        { tolerance: PIXEL_TOLERANCE },
      );

      // The edit itself is the subject, so it runs through the real form — with
      // a node still selected, which is the whole point: nobody deselects
      // before changing a Token, and the two surfaces name their fields the
      // same.
      const edited = '#12b886';
      const form = await openTokenForm(harness, BRAND_COLOUR);
      await editTokenColour(harness, edited);
      await saveTokenForm(form);

      // The shape whose Token was edited while it was selected — panel first,
      // then the picture.
      await waitForPaint(harness, 'fill', 1, edited);
      expect(await readTokenBinding(harness, FILL_1_COLOR)).toBe(BRAND_COLOUR);
      expectDifferentPixel(
        await harness.editor.canvas.waitForNodePixel(
          TOKENS_FIXTURE.shadowed,
          solidPixel(edited),
          { tolerance: PIXEL_TOLERANCE },
        ),
        shadowedBefore,
        'editing a Token must repaint the shape that was bound to it',
      );

      // And the OTHER shape, which nobody has touched since it was bound. This
      // is the half the panel cannot answer on its own: a stale canvas shows
      // the old colour under a readout that already says the new one.
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await waitForPaint(harness, 'fill', 1, edited);
      expect(await readTokenBinding(harness, FILL_1_COLOR)).toBe(BRAND_COLOUR);
      expectDifferentPixel(
        await harness.editor.canvas.waitForNodePixel(
          TOKENS_FIXTURE.rectangle,
          rectangleComposite(edited),
          { tolerance: PIXEL_TOLERANCE },
        ),
        rectangleBefore,
        'a Token edit must reach a shape that was not selected while it was made',
      );
    });
  });

  it('TOK-EDGE-010 — switching Theme gives a different value on the same untouched binding', async () => {
    await runTokensCase(async (harness) => {
      // The ONE case here that cannot start from the seeded library: a Theme
      // decides WHICH Set a path resolves in, so the claim needs two Sets
      // holding the SAME path — and the library's three deliberately share
      // none, because a shadowed path would make every other case ambiguous.
      // So this case founds its own two Sets and writes its own Tokens.
      await prepareTokensScenario(harness);

      await createTokenSet(harness, 'Brand A');
      await authorToken(harness, {
        type: 'color',
        path: 'color.bg',
        value: '#FF0000',
      });
      await createTokenSet(harness, 'Brand B');
      await authorToken(harness, {
        type: 'color',
        path: 'color.bg',
        value: '#0000FF',
      });

      await openTokenThemeManager(harness);
      await authorTheme(harness, {
        group: 'Mode',
        name: 'First',
        enables: 'Brand A',
      });
      await authorTheme(harness, {
        group: 'Mode',
        name: 'Second',
        enables: 'Brand B',
      });
      await harness.input.keyboard.press('Escape');
      await harness.editor.dialog('Manage themes').waitForClosed();

      await activateTokenThemes(harness, ['Second']);

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'color.bg');
      await waitForPaint(harness, 'fill', 1, '#0000ff');
      const underSecond = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );

      // Nothing is applied again — only the active Theme changes.
      await activateTokenThemes(harness, ['First']);

      await waitForPaint(harness, 'fill', 1, '#ff0000');
      const underFirst = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite('#ff0000'),
        { tolerance: PIXEL_TOLERANCE },
      );
      expectDifferentPixel(
        underFirst,
        underSecond,
        'switching Theme must repaint the bound property',
      );
      expectSamePixel(
        underFirst,
        rectangleComposite('#ff0000'),
        'the active Theme decides which Set the path resolves in',
      );
    });
  });

  it('TOK-EDGE-011 — renaming a used Token carries its bindings to the new name', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, LENGTH);
      await waitForTokenBinding(harness, 'Width', LENGTH);

      // Renaming is the subject, so it goes through the Token's own form.
      const renamed = 'dimension.compact';
      const form = await openTokenForm(harness, LENGTH);
      await (await form.property('Name')).typeValue(renamed);
      await saveTokenForm(form);

      // The binding followed the name, and the value it was driving never moved
      // — tidying names is not an edit to the design.
      await waitForTokenBinding(harness, 'Width', renamed);
      expect(await readPropertyValue(harness, 'Width')).toBe(
        libraryNumberText(LENGTH),
      );
    });
  });

  it('TOK-EDGE-012 — deleting a used Token leaves the binding visible rather than failing silently', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // A colour AND a length on the same shape: the length is what the panel
      // answers about, and the colour is what the CANVAS can be asked about.
      // Deleting a Token is a question about the picture too — the shape must
      // keep the paint the Token last gave it rather than reverting to what it
      // had before, or disappearing with the Token.
      await applyToken(harness, SIZING);
      await waitForTokenBinding(harness, 'Width', SIZING);
      await applyToken(harness, BRAND_COLOUR);
      await waitForTokenBinding(harness, FILL_1_COLOR, BRAND_COLOUR);
      const painted = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite(librarySwatch(BRAND_COLOUR)),
        { tolerance: PIXEL_TOLERANCE },
      );

      // Deleting is the subject, so it goes through the chip's own menu and the
      // confirmation the product asks for.
      await deleteToken(harness, SIZING);
      await deleteToken(harness, BRAND_COLOUR);

      // The Tokens are gone from the Tokens panel's list. Only the list: their
      // bindings still name them in the inspector, which is the next claim.
      await waitForTokenChipAbsent(harness, SIZING);
      await waitForTokenChipAbsent(harness, BRAND_COLOUR);
      // …and the node still SAYS what it is asking for. A deleted Token becomes
      // a broken reference the designer can see and repair, not a property that
      // quietly kept a value nobody can trace.
      // Deleting a bound Token is EXPECTED to leave unresolved pills: each
      // still names its path and says it no longer resolves.
      expect(await readTokenBinding(harness, 'Width')).toBe(SIZING);
      expect(
        await readBoundTokenPillTitle(harness, 'Change token for Width'),
      ).toBe(`${SIZING} — unresolved`);
      expect(await readPropertyValue(harness, 'Width')).toBe(
        libraryNumberText(SIZING),
      );
      expect(await readTokenBinding(harness, FILL_1_COLOR)).toBe(BRAND_COLOUR);
      expect(
        await readBoundTokenPillTitle(harness, tokenBindingControl(FILL_1_COLOR)),
      ).toBe(`${BRAND_COLOUR} — unresolved`);
      expect(await readPaint(harness, 'fill', 1)).toBe(
        librarySwatch(BRAND_COLOUR),
      );

      // And the shape is still THERE, still wearing the colour it was given.
      // This is the half a panel reading cannot reach: a broken reference that
      // blanked the paint, or dropped the node out of the scene, would leave
      // every readout above unchanged.
      expectSamePixel(
        await harness.editor.canvas.nodePixel(TOKENS_FIXTURE.rectangle),
        painted,
        'a deleted Token must leave the shape painted as it last was',
      );

      // Nothing exploded: the editor still answers about another node.
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      expect(await readTokenBinding(harness, 'Width')).toBe(UNBOUND);
    });
  });

  it('TOK-EDGE-013 — a Token applies to a shape that has only just been drawn', async () => {
    await runTokensCase(async (harness) => {
      // The document is panned out of frame first, because the fixture's canvas
      // has no room left to draw in — see TOKENS_EMPTY_CANVAS_VIEWPORT. The
      // four subjects stay in the document and stay addressable by name; they
      // are simply not underfoot.
      await prepare(harness, { viewport: TOKENS_EMPTY_CANVAS_VIEWPORT });

      // An ELLIPSE rather than a rectangle only because the prepared scene
      // already contains a node called `Rectangle`, and two nodes answering to
      // one name make the canvas unaddressable. The regression this case exists
      // for is not about rectangles: a fill's `referenceId` is stamped lazily,
      // so a shape nobody has touched yet could pass the "can this be applied"
      // question and then be written nothing at all.
      await harness.editor.selectTool('ellipse');
      await harness.editor.dragCanvas(
        { x: FRESH_SHAPE_DRAG.from.x, y: FRESH_SHAPE_DRAG.from.y },
        { x: FRESH_SHAPE_DRAG.to.x, y: FRESH_SHAPE_DRAG.to.y },
      );
      await harness.editor.waitForSelectedNames(['Ellipse']);

      // Untouched: no property edited, no fill opened, nothing that would make
      // the fill acquire an identity before the Token needs one.
      expect(await readTokenBinding(harness, FILL_1_COLOR)).toBe(UNBOUND);

      await applyToken(harness, BRAND_COLOUR);

      await waitForTokenBinding(harness, FILL_1_COLOR, BRAND_COLOUR);
      await waitForPaint(harness, 'fill', 1, librarySwatch(BRAND_COLOUR));
      const painted = solidPixel(librarySwatch(BRAND_COLOUR));
      expectSamePixel(
        await harness.editor.canvas.waitForNodePixel('Ellipse', painted, {
          tolerance: PIXEL_TOLERANCE,
        }),
        painted,
        'the freshly drawn shape must actually be repainted, not merely reported bound',
      );
    });
  });

  it('TOK-EDGE-014 — a gradient fill is not a colour target, so the colour falls through to the next solid paint', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // Turning the fill into a gradient is the precondition this case is
      // about, so it is performed rather than seeded.
      await makeFirstFillGradient(harness);

      // The rule this case holds, read off `collectAvailableTargets`: a fill
      // offers `fill.paint` ONLY while its paint is solid, and the default for
      // a colour Token is the first offer in collection order — fills, then
      // strokes, then shadow colours. With the first fill turned into a
      // gradient the first offer is the SECOND fill, not the stroke.
      await applyToken(harness, BRAND_COLOUR);
      await waitForPaint(harness, 'fill', 2, librarySwatch(BRAND_COLOUR));
      expect(await readPaint(harness, 'stroke', 1)).toBe(
        SEEDED_RECTANGLE.stroke,
      );

      // With no solid fill left at all, the same rule reaches past the fills
      // entirely and the colour lands on the stroke.
      await harness.editor.appearance('fill').item(2).remove();
      await harness.editor.appearance('fill').waitForCount(1);

      await applyToken(harness, ACCENT_COLOUR);
      await waitForPaint(harness, 'stroke', 1, librarySwatch(ACCENT_COLOUR));
    });
  });

  it('TOK-EDGE-015 — two Tokens that name each other resolve to nothing, visibly', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);

      // The two Tokens are WRITTEN rather than seeded, because the order is the
      // only order a designer could make a cycle in: the first names a Token
      // that does not exist yet — a dangling reference the form accepts, since
      // a reference is resolved when it is read and not when it is typed — and
      // the second closes the loop.
      await authorToken(harness, {
        type: 'dimension',
        path: CYCLE_A,
        value: `{${CYCLE_B}}`,
      });
      await authorToken(harness, {
        type: 'dimension',
        path: CYCLE_B,
        value: `{${CYCLE_A}}`,
      });

      // What the panel SHOWS. A value that cannot be worked out is reported as
      // unresolved on both ends of the loop — not as a number nobody chose, and
      // not as a blank that reads like a Token nobody has finished writing.
      expect(
        reportsUnresolved(await readTokenChipLines(harness, CYCLE_A)),
      ).toBe(true);
      expect(
        reportsUnresolved(await readTokenChipLines(harness, CYCLE_B)),
      ).toBe(true);

      // Putting one on a layer is ALLOWED — its Set is enabled and the panel
      // offers the chip like any other — and the layer is given nothing it was
      // not given before. That is the same answer the product already gives for
      // a Token that is DELETED while something points at it (case 012): the
      // binding stays visible, naming what the layer is asking for, and the
      // value it last had is the value it keeps. A loop is that state from the
      // start, so it would be a third rule for a fourth situation to refuse it —
      // and refusing it silently is what a designer cannot repair.
      //
      // What must NOT happen is a number appearing from nowhere: a value the
      // chain cannot produce is not a value, and writing one would be a fault
      // nobody could trace back to the loop that caused it.
      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const width = await readPropertyValue(harness, 'Width');

      await applyToken(harness, CYCLE_A);

      expect(await readPropertyValue(harness, 'Width')).toBe(width);
      expect(await readTokenBinding(harness, 'Width')).toBe(CYCLE_A);

      // Nothing hung and nothing fell over — which is half of what this case is
      // for. The editor still answers about a different layer, and the panel
      // still holds both chips and still says what it said about them.
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      expect(await readTokenBinding(harness, 'Width')).toBe(UNBOUND);
      expect(
        reportsUnresolved(await readTokenChipLines(harness, CYCLE_B)),
      ).toBe(true);
    });
  });
});
