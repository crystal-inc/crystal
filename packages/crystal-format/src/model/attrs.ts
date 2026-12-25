import {
  ENDPOINT_STYLES,
  createDefaultEndpoints,
  canNodeTypeCarryComponent,
  createNode,
  createInstanceNode,
  createStandaloneTextFragment,
  type NodeComponents,
  type NodeType,
  type TransformComponent,
} from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import {
  validatePathSubPaths,
  withPathSubPathDefaults,
} from '@repo/engine/serialization';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexDirection,
  type FlexItemLayout,
  type FlexLayout,
} from '@repo/engine/layout';
import {
  createDefaultStroke,
  hexToRgba,
  rgbaToHex,
  rgbaToHex8,
  solidFill,
  type Fill,
  type Paint,
  type Stroke,
} from '@repo/paint';
import { createCacheScope, perCornerValue, uniformValue } from '@repo/shared';
import { behaviorSpec } from './behaviorAttr';
import { instanceOverridesSpec } from './instanceOverridesAttr';
import { sameDocumentJson } from './canonical';
import { prototypeSpec } from './prototypeAttr';
import {
  BLEND_MODE_NAMES,
  effectError,
  fillError,
  listError,
  withNormalizedStops,
  strokeError,
} from './paintShape';
import {
  canonicalNumber,
  canonicalizeAttributeValue,
  canonicalizeValue,
} from './numbers';
import { SILENT_PRECISION, type PrecisionPolicy } from './precision';
import { NODE_TAGS } from './tags';
import type { CrystalAttrValue, CrystalAttrs, CrystalTextDoc } from './types';

export interface AttrDiagnostic {
  readonly code: 'unknown-attr' | 'invalid-attr';
  readonly attr: string;
  readonly message: string;
  /** Which part of the value the diagnostic is about (e.g. `entry 2 "id"`), when the attribute has parts. */
  readonly detail?: string;
  /**
   * Set when a lenient repair removed a whole part of the value (`'part'`,
   * e.g. one behavior entry) or the whole value (`'value'`), rather than
   * adjusting it. `partId` names the removed part when it carried an id.
   */
  readonly loss?: 'part' | 'value';
  readonly partId?: string;
  /** What the attribute accepts, when the value was refused (e.g. `"#rrggbb" or [fill, …]`). */
  readonly expected?: string;
  /** A short excerpt of the refused value. */
  readonly got?: string;
}

/** A refused value with what the attribute accepts (`expected`) and what it was given (`got`). */
export interface AttrWriteError {
  readonly message: string;
  readonly expected: string;
  readonly got: string;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Draft = Mutable<NodeComponents>;

export interface AttrSpec<
  K extends keyof NodeComponents = keyof NodeComponents,
> {
  readonly attr: string;
  readonly component: K;
  /** Printed even when equal to the type default. */
  readonly alwaysPrint?: boolean;
  /**
   * Attrs that share a group (e.g. `stroke`/`strokeWidth`/`strokeAlign`, or
   * `layout` and its companions) are a single printing decision: if ANY member
   * differs from its type default, the WHOLE group prints, including members
   * that individually happen to equal their default, because a companion is
   * meaningless (and fails to parse) without its primary. Defaults to `attr`
   * (a singleton group), so ungrouped specs keep their independent decision.
   */
  readonly group?: string;
  /** The value carries markup: print every `<` as `\u003c` so it can never close a tag or section. */
  readonly printInert?: boolean;
  /**
   * How a collapsed window line prints this attribute: under `attr` (a name of its
   * own, so the summary can never be mistaken for the value) as `summarize(value)`.
   * Parsing accepts and ignores every summary name: a collapsed line still parses.
   */
  readonly collapsedSummary?: {
    readonly attr: string;
    summarize(value: CrystalAttrValue): CrystalAttrValue;
  };
  /**
   * A value the format treats as no attribute at all: parsing (strict and lenient)
   * drops it silently before validation, so the parsed model matches what `read`
   * prints and what `fromWorkspace` produces for the same component.
   */
  readonly absentWhen?: (value: CrystalAttrValue) => boolean;
  /**
   * Always read while the node carries `attr` (e.g. `gap` on a `layout` frame), so a text
   * that leaves it out means `value`: parsing (strict and lenient) fills it in once the node
   * is validated, and the parsed model matches what `fromWorkspace` produces.
   */
  readonly impliedBy?: {
    readonly attr: string;
    readonly value: CrystalAttrValue;
  };
  /**
   * Lenient-only repair, run before validation: returns the value with its
   * invalid parts dropped or fixed (`undefined` drops the whole attribute) and
   * one problem per change. Strict parsing never calls it.
   */
  readonly repair?: (value: CrystalAttrValue) => {
    readonly value: CrystalAttrValue | undefined;
    readonly problems: readonly AttrDiagnostic[];
  };
  /**
   * Rounding this value to the format's precision cannot change measured geometry: it only
   * affects how a node is painted (opacity, effects, radii, image placement).
   */
  readonly geometryNeutral?: true;
  /**
   * The paints a value prints. A hex shorthand quantizes a solid colour, and for geometry a
   * colour counts only through its visibility (alpha above zero); weights still count.
   */
  readonly paints?: (
    components: NodeComponents,
  ) => readonly { readonly paint: Paint }[] | undefined;
  /** `undefined` = nothing to print for this attribute. */
  read(components: NodeComponents): CrystalAttrValue | undefined;
  /**
   * Writes into `draft`; `attrs` is the whole record for multi-attribute components. Returns an
   * error message, or an `AttrWriteError` that also says what was expected, to reject.
   */
  write(
    value: CrystalAttrValue,
    draft: Draft,
    attrs: CrystalAttrs,
  ): string | AttrWriteError | undefined;
}

// ── value codecs ────────────────────────────────────────────────

const isNum = (v: CrystalAttrValue): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const isStr = (v: CrystalAttrValue): v is string => typeof v === 'string';
const isBool = (v: CrystalAttrValue): v is boolean => typeof v === 'boolean';
const isObj = (
  v: CrystalAttrValue,
): v is { readonly [key: string]: CrystalAttrValue } =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const isArr = (v: CrystalAttrValue): v is readonly CrystalAttrValue[] =>
  Array.isArray(v);
const oneOf =
  <T extends string>(values: readonly T[]) =>
  (v: CrystalAttrValue): v is T =>
    typeof v === 'string' && (values as readonly string[]).includes(v);

/** Ensures the optional component exists on the draft, seeding it with `seed` when absent. */
function ensure<K extends keyof NodeComponents>(
  draft: Draft,
  key: K,
  seed: () => NonNullable<NodeComponents[K]>,
): NonNullable<NodeComponents[K]> {
  if (draft[key] === undefined) draft[key] = seed();
  return draft[key] as NonNullable<NodeComponents[K]>;
}

/** A single field of one component with a predicate-validated primitive/JSON value. */
function field<
  K extends keyof NodeComponents,
  F extends keyof NonNullable<NodeComponents[K]>,
>(
  attr: string,
  component: K,
  fieldName: F,
  guard: (v: CrystalAttrValue) => boolean,
  seed: () => NonNullable<NodeComponents[K]>,
  options: {
    alwaysPrint?: boolean;
    omitWhen?: (v: unknown) => boolean;
    geometryNeutral?: true;
  } = {},
): AttrSpec<K> {
  return {
    attr,
    component,
    alwaysPrint: options.alwaysPrint,
    ...(options.geometryNeutral ? { geometryNeutral: true } : {}),
    read(components) {
      const comp = components[component];
      if (comp === undefined) return undefined;
      const value = (comp as NonNullable<NodeComponents[K]>)[
        fieldName
      ] as unknown;
      if (value === undefined || options.omitWhen?.(value)) return undefined;
      return value as CrystalAttrValue;
    },
    write(value, draft) {
      if (!guard(value))
        return `${attr}: unexpected value ${JSON.stringify(value)}`;
      (ensure(draft, component, seed) as unknown as Record<string, unknown>)[
        fieldName as string
      ] = value;
      return undefined;
    },
  };
}

/**
 * A field one level deeper than `field()` can address (e.g. `layoutChild.sizing.horizontal`,
 * `layoutChild.bounds.horizontal.min`): `get`/`set` reach into the nested shape directly.
 */
function nestedField<K extends keyof NodeComponents>(
  attr: string,
  component: K,
  get: (comp: NonNullable<NodeComponents[K]>) => CrystalAttrValue | undefined,
  set: (comp: NonNullable<NodeComponents[K]>, value: CrystalAttrValue) => void,
  guard: (v: CrystalAttrValue) => boolean,
  seed: () => NonNullable<NodeComponents[K]>,
): AttrSpec<K> {
  return {
    attr,
    component,
    read(components) {
      const comp = components[component];
      if (comp === undefined) return undefined;
      return get(comp as NonNullable<NodeComponents[K]>);
    },
    write(value, draft) {
      if (!guard(value))
        return `${attr}: unexpected value ${JSON.stringify(value)}`;
      set(ensure(draft, component, seed), value);
      return undefined;
    },
  };
}

// ── seeds for optional components ───────────────────────────────

const seeds = {
  children: (): NonNullable<NodeComponents['children']> => ({}),
  layoutChild: (): NonNullable<NodeComponents['layoutChild']> => ({
    sizing: { ...DEFAULT_FLEX_ITEM_LAYOUT.sizing },
    participation: DEFAULT_FLEX_ITEM_LAYOUT.participation,
    bounds: {
      horizontal: { ...DEFAULT_FLEX_ITEM_LAYOUT.bounds.horizontal },
      vertical: { ...DEFAULT_FLEX_ITEM_LAYOUT.bounds.vertical },
    },
  }),
  constraints: () => ({ horizontal: 'min' as const, vertical: 'min' as const }),
  endpoints: createDefaultEndpoints,
  image: () => ({ src: '', fit: 'fill' as const }),
  path: () => ({ subPaths: [], fillRule: 'nonzero' as const }),
  radialShape: () => ({ pointCount: 3 }),
  componentSet: () => ({ defaultVariantId: '', variantAxes: [] }),
  componentVariant: () => ({ coordinates: {} }),
  instance: () => ({ componentSetId: '', variantId: '' }),
  instanceOverrides: () => ({ properties: [] }),
  componentPropertyDefs: () => ({ definitions: [] }),
  componentPropertyRefs: () => ({}),
  componentProperties: () => ({ values: {} }),
  valueSources: () => ({ sources: {} }),
  themeOverrides: () => ({ overrides: {} }),
  layoutGrids: () => ({ grids: [] }),
  exportSettings: () => ({ settings: [] }),
  points: () => ({ points: [] }),
  effects: () => ({ effects: [] }),
  fills: () => ({ fills: [] }),
  strokes: () => ({ strokes: [] }),
  cornerRadius: () => ({ cornerRadius: uniformValue(0) }),
  cornerSmoothing: () => ({ cornerSmoothing: 0 }),
  transform: (): TransformComponent => ({
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
  }),
  appearance: () => ({
    opacity: 1,
    visible: true,
    locked: false,
    blendMode: 'normal' as const,
  }),
};

// ── fill / stroke shorthand ─────────────────────────────────────

/**
 * The collection items as the text shows them. Every stored item carries a
 * `referenceId`, but the text prints only the ids something on THIS node binds
 * to (its `bind={…}` value sources), exactly the items that carried an id
 * before ids were mandatory, so the printed text is unchanged and a plain
 * solid still prints as hex. An id the text leaves out is not lost:
 * `applyPatch` hands it back to the item replacing it at the same position
 * (see `withCarriedItemIds`).
 */
function printedItems<T extends { readonly referenceId?: string }>(
  components: NodeComponents,
  kind: 'fill' | 'stroke' | 'effect',
  items: readonly T[],
): readonly T[] {
  const bound = new Set<string>();
  for (const key of Object.keys(components.valueSources?.sources ?? {})) {
    const [keyKind, id] = key.split(':');
    if (keyKind === kind && id) bound.add(id);
  }
  if (
    items.every(
      (item) => item.referenceId === undefined || bound.has(item.referenceId),
    )
  )
    return items;
  return items.map((item) => {
    if (item.referenceId === undefined || bound.has(item.referenceId))
      return item;
    const { referenceId: _referenceId, ...rest } = item;
    return rest as unknown as T;
  });
}

function isPlainSolid(item: {
  paint: { type: string; color?: { a: number } };
  opacity: number;
  visible: boolean;
  blendMode?: string;
  referenceId?: string;
}): boolean {
  return (
    item.paint.type === 'solid' &&
    item.opacity === 1 &&
    item.visible &&
    item.blendMode === undefined &&
    item.referenceId === undefined
  );
}

function hexOf(color: { r: number; g: number; b: number; a: number }): string {
  return color.a === 1 ? rgbaToHex(color) : rgbaToHex8(color);
}

/**
 * `attrsFromComponents` canonicalizes every printed number to 4 decimals
 * (`canonicalNumber`) AFTER every `AttrSpec.read` runs, including whichever
 * branch `fillSpec`/`strokeSpec` took, so the shorthand decision below has
 * to be judged against THAT canonicalized color: whatever `attrsFromComponents`
 * is about to print IS what the round-trip check must run on, or the decision
 * and the printed value can disagree.
 */
function canonicalColor(color: {
  r: number;
  g: number;
  b: number;
  a: number;
}): { r: number; g: number; b: number; a: number } {
  return {
    r: canonicalNumber(color.r),
    g: canonicalNumber(color.g),
    b: canonicalNumber(color.b),
    a: canonicalNumber(color.a),
  };
}

/**
 * `rgbaToHex`/`rgbaToHex8` quantize each channel to 8 bits, so the hex
 * shorthand is only sound when encoding then decoding a color reproduces it
 * exactly; otherwise printing it would silently change the node's actual
 * color on the next parse. `color` here is already the CANONICAL (4-decimal)
 * value the caller is about to print, and the decoded `back` value is
 * canonicalized the SAME way before comparing: `hexToRgba('#0b1020')` is
 * `{ r: 11/255, g: 16/255, b: 32/255 }`, none of which sits on the 4-decimal
 * grid, so comparing it directly against its own rounded self (`0.0431` vs
 * `0.043137254901960784`) would always fail and wrongly print this ordinary,
 * already-hex-exact color as an array. Canonicalizing `back` too restores the
 * question to "does encoding then decoding this canonical color reproduce the
 * SAME canonical color", which an ordinary hex-native color (`#0b1020`) and
 * a color a few ulps off a clean fraction (`0.2 + Number.EPSILON`, canonical
 * `0.2`) both answer yes to immediately, while a genuinely lossy value
 * (`a: 0.5`: `127.5` has no exact byte) still correctly answers no.
 */
function hexRoundTrips(color: {
  r: number;
  g: number;
  b: number;
  a: number;
}): boolean {
  const back = canonicalColor(hexToRgba(hexOf(color)));
  return (
    back.r === color.r &&
    back.g === color.g &&
    back.b === color.b &&
    back.a === color.a
  );
}

/**
 * The hex a colour prints as, judged on its canonical value (see `hexRoundTrips`): the hex
 * of `canonicalColor(color)` when it reads back to that same canonical colour, else `null`.
 */
export function exactHex(color: {
  r: number;
  g: number;
  b: number;
  a: number;
}): string | null {
  const canonical = canonicalColor(color);
  return hexRoundTrips(canonical) ? hexOf(canonical) : null;
}

/** A hex colour the v1 `fill` / `stroke` shorthand reads: `#rrggbb` or `#rrggbbaa`. */
export const HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** What `fill` / `stroke` accept, for a diagnostic's `expected`. */
export const FILL_EXPECTED = '"#rrggbb", "#rrggbbaa" or [fill, …]';
export const STROKE_EXPECTED = '"#rrggbb", "#rrggbbaa" or [stroke, …]';

const EXCERPT_CHARS = 40;

/** A short, single-line excerpt of a refused value for a diagnostic's `got`. */
export function excerptValue(value: CrystalAttrValue): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > EXCERPT_CHARS
    ? `${text.slice(0, EXCERPT_CHARS - 1)}…`
    : text;
}

/** Shared node/span Fill syntax. Rich spans preserve item ids for range bindings. */
export function fillsToAttrValue(fills: readonly Fill[]): CrystalAttrValue {
  const only = fills.length === 1 ? fills[0]! : null;
  if (only && only.paint.type === 'solid' && isPlainSolid(only)) {
    const hex = exactHex(only.paint.color);
    if (hex !== null) return hex;
  }
  return fills as unknown as CrystalAttrValue;
}

export function fillsFromAttrValue(
  value: CrystalAttrValue,
): { fills: Fill[]; error?: never } | { error: string; fills?: never } {
  if (isStr(value)) {
    if (!HEX.test(value)) return { error: `fill: not a hex color: ${value}` };
    return { fills: [solidFill(hexToRgba(value))] };
  }
  if (isArr(value)) {
    const error = listError(value, 'fill', fillError);
    return error
      ? { error }
      : { fills: withNormalizedStops(value as unknown as Fill[]) };
  }
  return { error: 'fill: expected a hex string or an array of fills' };
}

const fillSpec: AttrSpec<'fills'> = {
  attr: 'fill',
  component: 'fills',
  alwaysPrint: true,
  paints: (components) => components.fills?.fills,
  read(components) {
    const stored = components.fills?.fills;
    return stored === undefined
      ? undefined
      : fillsToAttrValue(printedItems(components, 'fill', stored));
  },
  write(value, draft) {
    const parsed = fillsFromAttrValue(value);
    if (parsed.error !== undefined)
      return isArr(value)
        ? parsed.error
        : {
            message: parsed.error,
            expected: FILL_EXPECTED,
            got: excerptValue(value),
          };
    draft.fills = { fills: parsed.fills };
    return undefined;
  },
};

/** The attributes a stroke list prints as, exactly as `stroke` and its companions read it. */
export interface StrokeAttrs {
  readonly stroke: CrystalAttrValue;
  readonly strokeWidth?: number;
  readonly strokeAlign?: Stroke['position'];
}

/**
 * Stroke items as their attributes: `stroke="#hex"` with `strokeWidth` / `strokeAlign`
 * (each left out at its default) for one plain solid whose canonical colour round-trips
 * through hex, the JSON list otherwise. `strokes` are the items the text shows.
 */
export function strokesToAttrs(strokes: readonly Stroke[]): StrokeAttrs {
  const only = strokes.length === 1 ? strokes[0]! : null;
  if (only && only.paint.type === 'solid' && isPlainStroke(only)) {
    const hex = exactHex(only.paint.color);
    if (hex !== null && only.weight.kind === 'uniform') {
      return {
        stroke: hex,
        ...(only.weight.value === 1 ? {} : { strokeWidth: only.weight.value }),
        ...(only.position === 'center' ? {} : { strokeAlign: only.position }),
      };
    }
  }
  return { stroke: strokes as unknown as CrystalAttrValue };
}

function isPlainStroke(stroke: Stroke): boolean {
  return (
    stroke.paint.type === 'solid' &&
    isPlainSolid(stroke) &&
    stroke.weight.kind === 'uniform' &&
    stroke.dashPattern === undefined &&
    stroke.dashCap === undefined &&
    stroke.dashOffset === undefined
  );
}

const strokeSpec: AttrSpec<'strokes'> = {
  attr: 'stroke',
  component: 'strokes',
  group: 'stroke',
  paints: (components) => components.strokes?.strokes,
  read(components) {
    const stored = components.strokes?.strokes;
    if (stored === undefined) return undefined;
    return strokesToAttrs(printedItems(components, 'stroke', stored)).stroke;
  },
  write(value, draft, attrs) {
    if (isStr(value)) {
      if (!HEX.test(value))
        return {
          message: `stroke: not a hex color: ${value}`,
          expected: STROKE_EXPECTED,
          got: excerptValue(value),
        };
      // An invalid companion reports under its OWN name (see `strokeCompanion`); the
      // shorthand itself still builds, with that companion's default in its place.
      const width = isStrokeWidth(attrs.strokeWidth) ? attrs.strokeWidth : 1;
      const align = isStrokeAlign(attrs.strokeAlign)
        ? attrs.strokeAlign
        : 'center';
      const stroke: Stroke = {
        ...createDefaultStroke(),
        paint: { type: 'solid', color: hexToRgba(value) },
        weight: uniformValue(width),
        position: align,
      };
      draft.strokes = { strokes: [stroke] };
      return undefined;
    }
    if (isArr(value)) {
      const error = listError(value, 'stroke', strokeError);
      if (error) return error;
      draft.strokes = {
        strokes: withNormalizedStops(value as unknown as Stroke[]),
      };
      return undefined;
    }
    return {
      message: 'stroke: expected a hex string or an array of strokes',
      expected: STROKE_EXPECTED,
      got: excerptValue(value),
    };
  },
};

const isStrokeWidth = (v: CrystalAttrValue | undefined): v is number =>
  v !== undefined && isNum(v) && v >= 0;
const isStrokeAlign = (
  v: CrystalAttrValue | undefined,
): v is Stroke['position'] =>
  v !== undefined && oneOf(['inside', 'outside', 'center'] as const)(v);

/**
 * Companion of `stroke`: printed only for the shorthand form, consumed by `stroke`'s write.
 * It validates its OWN value, so a bad `strokeWidth` is reported as `strokeWidth`, and a
 * lenient parse drops exactly that attribute rather than the whole stroke.
 */
function strokeCompanion(
  attr: 'strokeWidth' | 'strokeAlign',
  pick: (s: Stroke) => CrystalAttrValue,
  defaultValue: CrystalAttrValue,
  valid: (v: CrystalAttrValue) => boolean,
  expected: string,
): AttrSpec<'strokes'> {
  return {
    attr,
    component: 'strokes',
    group: 'stroke',
    read(components) {
      const stored = components.strokes?.strokes;
      const strokes = stored && printedItems(components, 'stroke', stored);
      if (!strokes || typeof strokesToAttrs(strokes).stroke !== 'string')
        return undefined;
      const value = pick(strokes[0]!);
      return value === defaultValue ? undefined : value;
    },
    write(value, _draft, attrs) {
      if (typeof attrs.stroke !== 'string')
        return `${attr}: requires stroke="#hex"`;
      return valid(value) ? undefined : `${attr}: expected ${expected}`;
    },
  };
}

// ── corner radius ───────────────────────────────────────────────

const radiusSpec: AttrSpec<'cornerRadius'> = {
  attr: 'radius',
  component: 'cornerRadius',
  geometryNeutral: true,
  read(components) {
    const value = components.cornerRadius?.cornerRadius;
    if (value === undefined) return undefined;
    if (value.kind === 'uniform') return value.value;
    const { topLeft, topRight, bottomRight, bottomLeft } = value.values;
    return [topLeft, topRight, bottomRight, bottomLeft];
  },
  write(value, draft) {
    if (isNum(value) && value >= 0) {
      draft.cornerRadius = { cornerRadius: uniformValue(value) };
      return undefined;
    }
    if (
      isArr(value) &&
      value.length === 4 &&
      value.every((v) => isNum(v) && v >= 0)
    ) {
      const [topLeft, topRight, bottomRight, bottomLeft] = value as [
        number,
        number,
        number,
        number,
      ];
      draft.cornerRadius = {
        cornerRadius: perCornerValue({
          topLeft,
          topRight,
          bottomRight,
          bottomLeft,
        }),
      };
      return undefined;
    }
    return 'radius: expected a non-negative number or [tl, tr, br, bl]';
  },
};

// ── auto layout ─────────────────────────────────────────────────
//
// `@repo/engine`'s `ChildrenComponent.flexLayout` is a `FlexLayout`: direction
// + physical (horizontal/vertical) sizing & alignment + distribution + counter
// axis + stacking + padding + strokesIncludedInLayout: NOT the flat
// primary/cross-axis `LayoutConfig` the task brief assumed (that type does not
// exist in this engine). `DEFAULT_FLEX_LAYOUT` / `DEFAULT_FLEX_ITEM_LAYOUT`
// (`@repo/engine/layout`) are the engine's own canonical defaults and are what
// "omitted when default" compares against here; see task-2-report.md for the
// full attr mapping and the reasoning behind it.

const ALIGNMENTS = ['start', 'center', 'end', 'baseline'] as const;
const DISTRIBUTIONS = ['packed', 'between', 'around', 'evenly'] as const;
const CONTAINER_SIZINGS = ['fixed', 'hug'] as const;
const COUNTER_AXIS_MODES = ['auto', 'space-between'] as const;
const ITEM_SIZINGS = ['fixed', 'hug', 'fill'] as const;

function crossOf(direction: FlexDirection): FlexDirection {
  return direction === 'horizontal' ? 'vertical' : 'horizontal';
}

const layoutSpec: AttrSpec<'children'> = {
  attr: 'layout',
  component: 'children',
  group: 'layout',
  read(components) {
    const layout = components.children?.flexLayout;
    if (!layout) return undefined;
    return layout.direction === 'horizontal' ? 'row' : 'column';
  },
  write(value, draft, attrs) {
    if (!oneOf(['row', 'column'] as const)(value))
      return 'layout: expected "row" or "column"';
    const direction: FlexDirection =
      value === 'row' ? 'horizontal' : 'vertical';
    const cross = crossOf(direction);

    // Each companion validates its OWN value and reports under its own name (see
    // `layoutCompanion`); here an invalid companion simply falls back to its default, so a
    // bad `gap` never costs the node its `layout` too.
    const pick = <T extends CrystalAttrValue>(attr: string, fallback: T): T => {
      const raw = attrs[attr];
      return raw !== undefined && LAYOUT_COMPANION_GUARDS[attr]!(raw)
        ? (raw as T)
        : fallback;
    };
    const padding = pick<CrystalAttrValue>(
      'padding',
      DEFAULT_FLEX_LAYOUT.padding.top,
    );
    const sides: [number, number, number, number] = isNum(padding)
      ? [padding, padding, padding, padding]
      : (padding as [number, number, number, number]);
    const justify = pick<FlexLayout['alignment']['horizontal']>(
      'justify',
      DEFAULT_FLEX_LAYOUT.alignment[direction],
    );
    const align = pick<FlexLayout['alignment']['horizontal']>(
      'align',
      DEFAULT_FLEX_LAYOUT.alignment[cross],
    );
    const distribute = pick<FlexLayout['distribution']['mode']>(
      'distribute',
      DEFAULT_FLEX_LAYOUT.distribution.mode,
    );
    const gap = pick<number>('gap', DEFAULT_FLEX_LAYOUT.distribution.gap);
    const reverseZ = pick<boolean>('reverseZ', false);
    const wSizing = pick<FlexLayout['sizing']['horizontal']>(
      'wSizing',
      DEFAULT_FLEX_LAYOUT.sizing.horizontal,
    );
    const hSizing = pick<FlexLayout['sizing']['vertical']>(
      'hSizing',
      DEFAULT_FLEX_LAYOUT.sizing.vertical,
    );
    const wrap = pick<boolean>('wrap', DEFAULT_FLEX_LAYOUT.wrap);
    const wrapAlign = pick<FlexLayout['counterAxis']['mode']>(
      'wrapAlign',
      DEFAULT_FLEX_LAYOUT.counterAxis.mode,
    );
    const wrapTracks = attrs.wrapTracks === 'equal' ? 'equal' : undefined;
    const wrapGapRaw = attrs.wrapGap;
    const wrapGap =
      wrapGapRaw !== undefined && isNum(wrapGapRaw) ? wrapGapRaw : undefined;
    const strokeInLayout = pick<boolean>(
      'strokeInLayout',
      DEFAULT_FLEX_LAYOUT.strokesIncludedInLayout,
    );

    const alignment: FlexLayout['alignment'] = {
      horizontal: 'start',
      vertical: 'start',
    };
    alignment[direction] = justify;
    alignment[cross] = align;

    const children = ensure(draft, 'children', seeds.children);
    children.flexLayout = {
      mode: 'flex',
      direction,
      sizing: { horizontal: wSizing, vertical: hSizing },
      alignment,
      distribution: { mode: distribute, gap },
      wrap,
      ...(wrap && wrapTracks !== undefined
        ? { wrapTrackSizing: wrapTracks }
        : {}),
      counterAxis:
        wrapGap === undefined
          ? { mode: wrapAlign }
          : { mode: wrapAlign, gap: wrapGap },
      stacking: reverseZ ? 'first-on-top' : 'last-on-top',
      padding: {
        top: sides[0],
        right: sides[1],
        bottom: sides[2],
        left: sides[3],
      },
      strokesIncludedInLayout: strokeInLayout,
    };
    return undefined;
  },
};

/** What each `layout` companion accepts: its own write reports anything else under its own name. */
const LAYOUT_COMPANION_GUARDS: Readonly<
  Record<string, (v: CrystalAttrValue) => boolean>
> = {
  justify: oneOf(ALIGNMENTS),
  align: oneOf(ALIGNMENTS),
  distribute: oneOf(DISTRIBUTIONS),
  padding: (v) => isNum(v) || (isArr(v) && v.length === 4 && v.every(isNum)),
  gap: isNum,
  reverseZ: isBool,
  wrap: isBool,
  wrapAlign: oneOf(COUNTER_AXIS_MODES),
  wrapGap: isNum,
  wrapTracks: oneOf(['equal'] as const),
  strokeInLayout: isBool,
  wSizing: oneOf(CONTAINER_SIZINGS),
  hSizing: oneOf(CONTAINER_SIZINGS),
};

/** Companion of `layout`: printed when the layout exists and the value differs from the layout default. */
function layoutCompanion(
  attr: string,
  pick: (layout: FlexLayout) => CrystalAttrValue | undefined,
): AttrSpec<'children'> {
  return {
    attr,
    component: 'children',
    group: 'layout',
    read(components) {
      const layout = components.children?.flexLayout;
      return layout ? pick(layout) : undefined;
    },
    write(value, _draft, attrs) {
      if (attrs.layout === undefined)
        return `${attr}: requires layout="row" or "column"`;
      return LAYOUT_COMPANION_GUARDS[attr]!(value)
        ? undefined
        : `${attr}: unexpected value ${JSON.stringify(value)}`;
    },
  };
}

const justifyCompanion = layoutCompanion('justify', (l) =>
  l.alignment[l.direction] === 'start' ? undefined : l.alignment[l.direction],
);
const alignCompanion = layoutCompanion('align', (l) => {
  const cross = l.alignment[crossOf(l.direction)];
  return cross === 'start' ? undefined : cross;
});
const distributeCompanion = layoutCompanion('distribute', (l) =>
  l.distribution.mode === 'packed' ? undefined : l.distribution.mode,
);
// Gap and padding default to 10, which no reader guesses: every layout frame states both
// (`impliedBy` fills them in on parse, so text that leaves them out still means the default).
const gapCompanion: AttrSpec<'children'> = {
  ...layoutCompanion('gap', (l) => l.distribution.gap),
  impliedBy: { attr: 'layout', value: DEFAULT_FLEX_LAYOUT.distribution.gap },
};
const paddingCompanion: AttrSpec<'children'> = {
  ...layoutCompanion('padding', (l) => {
    const { top: t, right: r, bottom: b, left: lft } = l.padding;
    if (t === r && r === b && b === lft) return t;
    return [t, r, b, lft];
  }),
  impliedBy: { attr: 'layout', value: DEFAULT_FLEX_LAYOUT.padding.top },
};
const wSizingCompanion = layoutCompanion('wSizing', (l) =>
  l.sizing.horizontal === DEFAULT_FLEX_LAYOUT.sizing.horizontal
    ? undefined
    : l.sizing.horizontal,
);
const hSizingCompanion = layoutCompanion('hSizing', (l) =>
  l.sizing.vertical === DEFAULT_FLEX_LAYOUT.sizing.vertical
    ? undefined
    : l.sizing.vertical,
);
const reverseZCompanion = layoutCompanion('reverseZ', (l) =>
  l.stacking === 'first-on-top' ? true : undefined,
);
const wrapCompanion = layoutCompanion('wrap', (l) =>
  l.wrap ? true : undefined,
);
const wrapAlignCompanion = layoutCompanion('wrapAlign', (l) =>
  l.counterAxis.mode === DEFAULT_FLEX_LAYOUT.counterAxis.mode
    ? undefined
    : l.counterAxis.mode,
);
const wrapGapCompanion = layoutCompanion('wrapGap', (l) => l.counterAxis.gap);
/** Equal outer-width tracks across wrapped rows; meaningless without `wrap`. */
const wrapTracksCompanion: AttrSpec<'children'> = {
  ...layoutCompanion('wrapTracks', (l) => l.wrapTrackSizing),
  write(value, _draft, attrs) {
    if (attrs.layout === undefined)
      return 'wrapTracks: requires layout="row" or "column"';
    if (!LAYOUT_COMPANION_GUARDS.wrapTracks!(value))
      return `wrapTracks: unexpected value ${JSON.stringify(value)}`;
    return attrs.wrap === true ? undefined : 'wrapTracks: requires wrap={true}';
  },
};
const strokeInLayoutCompanion = layoutCompanion('strokeInLayout', (l) =>
  l.strokesIncludedInLayout === DEFAULT_FLEX_LAYOUT.strokesIncludedInLayout
    ? undefined
    : l.strokesIncludedInLayout,
);

// ── auto-layout item placement (`layoutChild`) ──────────────────

const absoluteSpec = nestedField<'layoutChild'>(
  'absolute',
  'layoutChild',
  (c) => (c.participation === 'absolute' ? true : undefined),
  (c, v) => {
    c.participation = v ? 'absolute' : 'flow';
  },
  isBool,
  seeds.layoutChild,
);

const sizeWSpec = nestedField<'layoutChild'>(
  'sizeW',
  'layoutChild',
  (c) =>
    c.sizing.horizontal === DEFAULT_FLEX_ITEM_LAYOUT.sizing.horizontal
      ? undefined
      : c.sizing.horizontal,
  (c, v) => {
    c.sizing.horizontal = v as FlexItemLayout['sizing']['horizontal'];
  },
  oneOf(ITEM_SIZINGS),
  seeds.layoutChild,
);

const sizeHSpec = nestedField<'layoutChild'>(
  'sizeH',
  'layoutChild',
  (c) =>
    c.sizing.vertical === DEFAULT_FLEX_ITEM_LAYOUT.sizing.vertical
      ? undefined
      : c.sizing.vertical,
  (c, v) => {
    c.sizing.vertical = v as FlexItemLayout['sizing']['vertical'];
  },
  oneOf(ITEM_SIZINGS),
  seeds.layoutChild,
);

const minWSpec = nestedField<'layoutChild'>(
  'minW',
  'layoutChild',
  (c) => c.bounds.horizontal.min,
  (c, v) => {
    c.bounds.horizontal.min = v as number;
  },
  isNum,
  seeds.layoutChild,
);

const maxWSpec = nestedField<'layoutChild'>(
  'maxW',
  'layoutChild',
  (c) => c.bounds.horizontal.max,
  (c, v) => {
    c.bounds.horizontal.max = v as number;
  },
  isNum,
  seeds.layoutChild,
);

const minHSpec = nestedField<'layoutChild'>(
  'minH',
  'layoutChild',
  (c) => c.bounds.vertical.min,
  (c, v) => {
    c.bounds.vertical.min = v as number;
  },
  isNum,
  seeds.layoutChild,
);

/** The Fill item's untransformed width for wrapped line membership: kept
 * apart from the width the last solve allocated, so line breaks do not depend
 * on the previous layout. */
const wrapBasisSpec = nestedField<'layoutChild'>(
  'wrapBasis',
  'layoutChild',
  (c) => c.wrapBasis,
  (c, v) => {
    c.wrapBasis = v as number;
  },
  (v) => isNum(v) && v >= 0,
  seeds.layoutChild,
);

const maxHSpec = nestedField<'layoutChild'>(
  'maxH',
  'layoutChild',
  (c) => c.bounds.vertical.max,
  (c, v) => {
    c.bounds.vertical.max = v as number;
  },
  isNum,
  seeds.layoutChild,
);

// ── the table ───────────────────────────────────────────────────

const tf = (
  attr: string,
  fieldName: keyof TransformComponent,
  guard: (v: CrystalAttrValue) => boolean,
  options?: { alwaysPrint?: boolean; omitWhen?: (v: unknown) => boolean },
) => field(attr, 'transform', fieldName, guard, seeds.transform, options);

export const ATTR_SPECS = [
  // identity is handled by the caller; `name` is the first attribute
  tf('x', 'x', isNum, { alwaysPrint: true }),
  tf('y', 'y', isNum, { alwaysPrint: true }),
  tf('w', 'width', (v) => isNum(v) && v >= 0, { alwaysPrint: true }),
  tf('h', 'height', (v) => isNum(v) && v >= 0, { alwaysPrint: true }),
  tf('rotation', 'rotation', isNum),
  tf('skew', 'skew', isNum, { omitWhen: (v) => v === 0 }),
  tf('flipH', 'flipHorizontal', isBool, { omitWhen: (v) => v === false }),
  field(
    'opacity',
    'appearance',
    'opacity',
    (v) => isNum(v) && v >= 0 && v <= 1,
    seeds.appearance,
    { geometryNeutral: true },
  ),
  field('visible', 'appearance', 'visible', isBool, seeds.appearance),
  field('locked', 'appearance', 'locked', isBool, seeds.appearance),
  field(
    'blend',
    'appearance',
    'blendMode',
    oneOf(BLEND_MODE_NAMES),
    seeds.appearance,
  ),
  fillSpec,
  strokeSpec,
  strokeCompanion(
    'strokeWidth',
    (s) => (s.weight.kind === 'uniform' ? s.weight.value : 1),
    1,
    isStrokeWidth,
    'a non-negative number',
  ),
  strokeCompanion(
    'strokeAlign',
    (s) => s.position,
    'center',
    isStrokeAlign,
    'inside | outside | center',
  ),
  {
    attr: 'effects',
    component: 'effects',
    geometryNeutral: true,
    read: (components) => {
      const stored = components.effects?.effects;
      return (
        stored &&
        (printedItems(
          components,
          'effect',
          stored,
        ) as unknown as CrystalAttrValue)
      );
    },
    write(value, draft) {
      if (!isArr(value)) return 'effects: expected an array of effects';
      const error = listError(value, 'effects', effectError);
      if (error) return error;
      draft.effects = {
        effects: value as unknown as NonNullable<
          NodeComponents['effects']
        >['effects'],
      };
      return undefined;
    },
  } satisfies AttrSpec<'effects'>,
  radiusSpec,
  field(
    'smoothing',
    'cornerSmoothing',
    'cornerSmoothing',
    (v) => isNum(v) && v >= 0 && v <= 1,
    seeds.cornerSmoothing,
    { geometryNeutral: true },
  ),
  field('clip', 'children', 'clipContent', isBool, seeds.children),
  layoutSpec,
  justifyCompanion,
  alignCompanion,
  distributeCompanion,
  paddingCompanion,
  gapCompanion,
  reverseZCompanion,
  wrapCompanion,
  wrapAlignCompanion,
  wrapGapCompanion,
  wrapTracksCompanion,
  strokeInLayoutCompanion,
  wSizingCompanion,
  hSizingCompanion,
  sizeWSpec,
  sizeHSpec,
  absoluteSpec,
  minWSpec,
  maxWSpec,
  minHSpec,
  maxHSpec,
  wrapBasisSpec,
  field(
    'hConstraint',
    'constraints',
    'horizontal',
    oneOf(['min', 'max', 'center', 'stretch', 'scale'] as const),
    seeds.constraints,
  ),
  field(
    'vConstraint',
    'constraints',
    'vertical',
    oneOf(['min', 'max', 'center', 'stretch', 'scale'] as const),
    seeds.constraints,
  ),
  field(
    'grids',
    'layoutGrids',
    'grids',
    (v) => isArr(v) && v.every(isObj),
    seeds.layoutGrids,
  ),
  field(
    'autoResize',
    'text',
    'autoResize',
    oneOf(['fixed', 'auto-height', 'auto-width', 'auto-both'] as const),
    textSeed,
  ),
  field(
    'vAlign',
    'text',
    'verticalAlign',
    oneOf(['top', 'middle', 'bottom'] as const),
    textSeed,
  ),
  field(
    'truncate',
    'text',
    'textTruncation',
    oneOf(['none', 'ending'] as const),
    textSeed,
  ),
  field(
    'maxLines',
    'text',
    'maxLines',
    (v) => v === null || (isNum(v) && v >= 1),
    textSeed,
  ),
  field(
    'leadingTrim',
    'text',
    'leadingTrim',
    oneOf(['none', 'cap-height'] as const),
    textSeed,
  ),
  field('hangingPunct', 'text', 'hangingPunctuation', isBool, textSeed),
  field('hangingList', 'text', 'hangingList', isBool, textSeed),
  field(
    'points',
    'points',
    'points',
    (v) =>
      isArr(v) && v.every((p) => isArr(p) && p.length === 2 && p.every(isNum)),
    seeds.points,
  ),
  field(
    'startHead',
    'endpoints',
    'start',
    oneOf(ENDPOINT_STYLES),
    seeds.endpoints,
  ),
  field('endHead', 'endpoints', 'end', oneOf(ENDPOINT_STYLES), seeds.endpoints),
  field('src', 'image', 'src', isStr, seeds.image),
  field(
    'fit',
    'image',
    'fit',
    oneOf(['fill', 'contain', 'cover', 'crop', 'tile'] as const),
    seeds.image,
  ),
  field('adjustments', 'image', 'adjustments', isObj, seeds.image, {
    geometryNeutral: true,
  }),
  field(
    'crop',
    'image',
    'cropTransform',
    (v) => isArr(v) && v.length === 6 && v.every(isNum),
    seeds.image,
    { geometryNeutral: true },
  ),
  field(
    'tileScale',
    'image',
    'tileScale',
    (v) => isNum(v) && v > 0,
    seeds.image,
    { geometryNeutral: true },
  ),
  {
    attr: 'subPaths',
    component: 'path',
    read: (components) =>
      components.path?.subPaths as unknown as CrystalAttrValue | undefined,
    write(value, draft) {
      const subPaths = withPathSubPathDefaults(value);
      try {
        validatePathSubPaths(subPaths, 'subPaths');
      } catch (error) {
        if (error instanceof Error) return error.message;
        throw error;
      }
      ensure(draft, 'path', seeds.path).subPaths = subPaths;
      return undefined;
    },
  } satisfies AttrSpec<'path'>,
  field(
    'fillRule',
    'path',
    'fillRule',
    oneOf(['nonzero', 'evenodd'] as const),
    seeds.path,
  ),
  field(
    'sides',
    'radialShape',
    'pointCount',
    (v) => isNum(v) && Number.isInteger(v) && v >= 3 && v <= 60,
    seeds.radialShape,
  ),
  field(
    'innerRatio',
    'radialShape',
    'innerRatio',
    (v) => isNum(v) && v >= 0 && v <= 1,
    seeds.radialShape,
  ),
  field(
    'exports',
    'exportSettings',
    'settings',
    (v) => isArr(v) && v.every(isObj),
    seeds.exportSettings,
  ),
  field(
    'defaultVariant',
    'componentSet',
    'defaultVariantId',
    isStr,
    seeds.componentSet,
  ),
  field(
    'axes',
    'componentSet',
    'variantAxes',
    (v) => isArr(v) && v.every(isObj),
    seeds.componentSet,
  ),
  field(
    'variant',
    'componentVariant',
    'coordinates',
    isObj,
    seeds.componentVariant,
  ),
  {
    attr: 'layer',
    component: 'componentLayer',
    read: (components) => components.componentLayer?.id,
    write(value, draft) {
      if (!isStr(value) || value === '')
        return 'layer: expected a non-empty string';
      draft.componentLayer = { id: componentLayerId(value) };
      return undefined;
    },
  } satisfies AttrSpec<'componentLayer'>,
  field('of', 'instance', 'variantId', isStr, seeds.instance),
  field('ofSet', 'instance', 'componentSetId', isStr, seeds.instance),
  field(
    'interactiveVariants',
    'instance',
    'interactiveVariants',
    isBool,
    seeds.instance,
  ),
  instanceOverridesSpec,
  field(
    'propDefs',
    'componentPropertyDefs',
    'definitions',
    (v) => isArr(v) && v.every(isObj),
    seeds.componentPropertyDefs,
  ),
  {
    attr: 'propRefs',
    component: 'componentPropertyRefs',
    read: (components) =>
      components.componentPropertyRefs as CrystalAttrValue | undefined,
    write(value, draft) {
      if (!isObj(value)) return 'propRefs: expected an object';
      draft.componentPropertyRefs =
        value as NodeComponents['componentPropertyRefs'];
      return undefined;
    },
  } satisfies AttrSpec<'componentPropertyRefs'>,
  field(
    'props',
    'componentProperties',
    'values',
    isObj,
    seeds.componentProperties,
  ),
  field('bind', 'valueSources', 'sources', isObj, seeds.valueSources),
  behaviorSpec,
  prototypeSpec,
  field('themes', 'themeOverrides', 'overrides', isObj, seeds.themeOverrides),
] as const satisfies readonly AttrSpec[];

/** Text nodes always carry a text component from `createNode`; other types must not receive text attributes. */
function textSeed(): never {
  throw new Error('text attributes are only valid on Text nodes');
}

export const ATTR_BY_NAME: ReadonlyMap<string, AttrSpec> = new Map(
  ATTR_SPECS.map((spec) => [spec.attr, spec as AttrSpec]),
);

/**
 * Summary attribute names printed on collapsed lines; parsing accepts and ignores them.
 * A summary name must never shadow a real attribute, or parsing would discard that attribute.
 */
export const SUMMARY_ATTRS: ReadonlySet<string> = summaryAttrs(
  ATTR_SPECS as readonly AttrSpec[],
  ATTR_BY_NAME,
);

/** The `collapsedSummary` names of `specs`; throws when one collides with a key of `attrByName`. */
export function summaryAttrs(
  specs: readonly AttrSpec[],
  attrByName: ReadonlyMap<string, AttrSpec>,
): ReadonlySet<string> {
  const names = specs.flatMap((spec) =>
    spec.collapsedSummary ? [spec.collapsedSummary.attr] : [],
  );
  for (const name of names)
    if (attrByName.has(name))
      throw new Error(
        `collapsed summary "${name}" collides with an attribute name`,
      );
  return new Set(names);
}

/** Specs with an `absentWhen` normalization. */
export const ABSENT_WHEN_SPECS: readonly AttrSpec[] = ATTR_SPECS.filter(
  (spec) => (spec as AttrSpec).absentWhen !== undefined,
) as readonly AttrSpec[];

/** Specs a parsed node carries at their implied value when its text leaves them out. */
export const IMPLIED_SPECS: readonly AttrSpec[] = ATTR_SPECS.filter(
  (spec) => (spec as AttrSpec).impliedBy !== undefined,
) as readonly AttrSpec[];

/** Specs whose values lenient parsing repairs part by part instead of dropping whole. */
export const REPAIRABLE_SPECS: readonly AttrSpec[] = ATTR_SPECS.filter(
  (spec) => (spec as AttrSpec).repair !== undefined,
) as readonly AttrSpec[];

// ── defaults ────────────────────────────────────────────────────

/** Finite node/instance default catalogue, valid for the process lifetime. */
const defaultsByType = new Map<
  NodeType | 'instance',
  ReadonlyMap<string, CrystalAttrValue>
>();

function createAttrNode(type: NodeType, instance: boolean) {
  const base = createNode(type);
  return type === 'frame' && instance
    ? createInstanceNode({
        transform: base.components.transform,
        componentSetId: '',
        variantId: '',
      })
    : base;
}

/** Finite node/instance default-name catalogue, valid for the process lifetime. */
const defaultNamesByType = new Map<NodeType | 'instance', string>();

/**
 * The name a node of `type` gets when its text leaves `name` out: the creation default
 * `validateNodeAttrs` falls back to (an instance's when `attrs` carries `of` / `ofSet`).
 */
export function defaultNodeName(type: NodeType, attrs: CrystalAttrs): string {
  const instance =
    type === 'frame' && (attrs.of !== undefined || attrs.ofSet !== undefined);
  const key = instance ? 'instance' : type;
  let name = defaultNamesByType.get(key);
  if (name === undefined) {
    name = createAttrNode(type, instance).name;
    defaultNamesByType.set(key, name);
  }
  return name;
}

/** Canonical creation defaults keyed by attribute name. */
function typeDefaults(
  type: NodeType,
  instance: boolean,
): ReadonlyMap<string, CrystalAttrValue> {
  const key = type === 'frame' && instance ? 'instance' : type;
  let cached = defaultsByType.get(key);
  if (cached) return cached;
  const fresh = createAttrNode(type, instance).components;
  cached = new Map(
    ATTR_SPECS.flatMap((spec) => {
      const value = (spec as AttrSpec).read(fresh);
      return value === undefined
        ? []
        : [[spec.attr, canonicalizeValue(value)] as const];
    }),
  );
  defaultsByType.set(key, cached);
  return cached;
}

/**
 * `attr`'s print group (`stroke` with `strokeWidth` / `strokeAlign`) on a `type` node: its
 * members, and what the text means by leaving the whole group out, the creation default of
 * each member that reads one.
 */
export function attrGroupDefaults(
  type: NodeType,
  attr: string,
): { readonly members: readonly string[]; readonly defaults: CrystalAttrs } {
  const spec = ATTR_BY_NAME.get(attr);
  if (!spec) return { members: [], defaults: {} };
  const group = spec.group ?? spec.attr;
  const typeDefault = typeDefaults(type, false);
  const members: string[] = [];
  const defaults: Record<string, CrystalAttrValue> = {};
  for (const member of ATTR_SPECS as readonly AttrSpec[]) {
    if ((member.group ?? member.attr) !== group) continue;
    members.push(member.attr);
    const value = typeDefault.get(member.attr);
    if (value !== undefined) defaults[member.attr] = value;
  }
  return { members, defaults };
}

/** One attribute's canonical value. For geometry a paint's colour counts only through its visibility. */
function projectAttributeValue(
  spec: AttrSpec,
  raw: CrystalAttrValue,
  components: NodeComponents,
  policy: PrecisionPolicy,
): CrystalAttrValue {
  const geometry = policy.precision === 'geometry';
  const loss = policy.forAttr(spec.geometryNeutral);
  const items = loss && spec.paints?.(components);
  if (!items) return canonicalizeAttributeValue(raw, loss);
  if (typeof raw === 'string') {
    // Hex shorthand has already quantized the color before numeric projection.
    const paint = items[0]?.paint;
    if (paint?.type === 'solid') {
      const source = paint.color;
      const imported = hexToRgba(raw);
      const changed = geometry
        ? source.a > 0 !== imported.a > 0
        : source.r !== imported.r ||
          source.g !== imported.g ||
          source.b !== imported.b ||
          source.a !== imported.a;
      if (changed) loss();
    }
    return raw;
  }
  if (!geometry) return canonicalizeAttributeValue(raw, loss);
  const geometryNeutralColors = new Set<object>();
  for (const { paint } of items) {
    if (
      paint.type === 'solid' &&
      paint.color.a > 0 === canonicalNumber(paint.color.a) > 0
    ) {
      geometryNeutralColors.add(paint.color);
    }
  }
  return canonicalizeAttributeValue(raw, loss, geometryNeutralColors);
}

/**
 * `components` as attributes, leaving out each value equal to its creation default. The
 * defaults are an instance's when `components` is one; pass `asInstance` to print against
 * the other kind's defaults, so a node and its retyped draft compare on one baseline.
 */
export function attrsFromComponents(
  type: NodeType,
  name: string,
  components: NodeComponents,
  policy: PrecisionPolicy = SILENT_PRECISION,
  asInstance: boolean = components.instance !== undefined,
): CrystalAttrs {
  const defaults = typeDefaults(type, asInstance);
  const out: Record<string, CrystalAttrValue> = { name };

  // Pass 1: read every spec once (in table order) and note whether each one's
  // value equals the type default on its own.
  const entries: {
    spec: AttrSpec;
    value: CrystalAttrValue;
    nonDefault: boolean;
  }[] = [];
  for (const spec of ATTR_SPECS as readonly AttrSpec[]) {
    const raw = spec.read(components);
    if (raw === undefined) continue;
    const value = projectAttributeValue(spec, raw, components, policy);
    const nonDefault =
      !!spec.alwaysPrint || !sameDocumentJson(defaults.get(spec.attr), value);
    entries.push({ spec, value, nonDefault });
  }

  // Pass 2: a spec's own group (attrs sharing `group`, defaulting to its own
  // `attr` name) prints as a unit. If ANY member is non-default, every
  // present member of that group prints, even one that individually equals
  // its default. A companion (e.g. `strokeWidth`) is meaningless, and fails
  // to parse, without its primary (`stroke`) alongside it.
  const groupPrints = new Map<string, boolean>();
  for (const { spec, nonDefault } of entries) {
    const key = spec.group ?? spec.attr;
    if (nonDefault) groupPrints.set(key, true);
  }
  for (const { spec, value } of entries) {
    const key = spec.group ?? spec.attr;
    if (groupPrints.get(key)) out[spec.attr] = value;
  }

  return out;
}

/** Components whose attributes are refused up front on a node type that cannot carry them. */
const SUPPORT_CHECKED = new Set<keyof NodeComponents>([
  'text',
  'behavior',
  'prototype',
]);

// Attribute writers edit container fields and never read or write the rich-text body.
// Keep one private Text default for the finite node catalogue. Each draft owns all
// mutable attributes, and a materialized Text always receives its own editable body.
const textAttrDefaults = createCacheScope().slot<
  ReturnType<typeof createAttrNode> | undefined
>(undefined);
function createTextAttrDraft() {
  const defaults = (textAttrDefaults.current ??= createAttrNode('text', false));
  const { text, ...plain } = defaults.components;
  return {
    name: defaults.name,
    components: { ...structuredClone(plain), text: { ...text! } },
  };
}

export function validateNodeAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
): { name: string; diagnostics: AttrDiagnostic[] } {
  const base =
    type === 'text'
      ? createTextAttrDraft()
      : createAttrNode(
          type,
          attrs.of !== undefined || attrs.ofSet !== undefined,
        );
  const { name, diagnostics } = applyNodeAttrs(type, attrs, base);
  return { name, diagnostics };
}

export function componentsFromAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
  text: CrystalTextDoc | null,
): { components: NodeComponents; name: string; diagnostics: AttrDiagnostic[] } {
  if (type === 'text' && text !== null) {
    const base = createTextAttrDraft();
    base.components.text.doc = createStandaloneTextFragment(text);
    return applyNodeAttrs(type, attrs, base);
  }
  const base = createAttrNode(
    type,
    attrs.of !== undefined || attrs.ofSet !== undefined,
  );
  return applyNodeAttrs(type, attrs, base);
}

function applyNodeAttrs(
  type: NodeType,
  attrs: CrystalAttrs,
  base: { name: string; components: NodeComponents },
): { components: NodeComponents; name: string; diagnostics: AttrDiagnostic[] } {
  const diagnostics: AttrDiagnostic[] = [];
  const draft = base.components as Draft;
  for (const spec of ATTR_SPECS as readonly AttrSpec[]) {
    const value = attrs[spec.attr];
    if (value === undefined) continue;
    if (
      SUPPORT_CHECKED.has(spec.component) &&
      !canNodeTypeCarryComponent(type, spec.component)
    ) {
      const message =
        spec.component === 'text'
          ? `${spec.attr}: only valid on Text nodes`
          : `${spec.attr}: not supported on ${NODE_TAGS[type]} nodes`;
      diagnostics.push({ code: 'invalid-attr', attr: spec.attr, message });
      continue;
    }
    const error = spec.write(value, draft, attrs);
    if (typeof error === 'string')
      diagnostics.push({
        code: 'invalid-attr',
        attr: spec.attr,
        message: error,
      });
    else if (error)
      diagnostics.push({
        code: 'invalid-attr',
        attr: spec.attr,
        message: error.message,
        expected: error.expected,
        got: error.got,
      });
  }
  for (const key of Object.keys(attrs)) {
    if (key !== 'name' && !ATTR_BY_NAME.has(key) && !SUMMARY_ATTRS.has(key)) {
      diagnostics.push({
        code: 'unknown-attr',
        attr: key,
        message: `unknown attribute "${key}"`,
      });
    }
  }
  const name = typeof attrs.name === 'string' ? attrs.name : base.name;
  return { components: draft, name, diagnostics };
}
