import { browser } from '@wdio/globals';

import {
  findAllByAccessibleName,
  type AccessibleNameSearchRoot,
  findAllElements,
  findAllFormControlsByAccessibleName,
  isRetryableElementLookupError,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import {
  observedValue,
  retryableObservation,
  waitUntil,
  waitUntilValue,
} from '../../../harness/core/wait.ts';
import {
  dismissOpenOverlays,
  type DialogHarness,
} from '../../../harness/editor/dialog.ts';
import { selectOptionByValue } from '../../../harness/editor/properties.ts';
import { observeAppearanceProperty } from '../../../harness/editor/appearanceCollections.ts';
import {
  openTokensManagement,
  closeTokensManagement,
  withTokensManagement,
} from './_tokensManagementTestKit.ts';
import type { LayerPath } from '../../../harness/editor/layers.ts';
import type { CanvasPixel } from '../../../harness/editor/visual/canvasPixels.ts';
import { createHarness, type Harness } from '../../../harness/index.ts';
import { accessibilityAdapterKey } from '../../../harness/core/runtime/adapters.ts';
import type { PrepareScenarioOptions } from '../../../harness/core/lifecycle/scenario.ts';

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
 * control values, the tooltip a chip (a Token pill) carries — its path, then
 * `Value: …`, then `Resolved: …` — and the WAI-ARIA menu roles the
 * context-menu harness already reads. That last route is DOM-borne, so this kit
 * — like `harness.editor.contextMenu` — belongs to the two profiles that
 * observe the document itself (`web-chromium`, `macos-embedded`) and not to the
 * macOS accessibility bridge.
 */

// ── The type catalog ────────────────────────────────────────────────────────

/**
 * The 18 concrete Token types, in registry order.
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
  | 'boolean'
  | 'typography'
  | 'effect'
  | 'stroke';

/** The Token types whose value is a GROUP of fields rather than one control. */
export type CompositeTokenType = 'typography' | 'effect' | 'stroke';

/** The Token types whose value is authored through a single control. */
export type ScalarTokenType = Exclude<TokenType, CompositeTokenType>;

const COMPOSITE_TOKEN_TYPES: ReadonlySet<TokenType> = new Set<TokenType>([
  'typography',
  'effect',
  'stroke',
]);

/** Whether this type's value is authored as fields rather than one source. */
export function isCompositeTokenType(
  type: TokenType,
): type is CompositeTokenType {
  return COMPOSITE_TOKEN_TYPES.has(type);
}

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
  boolean: 'Boolean',
  typography: 'Typography',
  effect: 'Effect',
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
  componentSet: 'Token Component',
  componentVariant: 'Token Component Default',
  componentVariantAlt: 'Token Component Alternate',
  componentLayer: 'Token Component Layer',
  componentLayerAlt: 'Token Component Layer Alternate',
  instanceA: 'Token Instance A',
  instanceB: 'Token Instance B',
} as const;

const SIX_DIGIT_HEX_CHANNELS = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

/** The colour a fully opaque solid fill of `hex` renders as. */
export function solidPixel(hex: string): CanvasPixel {
  const [r, g, b] = hexChannels(hex);
  return Object.freeze({ r, g, b, a: 255 });
}

/**
 * The colour the `Rectangle` fixture renders when its FIRST fill is `hex`.
 *
 * The fixture stacks a 20% white tint over that first fill, and fills paint in
 * array order, so what the canvas shows is the composite — never the authored
 * colour on its own. Stating the blend here rather than hard-coding the result
 * keeps the arithmetic next to the reason for it, and keeps one copy of it for
 * every spec that probes that shape.
 */
export function rectangleComposite(hex: string): CanvasPixel {
  const channels = hexChannels(hex);
  const [r, g, b] = channels.map((channel) =>
    Math.round(0.8 * channel + 0.2 * 255),
  ) as [number, number, number];
  return Object.freeze({ r, g, b, a: 255 });
}

function hexChannels(hex: string): [number, number, number] {
  const parsed = SIX_DIGIT_HEX_CHANNELS.exec(hex);
  if (parsed === null) {
    throw new Error(
      `Expected a six-digit hex colour, received ${JSON.stringify(hex)}`,
    );
  }
  return [
    Number.parseInt(parsed[1] ?? '', 16),
    Number.parseInt(parsed[2] ?? '', 16),
    Number.parseInt(parsed[3] ?? '', 16),
  ];
}

// ── The seeded Token library ────────────────────────────────────────────────

/**
 * What the `tokens-library` scenario already holds, said in the terms a spec
 * addresses it by.
 *
 * A deliberate MIRROR of the constants exported from
 * `packages/client/product/src/features/e2e-fixtures/scenarioCatalog.ts`, for
 * the same reason {@link TOKEN_TYPE_LABEL} mirrors the registry and
 * `harness/core/lifecycle/scenario.ts` mirrors the scenario ids: the E2E
 * workspace depends on no product package (see `e2e/package.json`). It lives in
 * the kit rather than in each spec so the files that address the library
 * address ONE copy of it — a second copy is how two specs come to disagree
 * about what `color.brand` resolves to.
 *
 * The scenario is the authority. Drift shows up loudly rather than silently:
 * a path that no longer exists fails the chip lookup by name, and a value that
 * moved fails the assertion that reads it.
 */

/**
 * What the resolver yields for one seeded Token, in the terms a spec compares.
 *
 * Resolved rather than authored, because that is the question every apply
 * assertion asks: a reference, an expression and a literal are three different
 * Tokens that must land the same value on a Property.
 */
export type TokensLibraryResolved =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'boolean'; readonly value: boolean }
  /**
   * Always eight-digit lowercase `#rrggbbaa`. The inspector's swatch reports
   * six digits, so {@link librarySwatch} is what an assertion compares against;
   * the alpha is kept here because a Token that carries one is a different
   * Token.
   */
  | { readonly kind: 'color'; readonly hex: string }
  | { readonly kind: 'text'; readonly value: string }
  /** One entry per resolved field; colours inside are the same eight-digit hex. */
  | {
      readonly kind: 'composite';
      readonly fields: Readonly<Record<string, string | number>>;
    }
  /**
   * A Token that does not resolve at all, and the reason. A disabled Set is
   * absent from the resolution context entirely, so its Tokens have no value to
   * compare against — which is exactly what a Set-status spec asserts.
   */
  | { readonly kind: 'unresolvable'; readonly reason: 'disabled-set' };

/** One seeded Token, said in everything a spec needs to address and check it. */
export interface TokensLibraryEntry {
  readonly type: TokenType;
  /** The dotted path — the Token's identity and its place in the tree. */
  readonly path: string;
  /** The Set it lives in, by the name that Set's row carries in the panel. */
  readonly setName: string;
  /** The authored source, or `null` when the Token is authored as parts. */
  readonly source: string | null;
  /** The authored composite parts, or `null` for a scalar Token. */
  readonly parts: Readonly<Record<string, string>> | null;
  readonly resolved: TokensLibraryResolved;
}

/**
 * The three Sets the library is spread across, in cascade order — one per
 * status, because a status only means anything against the other two.
 *
 * `Core` is first, which is the Set the panel shows when it opens, so a spec
 * that only applies Core Tokens needs no set-up gesture at all.
 */
export const TOKENS_LIBRARY_SETS = {
  core: { id: 'e2e-tokens-set-core', name: 'Core', status: 'enabled' },
  primitives: {
    id: 'e2e-tokens-set-primitives',
    name: 'Primitives',
    status: 'reference-only',
  },
  retired: {
    id: 'e2e-tokens-set-retired',
    name: 'Retired',
    status: 'disabled',
  },
} as const;

/** Every seeded Token, in the order the Sets and their rows are written. */
export const TOKENS_LIBRARY_ENTRIES: readonly TokensLibraryEntry[] =
  Object.freeze<readonly TokensLibraryEntry[]>([
    // The eighteen types, one exemplar each, all in the enabled Set.
    {
      type: 'color',
      path: 'color.primary.500',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '#ff00ff',
      parts: null,
      resolved: { kind: 'color', hex: '#ff00ffff' },
    },
    {
      // A Token that is a SIBLING of the `color.primary` folder rather than one
      // of its shades.
      type: 'color',
      path: 'color.400',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '#00c853',
      parts: null,
      resolved: { kind: 'color', hex: '#00c853ff' },
    },
    {
      type: 'number',
      path: 'number.rotation',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '45',
      parts: null,
      resolved: { kind: 'number', value: 45 },
    },
    {
      type: 'dimension',
      path: 'dimension.md',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '48',
      parts: null,
      resolved: { kind: 'number', value: 48 },
    },
    {
      type: 'opacity',
      path: 'opacity.half',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '0.5',
      parts: null,
      resolved: { kind: 'number', value: 0.5 },
    },
    {
      type: 'sizing',
      path: 'sizing.card',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '96',
      parts: null,
      resolved: { kind: 'number', value: 96 },
    },
    {
      type: 'spacing',
      path: 'spacing.lg',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '36',
      parts: null,
      resolved: { kind: 'number', value: 36 },
    },
    {
      type: 'borderRadius',
      path: 'radius.lg',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '24',
      parts: null,
      resolved: { kind: 'number', value: 24 },
    },
    {
      type: 'strokeWidth',
      path: 'stroke.width.thick',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '12',
      parts: null,
      resolved: { kind: 'number', value: 12 },
    },
    {
      type: 'fontSize',
      path: 'font.size.xl',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '44',
      parts: null,
      resolved: { kind: 'number', value: 44 },
    },
    {
      type: 'letterSpacing',
      path: 'font.letterSpacing.wide',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '6',
      parts: null,
      resolved: { kind: 'number', value: 6 },
    },
    {
      type: 'fontFamily',
      path: 'font.family.serif',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: 'Georgia',
      parts: null,
      resolved: { kind: 'text', value: 'Georgia' },
    },
    {
      type: 'fontWeight',
      path: 'font.weight.bold',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '700',
      parts: null,
      resolved: { kind: 'number', value: 700 },
    },
    {
      type: 'textCase',
      path: 'text.case.upper',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: 'upper',
      parts: null,
      resolved: { kind: 'text', value: 'upper' },
    },
    {
      type: 'textDecoration',
      path: 'text.decoration.underline',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: 'underline',
      parts: null,
      resolved: { kind: 'text', value: 'underline' },
    },
    {
      type: 'boolean',
      path: 'boolean.visible',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: 'true',
      parts: null,
      resolved: { kind: 'boolean', value: true },
    },
    {
      // Every optional field is authored too, so applying it to the text node
      // moves every text property at once.
      type: 'typography',
      path: 'typography.heading',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: null,
      parts: {
        fontFamily: 'Georgia',
        fontSize: '44',
        fontWeight: '700',
        lineHeight: '56',
        letterSpacing: '6',
        paragraphSpacing: '18',
        paragraphIndent: '12',
        textCase: 'upper',
        textDecoration: 'underline',
      },
      // `paragraphIndent` is authored but absent here on purpose: the store's
      // typography projection has no field for it, so the resolver drops it
      // while the composite Property contract still writes it. A spec that
      // wants the expected indent reads the authored PART.
      resolved: {
        kind: 'composite',
        fields: {
          fontFamily: 'Georgia',
          fontSize: 44,
          fontWeight: 700,
          lineHeight: 56,
          letterSpacing: 6,
          paragraphSpacing: 18,
          textCase: 'upper',
          textDecoration: 'underline',
        },
      },
    },
    {
      // Distinct from `Shadowed`'s own effect in every field, so a spec can tell
      // "the Token landed" from "the node already looked like that".
      type: 'effect',
      path: 'shadow.raised',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: null,
      parts: {
        type: 'dropShadow',
        color: '#ff00ffcc',
        x: '8',
        y: '12',
        radius: '20',
        spread: '4',
      },
      resolved: {
        kind: 'composite',
        fields: {
          type: 'dropShadow',
          color: '#ff00ffcc',
          x: 8,
          y: 12,
          radius: 20,
          spread: 4,
        },
      },
    },
    {
      // A second sibling-of-a-folder: it sits beside the `stroke.width` folder
      // that `stroke.width.thick` creates.
      type: 'stroke',
      path: 'stroke.accent',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: null,
      parts: { color: '#00c853', width: '12', style: 'dashed' },
      resolved: {
        kind: 'composite',
        fields: { color: '#00c853ff', width: 12, style: 'dashed' },
      },
    },

    // The three derived Tokens — a reference, a modifier, an expression. Each
    // resolves through a different path in the resolver and each must land on a
    // Property exactly the way a literal does.
    {
      type: 'color',
      path: 'color.brand',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '{primitives.color.base}',
      parts: null,
      resolved: { kind: 'color', hex: '#ff6d00ff' },
    },
    {
      // The same base colour, lightened. Its resolved value is measured from the
      // resolver rather than computed by hand: lighten runs in OKLCH, so no hex
      // written here would be a claim anyone could check by reading it.
      type: 'color',
      path: 'color.tint',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '{primitives.color.base}',
      parts: null,
      resolved: { kind: 'color', hex: '#ffd083ff' },
    },
    {
      type: 'spacing',
      path: 'spacing.double',
      setName: TOKENS_LIBRARY_SETS.core.name,
      source: '{primitives.spacing.base} * 2',
      parts: null,
      resolved: { kind: 'number', value: 32 },
    },

    // The reference-only Set. Its Tokens are what the derived three are built
    // from, and a Property may not be given either of them directly.
    {
      type: 'color',
      path: 'primitives.color.base',
      setName: TOKENS_LIBRARY_SETS.primitives.name,
      source: '#ff6d00',
      parts: null,
      resolved: { kind: 'color', hex: '#ff6d00ff' },
    },
    {
      type: 'spacing',
      path: 'primitives.spacing.base',
      setName: TOKENS_LIBRARY_SETS.primitives.name,
      source: '16',
      parts: null,
      resolved: { kind: 'number', value: 16 },
    },

    // The disabled Set. Two types rather than one because a paint Property and a
    // numeric Property are written by different code, so "a disabled Set means
    // nothing can be applied" is two claims.
    {
      type: 'color',
      path: 'retired.color.legacy',
      setName: TOKENS_LIBRARY_SETS.retired.name,
      source: '#b0bec5',
      parts: null,
      resolved: { kind: 'unresolvable', reason: 'disabled-set' },
    },
    {
      type: 'spacing',
      path: 'retired.spacing.legacy',
      setName: TOKENS_LIBRARY_SETS.retired.name,
      source: '99',
      parts: null,
      resolved: { kind: 'unresolvable', reason: 'disabled-set' },
    },
  ]);

/** The library by path — how a spec looks one Token up. */
export const TOKENS_LIBRARY_BY_PATH: ReadonlyMap<string, TokensLibraryEntry> =
  new Map(TOKENS_LIBRARY_ENTRIES.map((entry) => [entry.path, entry]));

/**
 * One exemplar per Token type — the matrix a per-type spec walks.
 *
 * The FIRST row of each type in the enabled Set is its exemplar. The later rows
 * of a type are the sibling and the derived cases, which exist for their
 * placement or their resolution; a per-type matrix that walked them would be
 * applying `color` four times and calling it four types.
 */
export const TOKENS_LIBRARY_BY_TYPE: ReadonlyMap<
  TokenType,
  TokensLibraryEntry
> = TOKENS_LIBRARY_ENTRIES.filter(
  (entry) => entry.setName === TOKENS_LIBRARY_SETS.core.name,
).reduce<Map<TokenType, TokensLibraryEntry>>(
  (byType, entry) =>
    byType.has(entry.type) ? byType : byType.set(entry.type, entry),
  new Map(),
);

/**
 * The cases that exist for their RESOLUTION or their PLACEMENT rather than for
 * their type, named so a spec asks for the case instead of remembering which
 * path happens to carry it.
 */
export const TOKENS_LIBRARY_CASES = {
  /** Resolves through a reference into the reference-only Set. */
  reference: 'color.brand',
  /** Resolves through an expression over a Token in the reference-only Set. */
  arithmetic: 'spacing.double',
  /** The same base as `reference`, lightened — so the two must not be equal. */
  modifier: 'color.tint',
  /** A Token sitting beside a folder, which the tree has to order above it. */
  folderSibling: 'color.400',
  /** The folder that sibling sits beside, by one of its members. */
  folderMember: 'color.primary.500',
  /** The base both derived colours are built from; not applicable directly. */
  referenceOnlyBase: 'primitives.color.base',
  /** A Token in the disabled Set; neither applicable nor referenceable. */
  disabledColor: 'retired.color.legacy',
  /** The same, on the numeric write path. */
  disabledSpacing: 'retired.spacing.legacy',
} as const;

/** One seeded Token by path. Throws rather than returning a hole. */
export function libraryToken(path: string): TokensLibraryEntry {
  const entry = TOKENS_LIBRARY_BY_PATH.get(path);
  if (entry === undefined) {
    throw new Error(
      `No seeded Token at ${JSON.stringify(path)}; the library holds ${JSON.stringify(
        TOKENS_LIBRARY_ENTRIES.map((row) => row.path),
      )}`,
    );
  }
  return entry;
}

/** The one exemplar of a type. Throws rather than returning a hole. */
export function libraryTokenOfType(type: TokenType): TokensLibraryEntry {
  const entry = TOKENS_LIBRARY_BY_TYPE.get(type);
  if (entry === undefined) {
    throw new Error(`The seeded library holds no ${type} Token`);
  }
  return entry;
}

/**
 * What a numeric property field shows once this Token is on it — the plain
 * decimal, which is how every length, count and angle control reports itself.
 */
export function libraryNumberText(path: string): string {
  const { resolved } = libraryToken(path);
  if (resolved.kind !== 'number') {
    throw new Error(
      `Token ${JSON.stringify(path)} does not resolve to a number`,
    );
  }
  return String(resolved.value);
}

/**
 * What the inspector's swatch shows once this Token is on a paint — six
 * lowercase hex digits, because `rgbaToHex` drops the alpha the resolver keeps.
 */
export function librarySwatch(path: string): string {
  const { resolved } = libraryToken(path);
  if (resolved.kind !== 'color') {
    throw new Error(
      `Token ${JSON.stringify(path)} does not resolve to a colour`,
    );
  }
  return resolved.hex.slice(0, 7);
}

/**
 * The colour a Token was WRITTEN with, in the six lowercase digits the swatch
 * would spell it.
 *
 * The one reading available for a Token in a disabled Set: that Set is absent
 * from the resolution context entirely, so the Token has no resolved value at
 * all — which is the very rule such a case is checking. The authored source is
 * still what a property would show if the rule were broken, so it is what a
 * "the fill did not become this" precondition compares against.
 */
export function libraryAuthoredColour(path: string): string {
  const { source } = libraryToken(path);
  if (source === null || !SIX_DIGIT_HEX.test(source)) {
    throw new Error(
      `Token ${JSON.stringify(path)} was not authored as a six-digit hex colour`,
    );
  }
  return source.toLowerCase();
}

/**
 * One authored field of a seeded COMPOSITE Token, by its registry key.
 *
 * The authored part rather than the resolved field, because that is what the
 * Property controls end up showing: an effect's `radius` reaches `Effect 1 radius`
 * as the number that was written, and the one part the resolver drops
 * (`paragraphIndent`) is still written by the composite Property contract.
 */
export function libraryPart(path: string, key: string): string {
  const { parts } = libraryToken(path);
  const value = parts?.[key];
  if (value === undefined) {
    throw new Error(
      `Seeded Token ${JSON.stringify(path)} has no ${JSON.stringify(key)} part; it has ${JSON.stringify(
        Object.keys(parts ?? {}),
      )}`,
    );
  }
  return value;
}

/**
 * The seeded Token, said as the modal would be asked to write it.
 *
 * Only the authoring spec needs this: it writes by hand what the library
 * scenario seeds, so the two agree on what a Token of each type IS.
 */
export function libraryTokenSpec(entry: TokensLibraryEntry): TokenSpec {
  const type = entry.type;
  if (isCompositeTokenType(type)) {
    if (entry.parts === null) {
      throw new Error(
        `Seeded ${type} Token ${JSON.stringify(entry.path)} carries no parts`,
      );
    }
    return { type, path: entry.path, value: entry.parts };
  }
  if (entry.source === null) {
    throw new Error(
      `Seeded ${type} Token ${JSON.stringify(entry.path)} carries no source`,
    );
  }
  return { type, path: entry.path, value: entry.source };
}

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
const ADD_TOKEN = 'Add token';
/** The empty state's create action: while there are no Tokens it is the only one. */
const CREATE_FIRST_TOKEN = 'Create first token';
const ADD_TOKEN_SET = 'Add token set';
const NEW_TOKEN_SET_NAME = 'New Token Set name';
const TOKEN_NAME_FIELD = 'Name';
const TOKEN_VALUE_FIELD = 'Value';
const EDIT_TOKEN_COLOR = 'Edit token color';
const HEX_COLOR = 'Hex color';
const SAVE_TOKEN = 'Create';
const CANCEL_TOKEN = 'Cancel';
const CLOSE_TOKEN_EDITOR = 'Close token editor';
const MORE_TYPES = 'More';
const MORE_MENU = 'More token options';
const VIEW_TABLE = 'Table';
const VIEW_LIST = 'List';
/** The List | Table segment; its two choices are only unambiguous inside it. */
const VIEW_SWITCH_SELECTOR = '[role="group"][aria-label="View"]';
const TOKEN_SETS_REGION = 'Token sets';
const TOKEN_THEMES_REGION = 'Token themes';
const CHANGE_SET_STATUS_DIALOG = 'Change set status';
const CHANGE_STATUS = 'Change status';
const ADD_THEME_GROUP = 'Add theme group';
const NEW_THEME_GROUP_NAME = 'New theme group name';
const NEW_THEME_NAME = 'New theme name';
/** The segment that includes a Set in a Theme (spec §6). */
const INCLUDED = 'Included';

/** How the Token editor names itself, per what it is doing. */
const NEW_TOKEN_DIALOG = 'New Token';
const EDIT_TOKEN_DIALOG = 'Edit Token';

/** The row on a Token chip's own menu that opens its editor. */
const EDIT_TOKEN_ROW = 'Edit';

/** The type-grid entries visible before "More" (spec §4.5). */
const COMMON_TYPE_LABELS: ReadonlySet<string> = new Set([
  'Color',
  'Spacing',
  'Border radius',
  'Font size',
  'Typography',
]);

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
  'Edit',
  'Duplicate',
  'Copy name',
  'Move to set',
  'Delete',
]);

const SIX_DIGIT_HEX = /^#[0-9a-fA-F]{6}$/;

// ── Lifecycle ───────────────────────────────────────────────────────────────

/**
 * Prepare the Tokens scene with NO Sets and NO Tokens, and open every surface
 * these specs read.
 *
 * The empty vocabulary is the point: founding a Set and writing a Token are the
 * behaviour `tokens.authoring` is about, and a seeded Set would let it pass
 * without exercising either. Every spec whose subject is something ELSE takes
 * {@link prepareTokensLibrary} instead.
 *
 * The inspector is what answers "is this property bound, and to what"; the
 * Tokens panel is what Tokens are written and applied FROM. Both are
 * preconditions, not behaviour under test.
 */
export async function prepareTokensScenario(harness: Harness): Promise<void> {
  await prepareTokensSurfaces(harness, 'tokens');
}

/**
 * Prepare the same scene with the Token library already written.
 *
 * A spec about APPLYING starts here, so a failure inside it is a statement
 * about applying rather than about the authoring loop that used to precede it.
 * What the library holds is mirrored in {@link TOKENS_LIBRARY_ENTRIES}.
 */
export async function prepareTokensLibrary(
  harness: Harness,
  options?: PrepareScenarioOptions,
): Promise<void> {
  await prepareTokensSurfaces(harness, 'tokens-library', options);
}

/**
 * A camera that shows the same document with NONE of its four subjects in
 * frame, for the one case that has to draw a shape of its own.
 *
 * The fixture's canvas is fully subscribed. Measured at the 1200 x 608 viewport
 * these specs run in: the free column between the Layers card and the inspector
 * is 228 wide and 396 tall, and `Rectangle` + `Shadowed` + `Text` with the
 * fixture's own 20-unit gaps occupy 370 of it. Underneath the card the band is
 * 174 tall and the `Auto Frame` is 220. So there is no patch of canvas that is
 * empty, big enough to drag in, and clear of the editor's floating surfaces —
 * least of all "below `Text`", which the scene comment still offers: `Text`
 * ends at screen y 437 and the AI composer's pointer-taking container begins at
 * 438.
 *
 * Panning the document out of frame is the honest way to get room, and it costs
 * this case nothing: a shape that has only just been drawn does not care what
 * else the page holds. 620 is measured — every subject's top lands past the
 * bottom edge — and the four are still addressable by name in the layer tree,
 * which is how this case reaches them anyway.
 */
export const TOKENS_EMPTY_CANVAS_VIEWPORT = {
  x: 0,
  y: 620,
  scale: 1,
} as const;

async function prepareTokensSurfaces(
  harness: Harness,
  scenario: 'tokens' | 'tokens-library',
  options?: PrepareScenarioOptions,
): Promise<void> {
  await harness.app.prepareScenario(scenario, options);
  await harness.editor.setPanels('open');
  await openTokensPanel(harness);
}

/**
 * Run one case against a fresh harness, releasing any held input afterwards and
 * leaving no overlay standing.
 *
 * It deliberately does NOT prepare the scenario: most Tokens specs prepare once
 * per FILE, in `before()`, so a file's cases share one prepared scene and one
 * Token vocabulary. A case that needs its own starting condition calls
 * {@link prepareTokensLibrary} (or {@link prepareTokensScenario}) itself.
 *
 * Which is exactly why the modal has to be put away HERE. A shared scene means
 * a shared editor, and a scenario reset rebuilds the document without touching
 * the dialog a failing case left open — so one dead case hands the next one a
 * modal over its layer rows and a second control for every field name it
 * shares with the inspector. See {@link dismissOpenOverlays}.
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
      await dismissOpenOverlays(harness.target, harness.automationProfile, () =>
        harness.input.keyboard.press('Escape'),
      );
    } catch {
      // Preserve the primary test failure if the driver is already unavailable
      // or a surface refuses to close — the next case reports what it hits.
    }
  }
}

// ── The panel ───────────────────────────────────────────────────────────────

/**
 * Open the Tokens work space, if it is not already open.
 *
 * "Open" is read from the panel titlebar's own `⋯` rather than from the
 * button's pressed state: the control that toggles the space is one of several
 * things in the document called `Tokens`, while `More token options` exists
 * only while the panel is on screen — with or without Tokens, where `Add token`
 * gives way to the empty state's `Create first token`.
 */
export async function openTokensPanel(harness: Harness): Promise<void> {
  if (await isTokensPanelOpen(harness)) return;
  await (await harness.editor.property(TOKENS_WORKSPACE_CONTROL)).click();
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    MORE_MENU,
  );
}

/** Close the Tokens work space when its floating panel would cover the canvas. */
export async function closeTokensPanel(harness: Harness): Promise<void> {
  if (!(await isTokensPanelOpen(harness))) return;
  await (await harness.editor.property(TOKENS_WORKSPACE_CONTROL)).click();
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    MORE_MENU,
  );
}

async function isTokensPanelOpen(harness: Harness): Promise<boolean> {
  const controls = await findAllByAccessibleName(
    harness.target,
    harness.automationProfile,
    MORE_MENU,
    browser,
  );
  return controls.length > 0;
}

// ── The Table view ──────────────────────────────────────────────────────────

/**
 * Show the Tokens panel's Table of effective values across enabled Sets.
 * Settles on the Table segment publishing itself as pressed.
 */
export async function openTokensTable(harness: Harness): Promise<void> {
  await showView(harness, VIEW_TABLE);
}

/** Back to the effective List, where Tokens are applied. */
export async function openTokensList(harness: Harness): Promise<void> {
  await closeTokensManagement(harness);
  // The current empty state is the List: there is no List/Table switch until
  // the account has a token. A newly founded, empty Set remains valid here.
  if (
    (
      await findAllByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Create first token',
        browser,
      )
    ).length === 1
  )
    return;
  await showView(harness, VIEW_LIST);
}

async function showView(harness: Harness, name: string): Promise<void> {
  const segment = () => namedControl(harness, name, viewSwitchRoot);
  if ((await (await segment()).getAttribute('aria-pressed')) === 'true') return;
  await harness.input.clickControl(await segment());
  await waitUntil(
    async () =>
      (await (await segment()).getAttribute('aria-pressed')) === 'true',
    { description: `the Tokens ${name} view to show` },
  );
}

/**
 * Run `body` in the Table and come back to the List afterwards — every other
 * command in this kit reads the List (pills, Set filter, Theme rows).
 */
export async function withTokensTable<T>(
  harness: Harness,
  body: () => Promise<T>,
): Promise<T> {
  await openTokensTable(harness);
  try {
    return await body();
  } finally {
    await openTokensList(harness);
  }
}

/**
 * The one element matching `selector`, as a search root. A Set's or a Theme's
 * name is also what other controls say (the Set filter, the Theme rows, the
 * membership pane), so a row is only unambiguous inside its own region.
 */
function elementRoot(
  selector: string,
  description: string,
): () => Promise<WebdriverIO.Element> {
  return () =>
    waitUntilValue(
      async () => {
        try {
          const matches = await findAllElements<WebdriverIO.Element>(
            browser,
            selector,
          );
          const match = matches[0];
          return matches.length === 1 && match !== undefined
            ? observedValue(match)
            : retryableObservation(
                new Error(
                  `Expected one ${description}, found ${matches.length}`,
                ),
              );
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }
      },
      () => true,
      { description },
    );
}

/** One named region (`aria-label`) as a search root. */
function regionRoot(label: string): () => Promise<WebdriverIO.Element> {
  return elementRoot(
    `[aria-label=${JSON.stringify(label)}]`,
    `${JSON.stringify(label)} region`,
  );
}

const viewSwitchRoot = elementRoot(VIEW_SWITCH_SELECTOR, 'Tokens view switch');
const tokenSetsRoot = regionRoot(TOKEN_SETS_REGION);
const tokenThemesRoot = regionRoot(TOKEN_THEMES_REGION);
// The visible grid is either stored values in Manage or resolved theme values.
const tokenTableRoot = elementRoot(
  '[aria-label="Manage"] table[aria-label], [aria-label="Token table"] table[aria-label]',
  'visible Token grid',
);

/** Open a Set's stored values in its Manage editor. */
export async function showTableSet(
  harness: Harness,
  name: string,
): Promise<void> {
  await openTokensManagement(harness);
  await harness.input.clickControl(await tokenSetRowControl(harness, name));
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    `Tokens in ${name}`,
  );
}

/**
 * What one Table cell button says, and its `title`: `Resolved: …` on a Value
 * cell, the resolved value then `Set: …` on a Theme column's cell.
 */
export async function readTableCell(
  harness: Harness,
  name: string,
): Promise<{ readonly text: string; readonly title: string }> {
  const cell = await namedControl(harness, name, tokenTableRoot);
  return Object.freeze({
    text: (await cell.getText()).trim(),
    title: (await cell.getAttribute('title')) ?? '',
  });
}

/** Settle on one Table cell's `title` matching `expected`. */
export async function waitForTableCellTitle(
  harness: Harness,
  name: string,
  expected: RegExp,
): Promise<void> {
  await waitUntil(
    async () => expected.test((await readTableCell(harness, name)).title),
    { description: `${JSON.stringify(name)} to read ${String(expected)}` },
  );
}

/**
 * Edit one cell the way a spreadsheet is edited: click it, type, Enter. The
 * editing field carries the cell's own name ("Value of color.bg"), and the edit
 * settles on that field closing — the cell's button, which answers to the same
 * name, is not a form control.
 */
export async function editTableCell(
  harness: Harness,
  name: string,
  text: string,
): Promise<void> {
  requireText(text, 'cell text');
  await harness.input.clickControl(
    await namedControl(harness, name, tokenTableRoot),
  );
  // `setValue` ends with Enter — the cell's own commit.
  await (await harness.editor.property(name)).setValue(text);
  await waitUntil(
    async () =>
      (
        await findAllFormControlsByAccessibleName(
          harness.target,
          harness.automationProfile,
          name,
          browser,
        )
      ).length === 0,
    { description: `the ${JSON.stringify(name)} field to close` },
  );
}

/** Show the real theme comparison group; a single group is already selected. */
export async function chooseTableThemeGroup(
  harness: Harness,
  name: string,
): Promise<void> {
  const tableName = `Tokens by ${name}`;
  if (
    (
      await findAllByAccessibleName(
        harness.target,
        harness.automationProfile,
        tableName,
      )
    ).length === 1
  )
    return;
  await (await harness.editor.property('Compare themes')).chooseOption(name);
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    tableName,
  );
}

/**
 * Found a Token Set by name, in the Table's Sets column.
 *
 * The name IS the whole of a new Set, so this is the `+`, the name, and Enter —
 * the same three moves a designer makes. Settles on the Set's row appearing.
 * Founding a Set opens its stored-value editor and makes it the last-used Set, so
 * Tokens written next land in it.
 */
export async function createTokenSet(
  harness: Harness,
  name: string,
): Promise<void> {
  requireText(name, 'Token Set name');
  await withTokensManagement(harness, async () => {
    const begin = async () =>
      (await harness.editor.property(ADD_TOKEN_SET)).click();
    const waitForCreateInput = () =>
      waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        NEW_TOKEN_SET_NAME,
        { timeout: 500, interval: 50 },
      );
    const isMaterializationTimeout = (error: unknown) =>
      error instanceof Error &&
      error.message.startsWith('Timed out waiting for one accessible name');
    await begin();
    if (harness.automationProfile.id === 'macos-embedded') {
      try {
        await waitForCreateInput();
      } catch (error: unknown) {
        if (!isMaterializationTimeout(error)) throw error;
        // WebKit can acknowledge the native pointer program while swallowing
        // the disclosure click. Re-resolve and retry the user action once; the
        // observable input state, rather than dispatch success, is the proof.
        await begin();
        try {
          await waitForCreateInput();
        } catch (retryError: unknown) {
          if (!isMaterializationTimeout(retryError)) throw retryError;
          // Only after two real pointer attempts have both left the UI unchanged
          // use the bounded DOM activation employed by other embedded controls.
          const addControl = await waitForUniqueByAccessibleName(
            harness.target,
            harness.automationProfile,
            ADD_TOKEN_SET,
          );
          await browser.execute(
            (element: HTMLElement) => element.click(),
            addControl as unknown as HTMLElement,
          );
        }
      }
    }
    await (await harness.editor.property(NEW_TOKEN_SET_NAME)).setValue(name);
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      NEW_TOKEN_SET_NAME,
    );
    // Creation opens the Set's stored-value editor. Return to Manage to
    // observe its row before leaving the configuration surface.
    await openTokensManagement(harness);
    // Observe the new Set in Manage rather than the list's same-named filter.
    await tokenSetRowControl(harness, name);
  });
}

/** The two directions the row menu offers along the cascade. */
const MOVE_SET_ROW = { earlier: 'Move up', later: 'Move down' } as const;

/** Where in the cascade a move takes a Set, said as the cascade means it. */
export type TokenSetMove = keyof typeof MOVE_SET_ROW;

const DELETE_SET_ROW = 'Delete';
/** The confirmation a Set's deletion asks first. */
const DELETE_SET_DIALOG = 'Delete set';

/**
 * The control a Set answers to in the panel — the button carrying its name.
 *
 * The ELEMENT rather than a property control, because what these cases do with
 * a Set row is RIGHT-click it, and the context-menu harness takes a control so
 * it can scroll the row into reach before pressing on it.
 */
export function tokenSetRowControl(
  harness: Harness,
  name: string,
): Promise<WebdriverIO.Element> {
  requireText(name, 'Token Set name');
  return namedControl(harness, name, tokenSetsRoot);
}

/**
 * Move one Set one place along the cascade, through the row's own menu in the
 * Table's Sets column.
 *
 * The menu rather than the grip: reordering is ONE command with two
 * affordances — the row's drag handle and this pair of entries both call
 * `reorderTokenSets` — and only one of them is reachable by name. Driving the
 * named one asks the product exactly the same question and asks nothing of
 * where two rows happen to be drawn.
 */
export async function moveTokenSet(
  harness: Harness,
  name: string,
  move: TokenSetMove,
): Promise<void> {
  await withTokensManagement(harness, async () => {
    await harness.editor.contextMenu.openOn(
      await tokenSetRowControl(harness, name),
    );
    await harness.editor.contextMenu.select([MOVE_SET_ROW[move]]);
  });
}

/**
 * Delete one Set through the row's own menu in the Table's Sets column, and
 * settle on its row going.
 *
 * The deletion is confirmed in the dialog that states what it removes. The
 * product allows deleting even the last Set, because a document may hold none
 * and the next authored Token recreates one.
 */
export async function deleteTokenSet(
  harness: Harness,
  name: string,
): Promise<void> {
  await withTokensManagement(harness, async () => {
    await harness.editor.contextMenu.openOn(
      await tokenSetRowControl(harness, name),
    );
    await harness.editor.contextMenu.select([DELETE_SET_ROW]);
    const confirmation = harness.editor.dialog(DELETE_SET_DIALOG);
    await confirmation.waitForOpen();
    await (await confirmation.property('Delete')).click();
    await confirmation.waitForClosed();
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      name,
    );
  });
}

/** How a Set row spells each status it can be in. */
export const TOKEN_SET_STATUS_LABEL = {
  enabled: 'Enabled',
  'reference-only': 'Reference only',
  disabled: 'Disabled',
} as const;

export type TokenSetStatusName = keyof typeof TOKEN_SET_STATUS_LABEL;

function statusControlName(name: string, status: TokenSetStatusName): string {
  return `Status of ${name}: ${TOKEN_SET_STATUS_LABEL[status]}`;
}

/**
 * The status control of one Set — named after the Set AND the status it shows
 * (`Status of Brand: Enabled`), so it is found by trying the three statuses.
 * Precondition: the Table is showing.
 */
async function tokenSetStatusControl(
  harness: Harness,
  name: string,
): Promise<{
  readonly element: WebdriverIO.Element;
  readonly status: TokenSetStatusName;
}> {
  requireText(name, 'Token Set name');
  return waitUntilValue(
    async () => {
      try {
        for (const status of Object.keys(
          TOKEN_SET_STATUS_LABEL,
        ) as TokenSetStatusName[]) {
          const found = await findAllByAccessibleName(
            harness.target,
            harness.automationProfile,
            statusControlName(name, status),
            await tokenSetsRoot(),
          );
          const element = found[0];
          if (found.length === 1 && element !== undefined) {
            return observedValue(Object.freeze({ element, status }));
          }
        }
        return retryableObservation(
          new Error(`Set ${JSON.stringify(name)} has no status control`),
        );
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    { description: `the status control of Set ${JSON.stringify(name)}` },
  );
}

/**
 * Set one Set's status by hand, in the Table. Every status is one click and one
 * menu choice away. While a Theme is active the product asks first — pass
 * `confirmThemes` to answer "Change status"; the active Themes are then off.
 */
export async function setTokenSetStatus(
  harness: Harness,
  name: string,
  status: TokenSetStatusName,
  options: { readonly confirmThemes?: boolean } = {},
): Promise<void> {
  await withTokensManagement(harness, async () => {
    const { element } = await tokenSetStatusControl(harness, name);
    await harness.input.clickControl(element);
    await harness.editor.contextMenu.select([TOKEN_SET_STATUS_LABEL[status]]);
    if (options.confirmThemes === true) {
      const confirmation = harness.editor.dialog(CHANGE_SET_STATUS_DIALOG);
      await confirmation.waitForOpen();
      await (await confirmation.property(CHANGE_STATUS)).click();
      await confirmation.waitForClosed();
    }
    await waitUntil(
      async () => {
        if ((await tokenSetStatusControl(harness, name)).status === status) {
          return true;
        }
        // Unasked, the product's question would sit there until the timeout;
        // say what happened instead. Its confirm button is the one control
        // that exists only while it is asking.
        if (
          options.confirmThemes !== true &&
          (
            await findAllByAccessibleName(
              harness.target,
              harness.automationProfile,
              CHANGE_STATUS,
              browser,
            )
          ).length > 0
        ) {
          throw new Error(
            `Setting Set ${JSON.stringify(name)} to ${TOKEN_SET_STATUS_LABEL[status]} ` +
              `asked "${CHANGE_SET_STATUS_DIALOG}" because a Theme is active — ` +
              'pass { confirmThemes: true } to answer it',
          );
        }
        return false;
      },
      {
        description: `Set ${JSON.stringify(name)} to read ${TOKEN_SET_STATUS_LABEL[status]}`,
      },
    );
  });
}

/** What one Set's status control says, read in the Table. */
export async function readTokenSetStatus(
  harness: Harness,
  name: string,
): Promise<TokenSetStatusName> {
  return withTokensManagement(
    harness,
    async () => (await tokenSetStatusControl(harness, name)).status,
  );
}

// ── Token Themes ────────────────────────────────────────────────────────────

/** One Token Theme to write, in what the Table's Themes column asks for. */
export interface TokenThemeSpec {
  /**
   * The Group it joins. Naming a Group that does not exist yet MAKES it, and
   * naming one that does JOINS it — which is how two Themes come to be
   * exclusive of each other, and how two Groups come to be independent.
   */
  readonly group: string;
  readonly name: string;
  /** The Sets this Theme switches on. Every other Set it leaves off. */
  readonly enables: readonly string[];
}

/**
 * Write one Token Theme through Manage: its group (made when
 * it does not exist yet — which is how two Themes become exclusive of each
 * other), the Theme itself, and each Set it switches on in the Theme's Sets
 * pane. Set every membership explicitly, so `enables` is the whole of
 * what it turns on.
 *
 * A Set's membership row is a `role="group"` named after the Set that also
 * shows the name as text, so both would answer to the Set's name: the row is
 * found by its attribute instead, and `Included` is looked up inside it.
 */
export async function authorTokenTheme(
  harness: Harness,
  theme: TokenThemeSpec,
): Promise<void> {
  requireText(theme.group, 'Theme Group name');
  requireText(theme.name, 'Theme name');
  await withTokensManagement(harness, async () => {
    const existing = await findAllByAccessibleName(
      harness.target,
      harness.automationProfile,
      theme.group,
      await tokenThemesRoot(),
    );
    if (existing.length === 0) {
      await harness.input.clickControl(
        await namedControl(harness, ADD_THEME_GROUP, tokenThemesRoot),
      );
      await (
        await harness.editor.property(NEW_THEME_GROUP_NAME)
      ).setValue(theme.group);
      await namedControl(harness, theme.group, tokenThemesRoot);
    }
    await harness.input.clickControl(
      await namedControl(
        harness,
        `Add theme to ${theme.group}`,
        tokenThemesRoot,
      ),
    );
    await (await harness.editor.property(NEW_THEME_NAME)).typeValue(theme.name);
    // The current UI saves the name and membership atomically. Explicitly set
    // Off too: the form can inherit membership from the active theme.
    const memberships = await findAllElements<WebdriverIO.Element>(
      browser,
      '[aria-label="Manage"] [role="group"][aria-label$=" membership"]',
    );
    const availableSets: string[] = [];
    for (const row of memberships) {
      const label = await row.getAttribute('aria-label');
      if (typeof label !== 'string')
        throw new Error('Theme membership row has no name');
      const setName = label.slice(0, -' membership'.length);
      availableSets.push(setName);
      const choice = await namedControl(
        harness,
        theme.enables.includes(setName) ? INCLUDED : 'Off',
        async () => row,
      );
      if ((await choice.getAttribute('aria-pressed')) !== 'true') {
        await harness.input.clickControl(choice);
        await waitUntil(
          async () => (await choice.getAttribute('aria-pressed')) === 'true',
          {
            description: `${JSON.stringify(setName)} membership in new theme ${JSON.stringify(theme.name)}`,
          },
        );
      }
    }
    for (const setName of theme.enables) {
      if (!availableSets.includes(setName))
        throw new Error(
          `Theme creation does not offer Set ${JSON.stringify(setName)}`,
        );
    }
    await harness.input.clickControl(
      await namedControl(harness, 'Create theme'),
    );
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      `Sets in ${theme.name}`,
    );
  });
}

/**
 * Whether the Theme named `name` is its group's ACTIVE Theme, read off its
 * segment in the List header's Theme row (a group of up to three Themes).
 *
 * Scoped by VIEW: the Table's Themes column has a row per Theme that is also
 * `aria-pressed` — meaning "shown in the right pane", not "active" — and that
 * column is not in the document while the List is showing, so the List's
 * segment is then the only control answering to the Theme's name.
 */
export async function readTokenThemeActive(
  harness: Harness,
  name: string,
): Promise<boolean> {
  await openTokensList(harness);
  const segment = await namedControl(harness, name);
  return (await segment.getAttribute('aria-pressed')) === 'true';
}

/**
 * Switch Token Themes on through the panel's Theme rows. Each name is one
 * segment of its group's row (≤ 3 Themes per group in every spec), and picking
 * one makes it its group's active Theme — other groups are left as they are.
 *
 * Each pick settles on the segment publishing itself as pressed.
 */
export async function activateTokenThemes(
  harness: Harness,
  names: readonly string[],
): Promise<void> {
  if (names.length === 0) {
    throw new Error('Activating Token Themes needs at least one Theme name');
  }
  for (const name of names) {
    await harness.input.clickControl(await namedControl(harness, name));
    await waitUntil(
      async () =>
        (await (
          await namedControl(harness, name)
        ).getAttribute('aria-pressed')) === 'true',
      {
        description: `the Token Theme ${JSON.stringify(name)} to become active`,
      },
    );
  }
}

/** Every option the open list is offering, by its visible label. */
async function listboxOptions(): Promise<
  readonly Readonly<{ element: WebdriverIO.Element; label: string }>[]
> {
  const elements = await findAllElements<WebdriverIO.Element>(
    browser,
    '[role="listbox"] [role="option"]',
  );
  const labels = await Promise.all(
    elements.map(async (element) => (await element.getText()).trim()),
  );
  return elements.map((element, index) =>
    Object.freeze({ element, label: labels[index] ?? '' }),
  );
}

/**
 * The open list's option for `name` — its label exactly, or `name` followed by
 * one of `suffixes`.
 */
function listboxOption(
  name: string,
  suffixes: readonly string[] = [],
): Promise<WebdriverIO.Element> {
  requireText(name, 'option name');
  const accepted = new Set([name, ...suffixes.map((suffix) => name + suffix)]);
  return waitUntilValue(
    async () => {
      try {
        const options = await listboxOptions();
        const matches = options.filter((option) => accepted.has(option.label));
        if (matches.length > 1) {
          throw new Error(
            `Expected one option ${JSON.stringify(name)}, found ${matches.length}`,
          );
        }
        const match = matches[0];
        return match === undefined
          ? retryableObservation(
              new Error(
                `The open list offers ${JSON.stringify(
                  options.map((option) => option.label),
                )}, not ${JSON.stringify(name)}`,
              ),
            )
          : observedValue(match.element);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    { description: `the option ${JSON.stringify(name)} in the open list` },
  );
}

// ── Authoring ───────────────────────────────────────────────────────────────

/**
 * Write one Token through the real editor — type, path, value — and settle on
 * its chip appearing in the panel.
 *
 * The type is picked in the editor's type grid ("Add token" opens it without
 * one), the path is typed whole into Name because a dotted name IS the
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
  const form = await openNewTokenForm(harness, token.type);
  // `typeValue`, not `setValue`: Enter in the editor CREATES the Token, so a
  // field committed with Enter would submit the form before the rest is in.
  await (await form.property(TOKEN_NAME_FIELD)).typeValue(token.path);
  await authorTokenValue(harness, form, token);
  await saveToken(form);
  await tokenChipElement(harness, token.path);
}

/**
 * Open the create form from "Add token", pick one type in its type grid
 * (behind "More" when it is not one of the common few), and hand back the form
 * itself.
 *
 * The HANDLE, not just the act, because a case about a form being REFUSED has
 * to keep reading that form: whether its Save will commit, and what it says
 * when it will not. Both of those questions are asked of controls the inspector
 * also names, so they are asked of the dialog rather than of the document.
 */
export async function openNewTokenForm(
  harness: Harness,
  type: TokenType,
): Promise<DialogHarness> {
  const addControls = await findAllByAccessibleName(
    harness.target,
    harness.automationProfile,
    ADD_TOKEN,
    browser,
  );
  await (
    await harness.editor.property(
      addControls.length > 0 ? ADD_TOKEN : CREATE_FIRST_TOKEN,
    )
  ).click();
  const form = harness.editor.dialog(NEW_TOKEN_DIALOG);
  await form.waitForOpen();
  const label = TOKEN_TYPE_LABEL[type];
  if (!COMMON_TYPE_LABELS.has(label)) {
    await (await form.property(MORE_TYPES)).click();
  }
  await (await form.property(label)).click();
  return form;
}

/**
 * Open one Token's form through the chip's own menu — the way a designer edits
 * a Token they can see.
 *
 * The returned {@link DialogHarness} is what makes this usable WHILE A NODE IS
 * SELECTED: the form's fields are called `Name` and `Value`, and so are the
 * inspector's, so a document-scoped lookup could only call that an ambiguity.
 */
export async function openTokenForm(
  harness: Harness,
  path: string,
): Promise<DialogHarness> {
  await harness.editor.contextMenu.openOn(
    await tokenChipElement(harness, path),
  );
  await harness.editor.contextMenu.select([EDIT_TOKEN_ROW]);
  const form = harness.editor.dialog(EDIT_TOKEN_DIALOG);
  await form.waitForOpen();
  return form;
}

/** Close an open EDIT form; closing commits its live draft. */
export async function saveTokenForm(form: DialogHarness): Promise<void> {
  await (await form.property(CLOSE_TOKEN_EDITOR)).click();
  await form.waitForClosed();
}

/** Abandon the open Token form and settle on it closing. */
export async function cancelTokenForm(form: DialogHarness): Promise<void> {
  await (await form.property(CANCEL_TOKEN)).click();
  await form.waitForClosed();
}

/**
 * Whether the open Token form will accept its draft — the one thing a refusal
 * is visible as.
 *
 * The form states its objection in prose beside the field, but that prose
 * carries no role and no name, so nothing outside the pixels can read it. What
 * IS published is the Save button's own disabled state, which is also what the
 * designer acts on: the form will not take this, and says so by not offering to.
 */
export async function tokenFormAcceptsDraft(
  form: DialogHarness,
): Promise<boolean> {
  return (await form.property(SAVE_TOKEN)).enabled();
}

/** Wait until the open Token form settles on accepting (or refusing) its draft. */
export async function waitForTokenFormAcceptsDraft(
  form: DialogHarness,
  expected: boolean,
): Promise<void> {
  await waitUntil(
    async () => (await tokenFormAcceptsDraft(form)) === expected,
    {
      description: expected
        ? 'the Token form to accept its draft'
        : 'the Token form to refuse its draft',
    },
  );
}

async function authorTokenValue(
  harness: Harness,
  form: DialogHarness,
  token: TokenSpec,
): Promise<void> {
  if (token.type === 'color') {
    await authorColorValue(harness, token.value);
    return;
  }
  if (typeof token.value === 'string') {
    await setModalField(harness, form, TOKEN_VALUE_FIELD, token.value);
    return;
  }
  if (token.type === 'effect') {
    const effectLabels: Readonly<Record<string, string>> = {
      dropShadow: 'Drop shadow',
      innerShadow: 'Inner shadow',
      blur: 'Blur',
      backgroundBlur: 'Background blur',
    };
    const effectLabel = effectLabels[token.value.type ?? ''];
    if (effectLabel === undefined) {
      throw new Error(
        `Unknown Effect type ${JSON.stringify(token.value.type)}`,
      );
    }
    await (await form.property('Effect type')).click();
    await (await listboxOption(effectLabel)).click();
    const value = form.group(TOKEN_VALUE_FIELD);
    for (const [key, source] of Object.entries(token.value)) {
      if (key === 'type') continue;
      const label =
        key === 'radius'
          ? 'Blur'
          : key === 'color'
            ? 'Color value'
            : compositeFieldLabel(key);
      await setModalField(harness, value, label, source);
    }
    return;
  }
  const parts = Object.entries(token.value);
  if (parts.length === 0) {
    throw new Error(
      `Composite Token ${JSON.stringify(token.path)} was given no fields to author`,
    );
  }
  // A composite's fields are asked for inside its `Value` group: the type grid
  // beside it offers `Color` and `Font size` too.
  const value = form.group(TOKEN_VALUE_FIELD);
  for (const [key, source] of parts) {
    await setModalField(harness, value, compositeFieldLabel(key), source);
  }
}

/**
 * A colour is authored through the picker its swatch opens, because the hex
 * field standing beside that swatch has NO accessible name — the wrapping
 * `Value` label is claimed by the swatch button, which carries its own. The
 * picker's field is named, so that is the one this drives.
 *
 * The picker is left open: saving unmounts the editor and its nested picker,
 * so the next Token starts clean without an extra dismissal gesture.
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
  scope: Pick<DialogHarness, 'property'>,
  name: string,
  value: string,
): Promise<void> {
  const control = await namedFormControl(harness, name);
  if ((await control.getTagName()).toLowerCase() === 'select') {
    await selectOptionByValue(control, value);
    return;
  }
  await (await scope.property(name)).typeValue(value);
}

/** Create the Token, once the form accepts its draft. */
async function saveToken(form: DialogHarness): Promise<void> {
  const save = await form.property(SAVE_TOKEN);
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

/**
 * The bare canvas colour next to `Rectangle`: one small patch half-way down the
 * gap between its box and `Shadowed`'s, the node laid out below it.
 *
 * A PLACE rather than a majority. `canvasPixel()` reports the dominant colour
 * of the whole visible canvas rect, and that rect runs under the floating
 * panels — the Tokens work space, the Layers card and the inspector — so with
 * those open (and in the dark appearance, where their surface is one flat
 * colour) the "background" it reports is a panel's surface, not the canvas.
 * The gap between two fixture shapes is canvas by construction.
 */
export async function canvasPixelBelowRectangle(
  harness: Harness,
): Promise<CanvasPixel> {
  const above = await (
    await harness.editor.node(TOKENS_FIXTURE.rectangle)
  ).bounds();
  const below = await (
    await harness.editor.node(TOKENS_FIXTURE.shadowed)
  ).bounds();
  const gapTop = above.y + above.height;
  const gapBottom = below.y;
  const left = Math.max(above.x, below.x);
  const right = Math.min(above.x + above.width, below.x + below.width);
  if (gapBottom - gapTop < 8 || right - left < 8) {
    throw new Error(
      `No bare canvas between ${TOKENS_FIXTURE.rectangle} ${JSON.stringify(above)} and ${TOKENS_FIXTURE.shadowed} ${JSON.stringify(below)}`,
    );
  }
  const middle = (gapTop + gapBottom) / 2;
  return harness.editor.canvas.rectPixel({
    x: (left + right) / 2 - 2,
    y: middle - 1,
    width: 4,
    height: 2,
  });
}

/**
 * Take the editor's chrome OFF the node a probe is about to look at, by
 * choosing a different layer.
 *
 * ANY PIXEL PROBE NEAR A SHAPE'S EDGE NEEDS THIS FIRST. Selecting a node draws
 * the editor's chrome OVER it — an outline along every edge, a handle on every
 * corner and edge midpoint — and the chrome is opaque, so a sample taken there
 * reads the chrome instead of the shape. Measured on the `Rectangle`: all four
 * corner samples came back `(79, 110, 247)`, which is `--selection` to the
 * digit, and the top edge's midpoint came back `(254, 254, 254)`, the white
 * inside of its resize handle. Only a node's INTERIOR is safe while it is
 * selected, which is why the fill cases keep sampling as they are.
 *
 * Choosing a LAYER rather than clicking empty canvas, and `Auto Frame` rather
 * than any layer. Clearing the selection needs a patch of canvas that is empty
 * AND clear of the editor's floating surfaces, and where those surfaces sit
 * depends on the window: a point measured between `Text` and `Auto Frame`
 * landed inside the AI prompt, so the click never reached the canvas and the
 * selection never changed. A layer has a NAME, which no window size moves. Auto
 * Frame is the one the fixture places furthest from the three subjects a spec
 * probes on the canvas, so the chrome that follows this call cannot reach any
 * of them.
 */
export async function selectElsewhere(harness: Harness): Promise<void> {
  await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
}

// ── Chips ───────────────────────────────────────────────────────────────────

/**
 * The chip for one Token, so a gesture can be sent to it.
 *
 * A chip is FOUND by its full dotted path, which lives in the tooltip it
 * carries — its visible label, and therefore its accessible name, is the LEAF
 * alone, so `color.brand` and `spacing.brand` answer to the same name. The
 * tooltip's first line is the path.
 *
 * The CONTROL rather than its bounds: the Tokens list scrolls, and a rect
 * measured out of it stops being the chip's the moment it does. Every gesture
 * this kit sends to a chip therefore goes through the harness's control-aimed
 * routes, which scroll it into reach first.
 */
export function tokenChipControl(
  harness: Harness,
  path: string,
): Promise<WebdriverIO.Element> {
  return tokenChipElement(harness, path);
}

/**
 * What one Token's chip says about itself, line by line.
 *
 * The chip's tooltip is where the panel publishes a Token's own account of
 * itself: its path, the source it was written with, and what that source
 * RESOLVES to (or `Resolved: unresolved` when it does not). It is the only
 * place a designer can read a Token's value without opening its form, which is
 * what makes it the cheap read-back an authoring case wants.
 */
export async function readTokenChipLines(
  harness: Harness,
  path: string,
): Promise<readonly string[]> {
  const tooltip = await (
    await tokenChipElement(harness, path)
  ).getAttribute('title');
  return typeof tooltip === 'string' ? tooltip.split('\n') : [];
}

/**
 * Wait until the Tokens panel has no chip for this path — the Token itself is
 * gone. Scoped to the panel's list on purpose: a deleted Token's bindings
 * still NAME it elsewhere (the inspector's unresolved pills), and that is the
 * product working, not the Token surviving.
 */
export async function waitForTokenChipAbsent(
  harness: Harness,
  path: string,
): Promise<void> {
  requireText(path, 'Token path');
  await waitUntilValue(
    async () => {
      try {
        const candidates = await findAllElements<WebdriverIO.Element>(
          browser,
          TOKEN_CHIP_SELECTOR,
        );
        const tooltips = await Promise.all(
          candidates.map((candidate) => candidate.getAttribute('title')),
        );
        return tooltips.some((tooltip) => firstLine(tooltip) === path)
          ? retryableObservation(
              new Error(`Token ${JSON.stringify(path)} is still in the panel`),
            )
          : observedValue(true);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    { description: `no Token chip for ${JSON.stringify(path)}` },
  );
}

/**
 * The tooltip of a bound Token pill, found by the pill's accessible name. A
 * pill whose Token is gone says `<path> — unresolved`.
 */
export async function readBoundTokenPillTitle(
  harness: Harness,
  pillName: string,
): Promise<string | null> {
  return (await namedControl(harness, pillName)).getAttribute('title');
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

/** Take a Token off the selection with its pill's ✕. */
export async function unbindToken(
  harness: Harness,
  path: string,
): Promise<void> {
  await harness.input.clickControl(
    await namedControl(harness, `Unbind ${path}`),
  );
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
  await harness.editor.contextMenu.openOn(
    await tokenChipElement(harness, path),
  );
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
  await harness.editor.contextMenu.openOn(
    await tokenChipElement(harness, path),
  );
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

/**
 * Whether an offer read by {@link readTokenApplyOffer} reaches one target, at
 * the top level or inside a group.
 */
export function offersTarget(
  offer: readonly TokenApplyPath[],
  target: string,
): boolean {
  return offer.some((path) => path[path.length - 1] === target);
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
  return observeAppearanceProperty(
    harness,
    tokenBindingControl(field),
    (control) => control.value(),
  );
}

/**
 * A property that is not a Token target at all: it publishes no binding
 * readout. Read immediately — the property itself is already on screen, so
 * there is nothing to wait for — and the property's own control must exist,
 * so a case can never pass because the inspector had not rendered yet.
 */
export async function expectNoTokenBinding(
  harness: Harness,
  field: string,
): Promise<void> {
  requireText(field, 'property field');
  await harness.editor.property(field);
  const readouts = await findAllByAccessibleName(
    harness.target,
    harness.automationProfile,
    tokenBindingControl(field),
    browser,
  );
  if (readouts.length > 0) {
    throw new Error(
      `${field} must not be a Token target, but it publishes ${JSON.stringify(tokenBindingControl(field))}`,
    );
  }
}

/** Wait until a property's binding readout settles on `expected`. */
export async function waitForTokenBinding(
  harness: Harness,
  field: string,
  expected: string,
): Promise<void> {
  await observeAppearanceProperty(
    harness,
    tokenBindingControl(field),
    (control) => control.waitForValue(expected),
  );
}

/** The visible value of one named property control. */
export async function readPropertyValue(
  harness: Harness,
  name: string,
): Promise<string> {
  requireText(name, 'property name');
  return observeAppearanceProperty(harness, name, (control) => control.value());
}

/** Wait until a named property control shows `expected`. */
export async function waitForPropertyValue(
  harness: Harness,
  name: string,
  expected: string,
): Promise<void> {
  requireText(name, 'property name');
  await observeAppearanceProperty(harness, name, (control) =>
    control.waitForValue(expected),
  );
}

// ── Binding from the inspector ──────────────────────────────────────────────

const TOKEN_PICKER = 'Token picker';
const COLOR_PICKER = 'Color picker';
const DETACH_TOKEN = 'Detach';
const CREATE_TOKEN_FROM_VALUE = 'Create token from value';

/**
 * Open a property's Token picker through its binding control — the Token
 * trigger beside its label while unbound, its pill once bound — the control
 * that also reads the binding back, so a spec opens the picker the way it reads.
 */
export async function openInspectorTokenPicker(
  harness: Harness,
  field: string,
): Promise<DialogHarness> {
  await (await harness.editor.property(tokenBindingControl(field))).click();
  const picker = harness.editor.dialog(TOKEN_PICKER);
  await picker.waitForOpen();
  return picker;
}

/** Pick and verify a binding, then dismiss the current persistent picker. */
export async function bindTokenFromInspector(
  harness: Harness,
  field: string,
  path: string,
): Promise<void> {
  requireText(path, 'Token path');
  const picker = await openInspectorTokenPicker(harness, field);
  await (await picker.property(path)).click();
  await waitForTokenBinding(harness, field, path);
  await picker.waitForOpen();
  await harness.input.keyboard.press('Escape');
  await picker.waitForClosed();
}

/** Take a Token off a property through its picker's Detach. */
export async function detachTokenFromInspector(
  harness: Harness,
  field: string,
): Promise<void> {
  const picker = await openInspectorTokenPicker(harness, field);
  await (await picker.property(DETACH_TOKEN)).click();
  await picker.waitForClosed();
}

/**
 * The keyboard route to the same picker: click into the field and type `{` as
 * the first edit. Hands the picker back with its search focused.
 */
export async function openInspectorTokenPickerByBrace(
  harness: Harness,
  field: string,
): Promise<DialogHarness> {
  await harness.input.clickControl(await namedControl(harness, field));
  await harness.input.keyboard.type('{');
  const picker = harness.editor.dialog(TOKEN_PICKER);
  await picker.waitForOpen();
  return picker;
}

/**
 * Right-click a field → "Create token from value", name the Token the editor
 * opens holding the field's value, and create it; the field is bound to it.
 */
export async function createTokenFromField(
  harness: Harness,
  field: string,
  path: string,
): Promise<void> {
  requireText(path, 'Token path');
  await harness.editor.contextMenu.openOn(await namedControl(harness, field));
  await harness.editor.contextMenu.select([CREATE_TOKEN_FROM_VALUE]);
  const form = harness.editor.dialog(NEW_TOKEN_DIALOG);
  await form.waitForOpen();
  await (await form.property(TOKEN_NAME_FIELD)).typeValue(path);
  await saveToken(form);
  await form.waitForClosed();
}

/** Bind a colour property from the Tokens tab its colour value opens. */
export async function bindColorTokenFromInspector(
  harness: Harness,
  field: string,
  path: string,
): Promise<void> {
  requireText(path, 'Token path');
  await (await harness.editor.property(tokenBindingControl(field))).click();
  const picker = harness.editor.dialog(COLOR_PICKER);
  await picker.waitForOpen();
  await (await picker.property(path)).click();
  await waitForTokenBinding(harness, field, path);
  await picker.waitForOpen();
  await harness.input.keyboard.press('Escape');
  await picker.waitForClosed();
}

// ── Shared plumbing ─────────────────────────────────────────────────────────

/**
 * The one control with this accessible name, as an ELEMENT.
 *
 * Needed wherever a gesture is sent to a control rather than read off it — a
 * right-click on a Set row, a press on an option inside a portalled list — since
 * the harness's property control publishes what a control SAYS and not the
 * handle its own input routes take.
 */
async function namedControl(
  harness: Harness,
  name: string,
  root: () => Promise<
    AccessibleNameSearchRoot<WebdriverIO.Element>
  > = async () => browser,
): Promise<WebdriverIO.Element> {
  requireText(name, 'control name');
  return waitUntilValue(
    async () => {
      try {
        const controls = await interactiveWhenAmbiguous(
          harness,
          await findAllByAccessibleName(
            harness.target,
            harness.automationProfile,
            name,
            await root(),
          ),
        );
        if (controls.length > 1) {
          throw new Error(
            `Expected one control named ${JSON.stringify(name)}, found ${controls.length}`,
          );
        }
        const control = controls[0];
        return control === undefined
          ? retryableObservation(
              new Error(`Control ${JSON.stringify(name)} is not materialized`),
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
    { description: `one control named ${JSON.stringify(name)}` },
  );
}

/** What a person can operate, by tag or by ARIA role. */
const INTERACTIVE_TAGS = new Set(['button', 'input', 'select', 'textarea']);
const INTERACTIVE_ROLES = new Set([
  'button',
  'checkbox',
  'combobox',
  'menuitem',
  'option',
  'radio',
  'switch',
  'tab',
  'textbox',
]);

/**
 * Keep only the operable matches when a name matched more than one element.
 *
 * A segment of the Theme row is a button whose `title` and inner text both say
 * the Theme's name, so the accessible-name union returns the button AND its
 * text span — one control, two nodes. Narrowing to what can be operated is the
 * same rule the harness's property lookup applies; a genuine ambiguity between
 * two controls survives it. DOM-only: a native tree names controls, not spans.
 */
async function interactiveWhenAmbiguous(
  harness: Harness,
  elements: readonly WebdriverIO.Element[],
): Promise<readonly WebdriverIO.Element[]> {
  if (elements.length <= 1) return elements;
  if (
    accessibilityAdapterKey(harness.target, harness.automationProfile) !==
    'web-aria'
  ) {
    return elements;
  }
  const operable = await Promise.all(
    elements.map(async (element) => {
      const role = await element.getAttribute('role');
      if (typeof role === 'string') return INTERACTIVE_ROLES.has(role);
      return INTERACTIVE_TAGS.has((await element.getTagName()).toLowerCase());
    }),
  );
  const kept = elements.filter((_, index) => operable[index] === true);
  // Nothing operable among several matches is still an ambiguity; hand the
  // original list back so the caller fails loudly instead of finding nothing.
  return kept.length === 0 ? elements : kept;
}

/**
 * The one form control with this accessible name.
 *
 * Narrower than the harness's property lookup on purpose: this needs the
 * ELEMENT, so an enumerated field can be chosen through it, and a label
 * answering to the same name is not one. WHICH selectors find a form control is
 * the harness's knowledge, not this file's — so all that is left here is the
 * "one or none" decision.
 */
async function namedFormControl(
  harness: Harness,
  name: string,
): Promise<WebdriverIO.Element> {
  requireText(name, 'form control name');
  return waitUntilValue(
    async () => {
      try {
        const controls = await findAllFormControlsByAccessibleName(
          harness.target,
          harness.automationProfile,
          name,
          browser,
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
