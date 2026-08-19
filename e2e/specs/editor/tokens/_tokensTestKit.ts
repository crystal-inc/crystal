import { browser } from '@wdio/globals';

import {
  accessibleElementBounds,
  findAllByAccessibleName,
  findAllElements,
  isRetryableElementLookupError,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import type { Rect } from '../../../harness/core/input/input.ts';
import {
  observedValue,
  retryableObservation,
  waitUntil,
  waitUntilValue,
} from '../../../harness/core/wait.ts';
import type { LayerPath } from '../../../harness/editor/layers.ts';
import { createHarness, type Harness } from '../../../harness/index.ts';

/**
 * The Tokens domain, said in the acts a designer performs: open the panel,
 * found a Set, write a Token, choose a shape, put the Token on it, and read
 * back what the panel now says.
 *
 * It lives BESIDE the specs rather than in `harness/` because every one of
 * those acts is a semantic command — "author a Token of type X" is a sentence
 * about this product, and the harness is deliberately about physical input,
 * accessible lookup, waits and lifecycle instead. Same split, same reason, as
 * `creation/text/_textPropertiesTestKit.ts`.
 *
 * Everything here observes only what a designer observes: accessible names,
 * control values, the tooltip a chip carries, and the WAI-ARIA menu roles the
 * context-menu harness already reads. That last route is DOM-borne, so this kit
 * — like `harness.editor.contextMenu` — belongs to the two profiles that
 * observe the document itself (`web-chromium`, `macos-embedded`) and not to the
 * macOS accessibility bridge.
 */

// ── The type catalog ────────────────────────────────────────────────────────

/**
 * The 17 concrete Token types, in registry order.
 *
 * A deliberate MIRROR of `packages/engine/src/tokens/registry.ts` rather than an
 * import of it: the E2E workspace depends on no product package (see
 * `e2e/package.json`), the same way `harness/core/lifecycle/scenario.ts` mirrors
 * the scenario ids. Adding a type to the registry means adding it here and to
 * {@link TOKEN_TYPE_LABEL}, and the `satisfies` below is what refuses a
 * half-done edit.
 */
export type TokenType =
  | 'color'
  | 'number'
  | 'dimension'
  | 'opacity'
  | 'sizing'
  | 'spacing'
  | 'borderRadius'
  | 'strokeWidth'
  | 'fontSize'
  | 'letterSpacing'
  | 'fontFamily'
  | 'fontWeight'
  | 'textCase'
  | 'textDecoration'
  | 'typography'
  | 'shadow'
  | 'stroke';

/** The Token types whose value is a GROUP of fields rather than one control. */
export type CompositeTokenType = 'typography' | 'shadow' | 'stroke';

/** The Token types whose value is authored through a single control. */
export type ScalarTokenType = Exclude<TokenType, CompositeTokenType>;

/**
 * How the panel NAMES each type — the registry's own `label`, which is what the
 * type group's create action is called (`Add <label> token`).
 */
export const TOKEN_TYPE_LABEL = {
  color: 'Color',
  number: 'Number',
  dimension: 'Dimension',
  opacity: 'Opacity',
  sizing: 'Sizing',
  spacing: 'Spacing',
  borderRadius: 'Border radius',
  strokeWidth: 'Stroke width',
  fontSize: 'Font size',
  letterSpacing: 'Letter spacing',
  fontFamily: 'Font family',
  fontWeight: 'Font weight',
  textCase: 'Text case',
  textDecoration: 'Text decoration',
  typography: 'Typography',
  shadow: 'Shadow',
  stroke: 'Stroke',
} as const satisfies Record<TokenType, string>;

/** Every registered type, in registry order — the catalog a matrix iterates. */
export const TOKEN_TYPES: readonly TokenType[] = Object.freeze(
  Object.keys(TOKEN_TYPE_LABEL) as TokenType[],
);

// ── The prepared scene ──────────────────────────────────────────────────────

/**
 * The nodes the `tokens` scenario seeds, by the name the layer tree and the
 * canvas mirror answer to.
 */
export const TOKENS_FIXTURE = {
  rectangle: 'Rectangle',
  shadowed: 'Shadowed',
  autoFrame: 'Auto Frame',
  autoItemA: 'Auto Item A',
  autoItemB: 'Auto Item B',
  text: 'Text',
} as const;

// ── What a Token IS, as a spec writes it ────────────────────────────────────

/**
 * One Token to write, in the three things the modal asks for.
 *
 * The value's SHAPE follows from the type, which is why this is a union rather
 * than a record with an optional `parts`: a composite type authors one control
 * per registry field, and a spec that hands `typography` a bare string is
 * describing a modal that does not exist.
 */
export type TokenSpec =
  | Readonly<{ type: ScalarTokenType; path: string; value: string }>
  | Readonly<{
      type: CompositeTokenType;
      path: string;
      /** Registry field key (`fontSize`, `blendMode`, `x`) → authored source. */
      value: Readonly<Record<string, string>>;
    }>;

/**
 * One entry of the right-click "Apply to…" offer, said in TARGET names.
 *
 * `['Fill']` for a flat entry, `['Sizing', 'Width']` through a submenu. The kit
 * translates to and from the rendered labels (a leaf reads `Apply to Width`), so
 * a spec never spells the verb.
 */
export type TokenApplyPath = readonly [string, ...string[]];

/** What an unbound property's binding readout says. */
export const UNBOUND = 'unbound';

// ── Accessible names this kit drives ────────────────────────────────────────

const TOKENS_WORKSPACE_CONTROL = 'Tokens';
const ADD_TOKEN_SET = 'Add token set';
const NEW_TOKEN_SET_NAME = 'New Token Set name';
const TOKEN_NAME_FIELD = 'Name';
const TOKEN_VALUE_FIELD = 'Value';
const EDIT_TOKEN_COLOR = 'Edit token color';
const HEX_COLOR = 'Hex color';
const SAVE_TOKEN = 'Save';

/**
 * The Tokens list region inside the work space. Both the work space and the
 * list carry the same accessible name, so this reads as one region either way —
 * `querySelectorAll` returns each chip once however many ancestors match.
 *
 * The canvas Tokens module, which stands in for this panel while it is closed,
 * is named by a heading instead of `aria-label`, so it is outside this query and
 * its chips can never be mistaken for the panel's.
 */
const TOKEN_CHIP_SELECTOR = 'section[aria-label="Tokens"] button[title]';

/** Rendered prefix on every leaf of the "Apply to…" menu. */
const APPLY_PREFIX = 'Apply to ';

/**
 * Root menu rows that are not part of the apply offer. `Move to set` is the one
 * that matters: it is a SUBMENU, so without naming it here its Set names would
 * be read as targets.
 */
const NON_APPLY_MENU_ROWS: ReadonlySet<string> = new Set([
  'Edit…',
  'Duplicate',
  'Move to set',
  'Delete Token',
]);

const FORM_CONTROL_TAGS: ReadonlySet<string> = new Set([
  'input',
  'select',
  'textarea',
]);

const SIX_DIGIT_HEX = /^#[0-9a-fA-F]{6}$/;

// ── Lifecycle ───────────────────────────────────────────────────────────────

/**
 * Prepare the shared Tokens scene and open every surface these specs read.
 *
 * The inspector is what answers "is this property bound, and to what"; the
 * Tokens panel is what the Tokens are written and applied FROM. Both are
 * preconditions, not behaviour under test.
 */
export async function prepareTokensScenario(harness: Harness): Promise<void> {
  await harness.app.prepareScenario('tokens');
  await harness.editor.setPanels('open');
  await openTokensPanel(harness);
}

/**
 * Run one case against a fresh harness, releasing any held input afterwards.
 *
 * It deliberately does NOT prepare the scenario: the Tokens specs prepare once
 * per FILE, in `before()`, so a file's cases share one prepared scene and one
 * authored Set. A case that needs its own starting condition calls
 * {@link prepareTokensScenario} itself.
 */
export async function runTokensCase(
  body: (harness: Harness) => Promise<void>,
): Promise<void> {
  const harness = createHarness();
  try {
    await body(harness);
  } finally {
    try {
      await harness.input.releaseAll();
    } catch {
      // Preserve the primary test failure if the driver is already unavailable.
    }
  }
}

// ── The panel ───────────────────────────────────────────────────────────────

/**
 * Open the Tokens work space, if it is not already open.
 *
 * "Open" is read from the panel's own create action rather than from the
 * button's pressed state: the control that toggles the space is one of several
 * things in the document called `Tokens`, while `Add token set` exists only
 * while the panel is on screen.
 */
export async function openTokensPanel(harness: Harness): Promise<void> {
  if (await isTokensPanelOpen(harness)) return;
  await (await harness.editor.property(TOKENS_WORKSPACE_CONTROL)).click();
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    ADD_TOKEN_SET,
  );
}

async function isTokensPanelOpen(harness: Harness): Promise<boolean> {
  const controls = await findAllByAccessibleName(
    harness.target,
    harness.automationProfile,
    ADD_TOKEN_SET,
    browser,
  );
  return controls.length > 0;
}

/**
 * Found a Token Set by name, through the panel's own create row.
 *
 * The name IS the whole of a new Set, so this is the `+`, the name, and Enter —
 * the same three moves a designer makes. Settles on the Set's row appearing,
 * which is also what selects it: Tokens written next land in it.
 */
export async function createTokenSet(
  harness: Harness,
  name: string,
): Promise<void> {
  requireText(name, 'Token Set name');
  await (await harness.editor.property(ADD_TOKEN_SET)).click();
  await (await harness.editor.property(NEW_TOKEN_SET_NAME)).setValue(name);
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    name,
  );
}

// ── Authoring ───────────────────────────────────────────────────────────────

/**
 * Write one Token through the real modal — type, path, value — and settle on
 * its chip appearing in the panel.
 *
 * The type is decided by WHICH `+` opens the form (the modal has no type
 * chooser), the path is typed whole into Name because a dotted name IS the
 * grouping, and the value is authored through whichever control the registry
 * says that type is authored with.
 *
 * PRECONDITION: nothing is selected on the canvas. The modal's fields are named
 * `Name`, `Value` and — for a composite — the field's own label (`Font size`,
 * `Color`, `X`), none of which is namespaced to the modal, so an inspector
 * showing a selected node's properties can offer a second control of the same
 * name. That is a loud failure ("expected one property control"), never a silent
 * one, but the canonical flow avoids it anyway: Tokens are authored first, the
 * shape is chosen after.
 */
export async function authorToken(
  harness: Harness,
  token: TokenSpec,
): Promise<void> {
  requireText(token.path, 'Token path');
  await openTokenModal(harness, token.type);
  await (await harness.editor.property(TOKEN_NAME_FIELD)).setValue(token.path);
  await authorTokenValue(harness, token);
  await saveToken(harness);
  await tokenChipElement(harness, token.path);
}

/** Open the create form for one type, through that type group's `+`. */
async function openTokenModal(
  harness: Harness,
  type: TokenType,
): Promise<void> {
  const add = `Add ${TOKEN_TYPE_LABEL[type]} token`;
  await (await harness.editor.property(add)).click();
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    SAVE_TOKEN,
  );
}

async function authorTokenValue(
  harness: Harness,
  token: TokenSpec,
): Promise<void> {
  if (token.type === 'color') {
    await authorColorValue(harness, token.value);
    return;
  }
  if (typeof token.value === 'string') {
    await setModalField(harness, TOKEN_VALUE_FIELD, token.value);
    return;
  }
  const parts = Object.entries(token.value);
  if (parts.length === 0) {
    throw new Error(
      `Composite Token ${JSON.stringify(token.path)} was given no fields to author`,
    );
  }
  for (const [key, source] of parts) {
    await setModalField(harness, compositeFieldLabel(key), source);
  }
}

/**
 * A colour is authored through the picker its swatch opens, because the hex
 * field standing beside that swatch has NO accessible name — the wrapping
 * `Value` label is claimed by the swatch button, which carries its own. The
 * picker's field is named, so that is the one this drives.
 *
 * The picker is dismissed by pressing into the modal's own Name field rather
 * than with Escape. Escape would close BOTH: the two overlays share no floating
 * tree, so each dismisses itself and the draft would go with the picker.
 */
async function authorColorValue(harness: Harness, hex: string): Promise<void> {
  if (!SIX_DIGIT_HEX.test(hex)) {
    throw new Error(
      `Token colour must be six-digit hex like "#FF00FF"; received ${JSON.stringify(hex)}`,
    );
  }
  await (await harness.editor.property(EDIT_TOKEN_COLOR)).click();
  const hexField = await harness.editor.property(HEX_COLOR);
  await hexField.setValue(hex);
  await hexField.waitForValue(hex.toUpperCase());
  await (await harness.editor.property(TOKEN_NAME_FIELD)).click();
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    HEX_COLOR,
  );
}

/**
 * Author one named field of the open modal.
 *
 * Which CONTROL that is comes from the control itself rather than a per-type
 * table: an enumerated field renders a native `<select>` and everything else a
 * text field, so a registry field that changes its control needs no change
 * here. A native select cannot be driven by pointer — its list is drawn by the
 * OS — so it goes through the option-click WebDriver defines for exactly this.
 */
async function setModalField(
  harness: Harness,
  name: string,
  value: string,
): Promise<void> {
  const control = await namedFormControl(harness, name);
  if ((await control.getTagName()).toLowerCase() === 'select') {
    await control.selectByAttribute('value', value);
    return;
  }
  await (await harness.editor.property(name)).setValue(value);
}

/** Commit the draft, once the form accepts it. */
async function saveToken(harness: Harness): Promise<void> {
  const save = await harness.editor.property(SAVE_TOKEN);
  await waitUntil(() => save.enabled(), {
    description: 'the Token form to accept its draft',
  });
  await save.click();
}

// ── The scene ───────────────────────────────────────────────────────────────

/**
 * Choose a shape by the name it carries in the layer tree.
 *
 * A path rather than a name because the prepared scene nests: `['Rectangle']`
 * for a subject at the root, `['Auto Frame', 'Auto Item A']` for one inside the
 * auto-layout frame, whose per-child sizing is only reachable there.
 */
export async function selectNode(
  harness: Harness,
  path: LayerPath,
): Promise<void> {
  await harness.editor.selectLayerPath(path);
  await harness.editor.waitForSelectedNames([path[path.length - 1] ?? path[0]]);
}

// ── Chips ───────────────────────────────────────────────────────────────────

/**
 * Where the chip for one Token is, so a gesture can be aimed at it.
 *
 * A chip is FOUND by its full dotted path, which lives in the tooltip it
 * carries — its visible label, and therefore its accessible name, is the LEAF
 * alone, so `color.brand` and `spacing.brand` answer to the same name. The
 * tooltip's first line is the path.
 */
export async function tokenChipBounds(
  harness: Harness,
  path: string,
): Promise<Rect> {
  return accessibleElementBounds(
    harness.target,
    harness.automationProfile,
    await tokenChipElement(harness, path),
  );
}

async function tokenChipElement(
  harness: Harness,
  path: string,
): Promise<WebdriverIO.Element> {
  requireText(path, 'Token path');
  return waitUntilValue(
    async () => {
      try {
        const candidates = await findAllElements<WebdriverIO.Element>(
          browser,
          TOKEN_CHIP_SELECTOR,
        );
        const tooltips = await Promise.all(
          candidates.map((candidate) => candidate.getAttribute('title')),
        );
        const matches = candidates.filter(
          (_, index) => firstLine(tooltips[index]) === path,
        );
        if (matches.length > 1) {
          throw new Error(
            `Expected one Token chip for ${JSON.stringify(path)}, found ${matches.length}`,
          );
        }
        const match = matches[0];
        return match === undefined
          ? retryableObservation(
              new Error(
                `Token ${JSON.stringify(path)} is not in the panel; it offers ${JSON.stringify(
                  tooltips.map(firstLine),
                )}`,
              ),
            )
          : observedValue(match);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    { description: `the Token chip for ${JSON.stringify(path)}` },
  );
}

// ── Applying ────────────────────────────────────────────────────────────────

/**
 * Put a Token on the selection with a plain left click — the gesture that asks
 * for the type's DEFAULT property and no question.
 */
export async function applyToken(
  harness: Harness,
  path: string,
): Promise<void> {
  await harness.input.clickControl(await tokenChipElement(harness, path));
}

/**
 * Put a Token on the selection through the right-click menu, naming the target.
 *
 * The path is said in TARGETS (`['Sizing', 'Width']`); the rendered leaf reads
 * `Apply to Width`, and translating that verb is this kit's job rather than a
 * spec's.
 */
export async function applyTokenFromMenu(
  harness: Harness,
  path: string,
  target: TokenApplyPath,
): Promise<void> {
  await harness.editor.contextMenu.openAt(await tokenChipBounds(harness, path));
  await harness.editor.contextMenu.select(renderedMenuPath(target));
}

/**
 * What the right-click menu currently OFFERS for a Token, flattened: every
 * top-level target plus every target inside a submenu, said in the same
 * {@link TokenApplyPath} vocabulary {@link applyTokenFromMenu} takes.
 *
 * This is the assertion a NARROWING type is proved by. `spacing` earns its
 * existence by NOT offering `Width`, and only the shape of the offer says so —
 * applying it somewhere would prove nothing `dimension` does not already prove.
 *
 * Rows are told apart by their own text: a leaf is rendered `Apply to <target>`,
 * so anything else is either a submenu to descend into or one of the Token's
 * own actions ({@link NON_APPLY_MENU_ROWS}), which are not an offer.
 *
 * The menu is always dismissed, so a failed assertion cannot leave a panel
 * covering whatever the next case looks at.
 */
export async function readTokenApplyOffer(
  harness: Harness,
  path: string,
): Promise<readonly TokenApplyPath[]> {
  await harness.editor.contextMenu.openAt(await tokenChipBounds(harness, path));
  try {
    const offer: TokenApplyPath[] = [];
    for (const row of await harness.editor.contextMenu.itemLabels()) {
      const target = applyTarget(row);
      if (target !== null) {
        offer.push([target]);
        continue;
      }
      if (NON_APPLY_MENU_ROWS.has(row)) continue;
      for (const child of await harness.editor.contextMenu.submenuLabels(row)) {
        const nested = applyTarget(child);
        if (nested === null) {
          throw new Error(
            `Submenu ${JSON.stringify(row)} offers ${JSON.stringify(child)}, which is not an apply target`,
          );
        }
        offer.push([row, nested]);
      }
    }
    return Object.freeze(offer);
  } finally {
    await harness.editor.contextMenu.dismiss();
  }
}

function applyTarget(row: string): string | null {
  return row.startsWith(APPLY_PREFIX) ? row.slice(APPLY_PREFIX.length) : null;
}

function renderedMenuPath(target: TokenApplyPath): readonly string[] {
  const leaf = target[target.length - 1];
  if (leaf === undefined || leaf.trim().length === 0) {
    throw new Error('An apply path must end in a target name');
  }
  return [...target.slice(0, -1), `${APPLY_PREFIX}${leaf}`];
}

// ── Reading the inspector back ──────────────────────────────────────────────

/** The control that reports one property's binding, by the field it belongs to. */
export function tokenBindingControl(field: string): string {
  requireText(field, 'property field');
  return `Token binding: ${field}`;
}

/**
 * What the inspector says a property is bound to — the Token's path, or
 * {@link UNBOUND} when the value was written by hand.
 */
export async function readTokenBinding(
  harness: Harness,
  field: string,
): Promise<string> {
  return (await harness.editor.property(tokenBindingControl(field))).value();
}

/** Wait until a property's binding readout settles on `expected`. */
export async function waitForTokenBinding(
  harness: Harness,
  field: string,
  expected: string,
): Promise<void> {
  await (
    await harness.editor.property(tokenBindingControl(field))
  ).waitForValue(expected);
}

/** The visible value of one named property control. */
export async function readPropertyValue(
  harness: Harness,
  name: string,
): Promise<string> {
  requireText(name, 'property name');
  return (await harness.editor.property(name)).value();
}

/** Wait until a named property control shows `expected`. */
export async function waitForPropertyValue(
  harness: Harness,
  name: string,
  expected: string,
): Promise<void> {
  requireText(name, 'property name');
  await (await harness.editor.property(name)).waitForValue(expected);
}

// ── Shared plumbing ─────────────────────────────────────────────────────────

/**
 * The one form control with this accessible name.
 *
 * Narrower than the harness's property lookup on purpose: this needs the
 * ELEMENT, so an enumerated field can be chosen through it, and a label
 * answering to the same name is not one.
 */
async function namedFormControl(
  harness: Harness,
  name: string,
): Promise<WebdriverIO.Element> {
  requireText(name, 'form control name');
  return waitUntilValue(
    async () => {
      try {
        const named = await findAllByAccessibleName(
          harness.target,
          harness.automationProfile,
          name,
          browser,
        );
        const tags = await Promise.all(
          named.map(async (element) =>
            (await element.getTagName()).toLowerCase(),
          ),
        );
        const controls = named.filter((_, index) =>
          FORM_CONTROL_TAGS.has(tags[index] ?? ''),
        );
        if (controls.length > 1) {
          throw new Error(
            `Expected one form control named ${JSON.stringify(name)}, found ${controls.length}`,
          );
        }
        const control = controls[0];
        return control === undefined
          ? retryableObservation(
              new Error(
                `Form control ${JSON.stringify(name)} is not materialized`,
              ),
            )
          : observedValue(control);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    { description: `one form control named ${JSON.stringify(name)}` },
  );
}

/**
 * A composite field's label, derived from its registry key the way the product
 * derives it (`humanizeKey`): `fontSize` → "Font size", `x` → "X",
 * `blendMode` → "Blend mode". Derived rather than mapped, so a field the
 * registry adds is authorable with no second list to keep in step.
 */
function compositeFieldLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    .toLowerCase();
  const first = words[0];
  return first === undefined ? key : first.toUpperCase() + words.slice(1);
}

function firstLine(value: string | null | undefined): string {
  if (typeof value !== 'string') return '';
  return value.split('\n')[0] ?? '';
}

function requireText(value: string, subject: string): void {
  if (value.trim().length === 0) {
    throw new Error(`A ${subject} cannot be empty`);
  }
}
