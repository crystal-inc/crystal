import { browser, expect } from '@wdio/globals';

import {
  findAllByAccessibleName,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import type { DialogHarness } from '../../../harness/editor/dialog.ts';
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
  applyTokenFromMenu,
  authorToken,
  createTokenSet,
  prepareTokensScenario,
  readPropertyValue,
  readTokenBinding,
  runTokensCase,
  selectNode,
  tokenChipBounds,
  waitForPropertyValue,
  waitForTokenBinding,
} from './_tokensTestKit.ts';

/**
 * The fourteen edge cases of the Token domain — the places where applying a
 * Token is not simply "the value lands on the property".
 *
 * Unlike every sibling Tokens spec, this file prepares the scenario PER CASE
 * rather than once in `before()`. Each case here starts from its own condition
 * — one needs an already-bound node, one needs a hand-typed value, one needs a
 * shape that has only just been drawn — so a shared prepared state would turn
 * the file into a test of the order its cases happen to run in.
 */

const CORE_SET = 'Core';

/** How far two sampled colours may drift and still be the same paint. */
const PIXEL_TOLERANCE = 8;

/** The affordance an UNBOUND colour property offers instead of a binding. */
const BIND_COLOUR_AFFORDANCE = 'Bind color token';

/** Rows the Token chip's own context menu offers besides the apply targets. */
const EDIT_TOKEN_ROW = 'Edit…';
const DELETE_TOKEN_ROW = 'Delete Token';

/** How the Token form names itself while it is editing an existing Token. */
const EDIT_TOKEN_DIALOG = 'Edit Token';
/** …and how the delete confirmation names itself. */
const DELETE_TOKEN_DIALOG = 'Delete Token';

const SAVE = 'Save';

/** The seeded `Rectangle`'s three colour properties, as the panel reports them. */
const SEEDED_RECTANGLE = {
  firstFill: '#3366ff',
  secondFill: '#ffffff',
  stroke: '#000000',
  width: '190',
  height: '130',
} as const;

// ── Preparation ─────────────────────────────────────────────────────────────

/**
 * The starting condition every case here shares: the prepared scene, both
 * panels open, and one empty Token Set to write into. Everything a case needs
 * BEYOND that — the Tokens, the selection, the binding — the case states for
 * itself, because that is the thing it is about.
 */
async function prepare(harness: Harness): Promise<void> {
  await prepareTokensScenario(harness);
  await createTokenSet(harness, CORE_SET);
}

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
 * How many colour properties of the selected node are still UNBOUND.
 *
 * A bound colour row replaces its "bind" affordance with the Token's own pill,
 * so the count IS the answer to "is this property driven by a Token" — and it
 * is the only form of that answer the inspector publishes for a paint. Unlike
 * every other property, `fill.paint` and `stroke.paint` have no
 * `Token binding: <field>` readout to interrogate (see the report).
 */
async function unboundColourProperties(harness: Harness): Promise<number> {
  const affordances = await findAllByAccessibleName(
    harness.target,
    harness.automationProfile,
    BIND_COLOUR_AFFORDANCE,
    browser,
  );
  return affordances.length;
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

/**
 * The colour the `Rectangle` fixture renders when its FIRST fill is `hex`.
 *
 * The fixture stacks a 20% white tint over that first fill, and fills paint in
 * array order, so what the canvas shows is the composite — never the authored
 * colour on its own. Stating the blend here rather than hard-coding the result
 * keeps the arithmetic next to the reason for it.
 */
function rectangleComposite(hex: string): CanvasPixel {
  const parsed = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (parsed === null) {
    throw new Error(`Expected a six-digit hex colour, received ${JSON.stringify(hex)}`);
  }
  const tint = (channel: string): number =>
    Math.round(0.8 * Number.parseInt(channel, 16) + 0.2 * 255);
  return Object.freeze({
    r: tint(parsed[1] ?? ''),
    g: tint(parsed[2] ?? ''),
    b: tint(parsed[3] ?? ''),
    a: 255,
  });
}

// ── The Token's own context menu ────────────────────────────────────────────

/**
 * Open one Token's form through the chip's own menu, the way a designer edits
 * a Token they can see.
 *
 * The returned {@link DialogHarness} is what makes this usable WHILE A NODE IS
 * SELECTED: the form's fields are called `Name` and `Value`, and so are the
 * inspector's, so a document-scoped lookup can only call that an ambiguity.
 */
async function openTokenForm(
  harness: Harness,
  path: string,
): Promise<DialogHarness> {
  await harness.editor.contextMenu.openAt(await tokenChipBounds(harness, path));
  await harness.editor.contextMenu.select([EDIT_TOKEN_ROW]);
  const form = harness.editor.dialog(EDIT_TOKEN_DIALOG);
  await form.waitForOpen();
  return form;
}

/** Commit the open Token form and settle on it closing. */
async function saveTokenForm(
  harness: Harness,
  form: DialogHarness,
): Promise<void> {
  await (await harness.editor.property(SAVE)).click();
  await form.waitForClosed();
}

/** Delete one Token through its chip, confirming as the product asks. */
async function deleteToken(harness: Harness, path: string): Promise<void> {
  await harness.editor.contextMenu.openAt(await tokenChipBounds(harness, path));
  await harness.editor.contextMenu.select([DELETE_TOKEN_ROW]);
  const confirmation = harness.editor.dialog(DELETE_TOKEN_DIALOG);
  await confirmation.waitForOpen();
  await (await harness.editor.property('Delete')).click();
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

/**
 * Give the Token whose form is open a lighten modifier.
 *
 * A Token's modifier lives exactly where a node's does: behind the colour
 * picker's "Advanced" disclosure. Choosing a TYPE is what creates the modifier
 * — there is no separate "add" — and the amount lands on the field the type
 * brings with it.
 *
 * The picker is dismissed by pressing into the form's own `Name` field rather
 * than with Escape: the two overlays share no floating tree, so one Escape
 * would close the form as well and take the draft with it.
 */
async function addLightenModifier(
  harness: Harness,
  form: DialogHarness,
  amount: string,
): Promise<void> {
  await (await harness.editor.property('Edit token color')).click();
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Color picker',
  );
  await (await harness.editor.property('Show advanced color options')).click();
  await (await harness.editor.property('Lighten')).click();
  await (await harness.editor.property('Amount')).setValue(amount);
  await (await form.property('Name')).click();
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
  it('TOK-EDGE-001 — applying the same Token to the same property a second time unbinds it', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'color',
        path: 'color.brand',
        value: '#FF00FF',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      const before = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );
      expect(await unboundColourProperties(harness)).toBe(3);

      await applyToken(harness, 'color.brand');

      // The chosen property moved and its siblings did not — the fixture has a
      // SECOND fill and a stroke precisely so "the colour landed somewhere" is
      // not mistaken for "the colour landed here".
      await waitForPaint(harness, 'fill', 1, '#ff00ff');
      expect(await readPaint(harness, 'fill', 2)).toBe(
        SEEDED_RECTANGLE.secondFill,
      );
      expect(await readPaint(harness, 'stroke', 1)).toBe(
        SEEDED_RECTANGLE.stroke,
      );
      expect(await unboundColourProperties(harness)).toBe(2);

      const bound = await harness.editor.canvas.waitForNodePixel(
        TOKENS_FIXTURE.rectangle,
        rectangleComposite('#ff00ff'),
        { tolerance: PIXEL_TOLERANCE },
      );
      expectDifferentPixel(
        bound,
        before,
        'applying a colour Token must repaint the shape',
      );
      expectSamePixel(
        bound,
        rectangleComposite('#ff00ff'),
        'the canvas must show the Token colour under the fixture tint',
      );

      await applyToken(harness, 'color.brand');

      // Unbinding releases the PROPERTY, not the value: the fill keeps the
      // colour the Token last wrote, and is simply no longer driven by it.
      await waitForPaint(harness, 'fill', 1, '#ff00ff');
      expect(await unboundColourProperties(harness)).toBe(3);
    });
  });

  it('TOK-EDGE-002 — a partly bound fan-out binds what is missing instead of unbinding what is there', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'sizing',
        path: 'size.card',
        value: '120',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      // One leg of the fan-out, chosen explicitly.
      await applyTokenFromMenu(harness, 'size.card', ['Width']);
      await waitForTokenBinding(harness, 'Width', 'size.card');
      expect(await readTokenBinding(harness, 'Height')).toBe(UNBOUND);
      await waitForPropertyValue(harness, 'Width', '120');
      expect(await readPropertyValue(harness, 'Height')).toBe(
        SEEDED_RECTANGLE.height,
      );

      // The plain click now completes the fan-out. It does NOT read the one
      // bound leg as "already applied" and undo it.
      await applyToken(harness, 'size.card');
      await waitForTokenBinding(harness, 'Height', 'size.card');
      expect(await readTokenBinding(harness, 'Width')).toBe('size.card');
      await waitForPropertyValue(harness, 'Height', '120');
    });
  });

  it('TOK-EDGE-003 — a second Token applied to the same property replaces the first', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.small',
        value: '40',
      });
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.large',
        value: '80',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);

      await applyToken(harness, 'size.small');
      await waitForTokenBinding(harness, 'Width', 'size.small');
      await waitForPropertyValue(harness, 'Width', '40');

      await applyToken(harness, 'size.large');
      await waitForTokenBinding(harness, 'Width', 'size.large');
      await waitForPropertyValue(harness, 'Width', '80');
    });
  });

  it('TOK-EDGE-004 — typing a value by hand releases the property from its Token', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.small',
        value: '40',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'size.small');
      await waitForTokenBinding(harness, 'Width', 'size.small');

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
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.small',
        value: '40',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'size.small');
      await waitForTokenBinding(harness, 'Width', 'size.small');
      await waitForPropertyValue(harness, 'Width', '40');

      await harness.input.keyboard.press('Meta+z');
      await waitForTokenBinding(harness, 'Width', UNBOUND);
      await waitForPropertyValue(harness, 'Width', SEEDED_RECTANGLE.width);

      await harness.input.keyboard.press('Meta+Shift+z');
      await waitForTokenBinding(harness, 'Width', 'size.small');
      await waitForPropertyValue(harness, 'Width', '40');
    });
  });

  it('TOK-EDGE-006 — a Token that references another resolves through the chain', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.base',
        value: '16',
      });
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.alias',
        value: '{size.base}',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'size.alias');

      // The property is bound to the alias — not silently to what it points at
      // — and still carries the value the chain ends on.
      await waitForTokenBinding(harness, 'Width', 'size.alias');
      await waitForPropertyValue(harness, 'Width', '16');
    });
  });

  it('TOK-EDGE-007 — a Token written as arithmetic resolves to the computed value', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'dimension',
        path: 'spacing.base',
        value: '8',
      });
      await authorToken(harness, {
        type: 'dimension',
        path: 'spacing.double',
        value: '{spacing.base} * 2',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'spacing.double');

      await waitForTokenBinding(harness, 'Width', 'spacing.double');
      await waitForPropertyValue(harness, 'Width', '16');
    });
  });

  it('TOK-EDGE-008 — a colour Token carrying a modifier renders the modified colour', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'color',
        path: 'color.base',
        value: '#3355AA',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'color.base');
      await waitForPaint(harness, 'fill', 1, '#3355aa');
      const unmodified = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );

      const form = await openTokenForm(harness, 'color.base');
      await addLightenModifier(harness, form, '0.3');
      await saveTokenForm(harness, form);

      const modified = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );
      expectDifferentPixel(
        modified,
        unmodified,
        'a lighten modifier must reach the canvas',
      );
      // Deliberately NOT an exact expected colour: `lighten` shifts OKLCH
      // lightness, and a spec that recomputed that arithmetic would only be
      // testing its own copy of it. What the product promises is that the
      // canvas shows the MODIFIED colour, and lighter is what lighter means.
      expect(brightness(modified)).toBeGreaterThan(brightness(unmodified));
      // The panel agrees: the bound fill no longer holds the authored colour.
      expect(await readPaint(harness, 'fill', 1)).not.toBe('#3355aa');
    });
  });

  it('TOK-EDGE-009 — editing a Token value updates every property bound to it', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.small',
        value: '40',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'size.small');
      await waitForPropertyValue(harness, 'Width', '40');

      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      await applyToken(harness, 'size.small');
      await waitForPropertyValue(harness, 'Width', '40');

      // Edited with a node still selected — which is the whole point: nobody
      // deselects before changing a Token, and the two surfaces name their
      // fields the same.
      const form = await openTokenForm(harness, 'size.small');
      await (await form.property('Value')).setValue('80');
      await saveTokenForm(harness, form);

      await waitForPropertyValue(harness, 'Width', '80');
      expect(await readTokenBinding(harness, 'Width')).toBe('size.small');

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await waitForPropertyValue(harness, 'Width', '80');
      expect(await readTokenBinding(harness, 'Width')).toBe('size.small');
    });
  });

  it('TOK-EDGE-010 — switching Theme gives a different value on the same untouched binding', async () => {
    await runTokensCase(async (harness) => {
      await prepareTokensScenario(harness);

      // Two Sets holding the SAME path with different colours. Which one a
      // binding resolves against is the Theme's decision, not the binding's.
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

      await (await harness.editor.property('Add theme')).click();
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

      const themes = await harness.editor.property('Active themes');
      await themes.chooseOption('Second');

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'color.bg');
      await waitForPaint(harness, 'fill', 1, '#0000ff');
      const underSecond = await harness.editor.canvas.nodePixel(
        TOKENS_FIXTURE.rectangle,
      );

      // Nothing is applied again — only the active Theme changes.
      await (await harness.editor.property('Active themes')).chooseOption(
        'First',
      );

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
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.small',
        value: '40',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'size.small');
      await waitForTokenBinding(harness, 'Width', 'size.small');

      const form = await openTokenForm(harness, 'size.small');
      await (await form.property('Name')).setValue('size.compact');
      await saveTokenForm(harness, form);

      // The binding followed the name, and the value it was driving never moved
      // — tidying names is not an edit to the design.
      await waitForTokenBinding(harness, 'Width', 'size.compact');
      expect(await readPropertyValue(harness, 'Width')).toBe('40');
    });
  });

  it('TOK-EDGE-012 — deleting a used Token leaves the binding visible rather than failing silently', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'dimension',
        path: 'size.small',
        value: '40',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await applyToken(harness, 'size.small');
      await waitForTokenBinding(harness, 'Width', 'size.small');

      await deleteToken(harness, 'size.small');

      // The Token is gone from the panel…
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        'small',
      );
      // …and the node still SAYS what it is asking for. A deleted Token becomes
      // a broken reference the designer can see and repair, not a property that
      // quietly kept a value nobody can trace.
      expect(await readTokenBinding(harness, 'Width')).toBe('size.small');
      expect(await readPropertyValue(harness, 'Width')).toBe('40');

      // Nothing exploded: the editor still answers about another node.
      await selectNode(harness, [TOKENS_FIXTURE.shadowed]);
      expect(await readTokenBinding(harness, 'Width')).toBe(UNBOUND);
    });
  });

  it('TOK-EDGE-013 — a Token applies to a shape that has only just been drawn', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'color',
        path: 'color.brand',
        value: '#FF00FF',
      });

      // Drawn into the pocket the fixture leaves below `Text` — the one patch
      // of canvas that is both empty and clear of the editor's floating chrome,
      // which the scenario reserves for exactly this. Ending level with the
      // Auto Frame keeps the drag well above the AI prompt on the short window.
      //
      // An ELLIPSE rather than a rectangle only because the prepared scene
      // already contains a node called `Rectangle`, and two nodes answering to
      // one name make the canvas unaddressable. The regression this case exists
      // for is not about rectangles: a fill's `referenceId` is stamped lazily,
      // so a shape nobody has touched yet could pass the "can this be applied"
      // question and then be written nothing at all.
      const text = await (
        await harness.editor.node(TOKENS_FIXTURE.text)
      ).bounds();
      const autoFrame = await (
        await harness.editor.node(TOKENS_FIXTURE.autoFrame)
      ).bounds();
      const bandTop = text.y + text.height + 8;
      const bandBottom = autoFrame.y + autoFrame.height - 8;

      await harness.editor.selectTool('ellipse');
      await harness.editor.dragCanvas(
        { x: text.x + 20, y: bandTop },
        { x: text.x + 90, y: bandBottom },
      );
      await harness.editor.waitForSelectedNames(['Ellipse']);

      // Untouched: no property edited, no fill opened, nothing that would make
      // the fill acquire an identity before the Token needs one.
      expect(await unboundColourProperties(harness)).toBe(1);

      await applyToken(harness, 'color.brand');

      await waitForPaint(harness, 'fill', 1, '#ff00ff');
      expect(await unboundColourProperties(harness)).toBe(0);
      expectSamePixel(
        await harness.editor.canvas.waitForNodePixel(
          'Ellipse',
          { r: 255, g: 0, b: 255, a: 255 },
          { tolerance: PIXEL_TOLERANCE },
        ),
        { r: 255, g: 0, b: 255, a: 255 },
        'the freshly drawn shape must actually be repainted, not merely reported bound',
      );
    });
  });

  it('TOK-EDGE-014 — a gradient fill is not a colour target, so the colour falls through to the next solid paint', async () => {
    await runTokensCase(async (harness) => {
      await prepare(harness);
      await authorToken(harness, {
        type: 'color',
        path: 'color.brand',
        value: '#FF00FF',
      });
      await authorToken(harness, {
        type: 'color',
        path: 'color.accent',
        value: '#00AA55',
      });

      await selectNode(harness, [TOKENS_FIXTURE.rectangle]);
      await makeFirstFillGradient(harness);

      // The rule this case holds, read off `collectAvailableTargets`: a fill
      // offers `fill.paint` ONLY while its paint is solid, and the default for
      // a colour Token is the first offer in collection order — fills, then
      // strokes, then shadow colours. With the first fill turned into a
      // gradient the first offer is the SECOND fill, not the stroke.
      await applyToken(harness, 'color.brand');
      await waitForPaint(harness, 'fill', 2, '#ff00ff');
      expect(await readPaint(harness, 'stroke', 1)).toBe(
        SEEDED_RECTANGLE.stroke,
      );

      // With no solid fill left at all, the same rule reaches past the fills
      // entirely and the colour lands on the stroke.
      await harness.editor.appearance('fill').item(2).remove();
      await harness.editor.appearance('fill').waitForCount(1);

      await applyToken(harness, 'color.accent');
      await waitForPaint(harness, 'stroke', 1, '#00aa55');
    });
  });
});
