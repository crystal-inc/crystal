/**
 * Pure Y.Map → BaseNode POJO rebuild with structural sharing.
 *
 * §4.3.1 contract: `rebuildShadow(yNode, prev?, touched?)` returns a fresh
 * top-level `BaseNode` object when anything changed, reusing the `prev`
 * node's component slots for components not in `touched`. Consumers do
 * `Object.is(node.components.fills, prev.components.fills)` to skip
 * unrelated re-renders.
 */

import * as Y from 'yjs';
import type { NodePlacement } from './nodePlacement';
import type {
  AppearanceComponent,
  EndpointComponent,
  BaseNode,
  ComponentPropertyDef,
  ComponentPropertyDefsComponent,
  ComponentPropertiesComponent,
  ComponentPropertyRefsComponent,
  EffectsComponent,
  ExportSettingsComponent,
  FillComponent,
  ImageComponent,
  LayoutGridComponent,
  NodeComponents,
  NodeType,
  PathComponent,
  StrokeComponent,
  TextComponent,
  ValueSource,
  ValueSourcesComponent,
  TokenThemeOverridesComponent,
  TransformComponent,
} from '../nodes/types';
import type { Fill, Stroke, Effect } from '@repo/paint';
import type { FlexItemLayout, FlexLayout } from '../layout/types';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  ENDPOINTS_END,
  ENDPOINTS_START,
  VALUE_SOURCES,
  CHILDREN_CLIP,
  CHILDREN_FLEX_LAYOUT,
  CONSTRAINTS_PRESENT,
  CONSTRAINTS_HORIZONTAL,
  CONSTRAINTS_VERTICAL,
  LAYOUT_CHILD,
  COMPONENT_LAYER_ID,
  COMPONENT_PREFIXES,
  COMPONENT_PROPERTIES,
  COMPONENT_PROPERTY_DEFS_PRESENT,
  COMPONENT_PROPERTY_DEF_PREFIX,
  COMPONENT_PROPERTY_DEF_ORDER_PREFIX,
  COMPONENT_PROPERTY_REF_CHARACTERS,
  COMPONENT_PROPERTY_REF_MAIN_COMPONENT,
  COMPONENT_PROPERTY_REF_VISIBLE,
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  COMPONENT_SET_VARIANT_AXES,
  COMPONENT_VARIANT_COORDINATES,
  CORNER_RADIUS,
  CORNER_SMOOTHING,
  EFFECTS,
  EXPORT_SETTINGS_PRESENT,
  BEHAVIOR_PRESENT,
  EXPORT_SETTING_ROW_PREFIX,
  EXPORT_SETTING_ORDER_PREFIX,
  FILLS,
  IMAGE_ADJUSTMENTS,
  IMAGE_CROP,
  IMAGE_FIT,
  IMAGE_SRC,
  IMAGE_TILE_SCALE,
  LAYOUT_GRIDS_PRESENT,
  LAYOUT_GRID_ROW_PREFIX,
  LAYOUT_GRID_ORDER_PREFIX,
  INSTANCE_VARIANT_ID,
  INSTANCE_INTERACTIVE_VARIANTS,
  INSTANCE_COMPONENT_SET_ID,
  TOKEN_THEME_OVERRIDES,
  PATH,
  POINTS,
  RADIAL_SHAPE_INNER_RATIO,
  RADIAL_SHAPE_POINT_COUNT,
  STROKES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_TYPE,
  TRANSFORM_BASIS,
  TRANSFORM_FLIP_HORIZONTAL,
  TRANSFORM_HEIGHT,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
  TEXT_AUTO_RESIZE,
  TEXT_BODY,
  TEXT_DOC,
  TEXT_HANGING_LIST,
  TEXT_HANGING_PUNCTUATION,
  TEXT_LEADING_TRIM,
  TEXT_MAX_LINES,
  TEXT_TRUNCATION,
  TEXT_VERTICAL_ALIGN,
} from './keys';
import { readHierarchyParent } from './hierarchyPlacement';
import {
  isExternalTextBody,
  isTextBodyCarrier,
  textBodyStoreFor,
} from './textBodyStore';
import { readInstanceOverrideProperties } from './instanceOverrideRecords';
import { hydratedValueSourceKey } from './valueSourceRangeKeys';
import { IS_DEV } from '../utils/env';
import { readBehaviorRows } from './behaviorRows';
import { decodeCanonicalConstraints } from './constraintsSchema';
import { decodeCanonicalRadialShape } from './radialShapeSchema';
import { decodeCanonicalTransformBasis } from './transformBasisSchema';
import { decodeStrokeWeight } from './strokeWeightSchema';
import { SceneSchemaError } from './errors';
import { decodeCornerRadius } from './cornerRadiusSchema';

/**
 * Build a fresh `BaseNode` POJO from a Y.Map, reusing unchanged component
 * slots from `prev` when `touched` is provided.
 *
 * If `touched` is omitted, rebuild every component from scratch (used for
 * new-node insert or cold shadow initialization).
 */
export function rebuildShadow(
  yNode: Y.Map<unknown>,
  prev?: BaseNode,
  touched?: ReadonlySet<keyof NodeComponents>,
): BaseNode | null {
  const id = yNode.get(SYS_ID);
  const type = yNode.get(SYS_TYPE);
  if (typeof id !== 'string' || typeof type !== 'string') {
    if (IS_DEV) {
      console.error(
        '[sceneShadow] Skipping malformed node (missing sys:id or sys:type)',
        { id, type },
      );
    }
    return null;
  }

  // Mutable dictionary form; narrowed back to NodeComponents at return.
  const components: { [K in keyof NodeComponents]?: NodeComponents[K] } =
    prev && touched ? { ...prev.components } : {};

  // A cold build walks the constant prefix list directly; no per-node Set.
  const prefixes: Iterable<keyof NodeComponents> =
    touched ?? COMPONENT_PREFIXES;
  for (const prefix of prefixes) {
    assignComponent(components, yNode, prefix);
  }

  // Required components must always be present on a final POJO even if we
  // skipped them in the touched pass.
  if (!components.transform) assignComponent(components, yNode, 'transform');
  if (!components.appearance) assignComponent(components, yNode, 'appearance');

  const node: BaseNode = {
    id,
    type: type as NodeType,
    name: (yNode.get(SYS_NAME) as string | undefined) ?? '',
    parentId: (readHierarchyParent(yNode) as string | null | undefined) ?? null,
    components: components as NodeComponents,
  };

  return node;
}

/** Rebuild a shadow whose exact canonical changes are only transform:x/y.
 * The scene observer must exclude full/structural changes and retain the same
 * node identity before using this path. Unchanged fields have already been
 * decoded and validated by this owner; no derived cache or approximation is
 * introduced. Every component except transform retains its previous identity.
 */
export function rebuildPositionShadow(
  yNode: Y.Map<unknown>,
  previous: BaseNode,
): BaseNode {
  return {
    ...previous,
    components: {
      ...previous.components,
      transform: {
        ...previous.components.transform,
        x: yNode.get(TRANSFORM_X) as number,
        y: yNode.get(TRANSFORM_Y) as number,
      },
    },
  };
}

/** Decode the same canonical geometry for full nodes and placement reads. */
function readTransformComponent(yNode: Y.Map<unknown>): TransformComponent {
  const flipH = !!(yNode.get(TRANSFORM_FLIP_HORIZONTAL) as boolean | undefined);
  // Like `flipHorizontal`, the default is omitted from the POJO so an
  // unsheared node reads back exactly as it was authored. Decoded rather
  // than cast: this is where bytes written by a REMOTE peer or by an
  // earlier session first become a TransformComponent the geometry layer
  // will trust, and the local write guard cannot speak for those.
  const basis = decodeCanonicalTransformBasis(yNode.get(TRANSFORM_BASIS));
  // Optional fields are appended in the same order the object literal used
  // to spread them, without allocating a temporary object per field.
  const transform: TransformComponent = {
    x: yNode.get(TRANSFORM_X) as number,
    y: yNode.get(TRANSFORM_Y) as number,
    width: yNode.get(TRANSFORM_WIDTH) as number,
    height: yNode.get(TRANSFORM_HEIGHT) as number,
    rotation: basis.rotation,
  };
  if (basis.skew !== 0) transform.skew = basis.skew;
  if (flipH) transform.flipHorizontal = true;
  return transform;
}

/** Authoritative transaction placement; intentionally does not inspect paint
 * collections or text documents which cannot influence this projection. */
export function rebuildNodePlacement(
  yNode: Y.Map<unknown>,
): NodePlacement | undefined {
  if (
    typeof yNode.get(SYS_ID) !== 'string' ||
    typeof yNode.get(SYS_TYPE) !== 'string'
  )
    return undefined;
  return {
    parentId: (readHierarchyParent(yNode) as string | null | undefined) ?? null,
    transform: readTransformComponent(yNode),
  };
}

/** A reader's answer for a component the node does not carry. Distinct from
 *  `undefined`, which a present key may legitimately hold (`layoutChild`,
 *  `path`) and which the slot then keeps, exactly as stored. */
const ABSENT = Symbol('absent-component');

type ComponentReaders = {
  readonly [K in keyof NodeComponents]-?: (
    yNode: Y.Map<unknown>,
  ) => NodeComponents[K] | typeof ABSENT;
};

/** One decoder per component: its POJO, or `ABSENT` when the node does not
 * carry it. Keyed by component so a cold build dispatches by property lookup
 * instead of walking a string switch once per component per node, and
 * exhaustive by type, so a new component cannot be added without a reader. */
const COMPONENT_READERS: ComponentReaders = {
  transform: readTransformComponent,
  appearance: (yNode) => ({
    opacity: yNode.get(APPEARANCE_OPACITY) as number,
    visible: yNode.get(APPEARANCE_VISIBLE) as boolean,
    locked: yNode.get(APPEARANCE_LOCKED) as boolean,
    blendMode: yNode.get(
      APPEARANCE_BLEND_MODE,
    ) as AppearanceComponent['blendMode'],
  }),
  cornerRadius: (yNode) =>
    yNode.has(CORNER_RADIUS)
      ? { cornerRadius: decodeCornerRadius(yNode.get(CORNER_RADIUS)) }
      : ABSENT,
  cornerSmoothing: (yNode) =>
    yNode.has(CORNER_SMOOTHING)
      ? { cornerSmoothing: yNode.get(CORNER_SMOOTHING) as number }
      : ABSENT,
  children: (yNode) => {
    if (!yNode.has(CHILDREN_CLIP)) return ABSENT;
    const clipContent = yNode.get(CHILDREN_CLIP) as boolean;
    const flexLayout = yNode.get(CHILDREN_FLEX_LAYOUT) as
      | FlexLayout
      | undefined;
    return flexLayout === undefined
      ? { clipContent }
      : { clipContent, flexLayout };
  },
  layoutChild: (yNode) =>
    yNode.has(LAYOUT_CHILD)
      ? (yNode.get(LAYOUT_CHILD) as FlexItemLayout)
      : ABSENT,
  constraints: (yNode) => {
    if (yNode.get(CONSTRAINTS_PRESENT) === true) {
      return decodeCanonicalConstraints(
        yNode.get(CONSTRAINTS_HORIZONTAL),
        yNode.get(CONSTRAINTS_VERTICAL),
      );
    }
    if (yNode.has(CONSTRAINTS_PRESENT)) {
      throw new SceneSchemaError({
        kind: 'InvalidPresenceMarker',
        component: 'constraints',
        value: yNode.get(CONSTRAINTS_PRESENT),
      });
    }
    return ABSENT;
  },
  layoutGrids: (yNode) =>
    yNode.has(LAYOUT_GRIDS_PRESENT)
      ? {
          grids: readKeyedRows(
            yNode,
            LAYOUT_GRID_ROW_PREFIX,
            LAYOUT_GRID_ORDER_PREFIX,
          ) as LayoutGridComponent['grids'],
        }
      : ABSENT,
  fills: (yNode) => readFills(yNode) ?? ABSENT,
  strokes: (yNode) => readStrokes(yNode) ?? ABSENT,
  effects: (yNode) => readEffects(yNode) ?? ABSENT,
  text: (yNode) =>
    yNode.has(TEXT_BODY) || yNode.has(TEXT_DOC) ? readText(yNode) : ABSENT,
  points: (yNode) =>
    yNode.has(POINTS)
      ? { points: yNode.get(POINTS) as [number, number][] }
      : ABSENT,
  endpoints: (yNode) =>
    yNode.has(ENDPOINTS_START) || yNode.has(ENDPOINTS_END)
      ? {
          start:
            (yNode.get(ENDPOINTS_START) as EndpointComponent['start']) ??
            'none',
          end: (yNode.get(ENDPOINTS_END) as EndpointComponent['end']) ?? 'none',
        }
      : ABSENT,
  image: (yNode) => {
    if (!yNode.has(IMAGE_SRC)) return ABSENT;
    const image: ImageComponent = {
      src: yNode.get(IMAGE_SRC) as string,
      fit: yNode.get(IMAGE_FIT) as ImageComponent['fit'],
    };
    if (yNode.has(IMAGE_ADJUSTMENTS)) {
      image.adjustments = yNode.get(
        IMAGE_ADJUSTMENTS,
      ) as ImageComponent['adjustments'];
    }
    if (yNode.has(IMAGE_CROP)) {
      image.cropTransform = yNode.get(
        IMAGE_CROP,
      ) as ImageComponent['cropTransform'];
    }
    if (yNode.has(IMAGE_TILE_SCALE)) {
      image.tileScale = yNode.get(IMAGE_TILE_SCALE) as number;
    }
    return image;
  },
  path: (yNode) =>
    yNode.has(PATH) ? (yNode.get(PATH) as PathComponent) : ABSENT,
  // Fail-closed decode: an out-of-range persisted count / ratio throws a
  // typed SceneSchemaError rather than being silently clamped.
  radialShape: (yNode) =>
    yNode.has(RADIAL_SHAPE_POINT_COUNT)
      ? decodeCanonicalRadialShape(
          yNode.get(RADIAL_SHAPE_POINT_COUNT),
          yNode.has(RADIAL_SHAPE_INNER_RATIO)
            ? yNode.get(RADIAL_SHAPE_INNER_RATIO)
            : undefined,
        )
      : ABSENT,
  exportSettings: (yNode) =>
    yNode.has(EXPORT_SETTINGS_PRESENT)
      ? {
          settings: readKeyedRows(
            yNode,
            EXPORT_SETTING_ROW_PREFIX,
            EXPORT_SETTING_ORDER_PREFIX,
          ) as ExportSettingsComponent['settings'],
        }
      : ABSENT,
  // Rows are untrusted: every malformed one is dropped by the reader, and a
  // marker with no surviving row is no component at all (an empty list is
  // never a present component).
  behavior: (yNode) => {
    const entries = yNode.has(BEHAVIOR_PRESENT) ? readBehaviorRows(yNode) : [];
    return entries.length > 0 ? { entries } : ABSENT;
  },
  componentSet: (yNode) =>
    yNode.has(COMPONENT_SET_DEFAULT_VARIANT_ID)
      ? {
          defaultVariantId: yNode.get(
            COMPONENT_SET_DEFAULT_VARIANT_ID,
          ) as string,
          variantAxes: yNode.get(COMPONENT_SET_VARIANT_AXES) as NonNullable<
            NodeComponents['componentSet']
          >['variantAxes'],
        }
      : ABSENT,
  componentVariant: (yNode) =>
    yNode.has(COMPONENT_VARIANT_COORDINATES)
      ? {
          coordinates: yNode.get(COMPONENT_VARIANT_COORDINATES) as NonNullable<
            NodeComponents['componentVariant']
          >['coordinates'],
        }
      : ABSENT,
  componentLayer: (yNode) =>
    yNode.has(COMPONENT_LAYER_ID)
      ? {
          id: yNode.get(COMPONENT_LAYER_ID) as NonNullable<
            NodeComponents['componentLayer']
          >['id'],
        }
      : ABSENT,
  instance: (yNode) =>
    yNode.has(INSTANCE_COMPONENT_SET_ID)
      ? {
          componentSetId: yNode.get(INSTANCE_COMPONENT_SET_ID) as string,
          variantId: yNode.get(INSTANCE_VARIANT_ID) as string,
          ...(yNode.has(INSTANCE_INTERACTIVE_VARIANTS)
            ? {
                interactiveVariants: yNode.get(
                  INSTANCE_INTERACTIVE_VARIANTS,
                ) as boolean,
              }
            : {}),
        }
      : ABSENT,
  instanceOverrides: (yNode) => {
    const properties = readInstanceOverrideProperties(yNode);
    return properties === undefined ? ABSENT : { properties };
  },
  componentPropertyDefs: (yNode) =>
    hasComponentPropertyDefs(yNode) ? readComponentPropertyDefs(yNode) : ABSENT,
  componentPropertyRefs: (yNode) => readComponentPropertyRefs(yNode) ?? ABSENT,
  componentProperties: (yNode) => readComponentProperties(yNode) ?? ABSENT,
  valueSources: (yNode) => readValueSources(yNode) ?? ABSENT,
  themeOverrides: (yNode) => readModeOverrides(yNode) ?? ABSENT,
};

/** Read one component's POJO from its Y.Map keys into the passed slot. */
function assignComponent<K extends keyof NodeComponents>(
  components: { [P in keyof NodeComponents]?: NodeComponents[P] },
  yNode: Y.Map<unknown>,
  prefix: K,
): void {
  // Indexing the mapped record by a generic key widens to the union of all
  // readers; restate the correlation the mapped type already guarantees.
  const read = COMPONENT_READERS[prefix] as (
    yNode: Y.Map<unknown>,
  ) => NodeComponents[K] | typeof ABSENT;
  const value = read(yNode);
  // A cold build starts from `{}`, where most components are absent: test
  // before deleting, so a missing slot costs a lookup, not a delete.
  if (value === ABSENT) {
    if (prefix in components) delete components[prefix];
  } else components[prefix] = value;
}

function readKeyedRows(
  yNode: Y.Map<unknown>,
  prefix: string,
  orderPrefix: string,
): unknown[] {
  const byId = new Map<string, { item: unknown; order: number }>();
  for (const [field, value] of yNode) {
    if (!field.startsWith(prefix)) continue;
    const id = decodeURIComponent(field.slice(prefix.length));
    const rec = value as { item?: unknown; order?: number } | undefined;
    if (rec && 'item' in rec)
      byId.set(id, {
        item: rec.item,
        order: rec.order ?? Number.MAX_SAFE_INTEGER,
      });
  }
  for (const [field, value] of yNode) {
    if (!field.startsWith(orderPrefix) || typeof value !== 'number') continue;
    const id = decodeURIComponent(field.slice(orderPrefix.length));
    const entry = byId.get(id);
    if (entry) entry.order = value;
  }
  return [...byId.entries()]
    .sort(([aId, a], [bId, b]) => a.order - b.order || aId.localeCompare(bId))
    .map(([, entry]) => entry.item);
}

/** Read the keyed definition map. Concurrent order ties use the stable def id. */
function readComponentPropertyDefs(
  yNode: Y.Map<unknown>,
): ComponentPropertyDefsComponent {
  const byId = new Map<
    string,
    { definition: ComponentPropertyDef; order: number }
  >();
  for (const [field, value] of yNode) {
    if (!field.startsWith(COMPONENT_PROPERTY_DEF_PREFIX)) continue;
    const id = decodeURIComponent(
      field.slice(COMPONENT_PROPERTY_DEF_PREFIX.length),
    );
    const rec = value as
      | { definition?: ComponentPropertyDef; order?: number }
      | undefined;
    if (rec?.definition)
      byId.set(id, {
        definition: rec.definition,
        order: rec.order ?? Number.MAX_SAFE_INTEGER,
      });
  }
  for (const [field, value] of yNode) {
    if (
      !field.startsWith(COMPONENT_PROPERTY_DEF_ORDER_PREFIX) ||
      typeof value !== 'number'
    )
      continue;
    const id = decodeURIComponent(
      field.slice(COMPONENT_PROPERTY_DEF_ORDER_PREFIX.length),
    );
    const entry = byId.get(id);
    if (entry) entry.order = value;
  }
  const merged = [...byId.values()];
  merged.sort(
    (a, b) =>
      a.order - b.order || a.definition.id.localeCompare(b.definition.id),
  );
  return { definitions: merged.map((entry) => entry.definition) };
}

function hasComponentPropertyDefs(yNode: Y.Map<unknown>): boolean {
  return yNode.has(COMPONENT_PROPERTY_DEFS_PRESENT);
}

function readFills(yNode: Y.Map<unknown>): FillComponent | undefined {
  const arr = yNode.get(FILLS) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { fills: readSortedByIndex(arr, (row) => row.paint !== undefined) as Fill[] };
}
function readStrokes(yNode: Y.Map<unknown>): StrokeComponent | undefined {
  const arr = yNode.get(STROKES) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  // Fail-closed: normalize + validate each stroke's `weight` on decode, so a
  // corrupt persisted value throws a typed SceneSchemaError instead of leaking a
  // NaN / malformed weight downstream.
  // Rows are freshly built by `readSortedByIndex`, so the decoded weight is
  // written in place: same key position, no second copy of every row.
  const raw = readSortedByIndex(arr, (row, source) => {
    if (row.paint === undefined) return false;
    // A sliced update can integrate a deleted weight before its replacement.
    // A weight that was never written still reaches the schema validator.
    return (
      row.weight !== undefined ||
      !(source._map.get('weight')?.content instanceof Y.ContentDeleted)
    );
  }) as Array<Record<string, unknown>>;
  for (const item of raw) item.weight = decodeStrokeWeight(item.weight);
  return { strokes: raw as unknown as Stroke[] };
}
function readEffects(yNode: Y.Map<unknown>): EffectsComponent | undefined {
  const arr = yNode.get(EFFECTS) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { effects: readSortedByIndex(arr) as Effect[] };
}

/** Decode an ordered collection's rows. Each row is read in one pass over
 *  its Y.Map — the same values, in the same key order, as `toJSON()` minus
 *  the internal `sys:index` — so the emitted POJO never has a property
 *  deleted from it (which would push it into dictionary mode for every
 *  later reader). Rows sort by `sys:index`; `Array#sort` is stable.
 *  The filter can keep transiently incomplete rows out of the projection. */
function readSortedByIndex(
  arr: Y.Array<Y.Map<unknown>>,
  include?: (row: Record<string, unknown>, source: Y.Map<unknown>) => boolean,
): unknown[] {
  const rows: Array<Record<string, unknown>> = [];
  const order: string[] = [];
  arr.forEach((yMap) => {
    const row: Record<string, unknown> = {};
    let index = '';
    yMap.forEach((value, key) => {
      if (key === SYS_INDEX) {
        index = (value as string | undefined) ?? '';
        return;
      }
      row[key] = value instanceof Y.AbstractType ? value.toJSON() : value;
    });
    if (include && !include(row, yMap)) return;
    rows.push(row);
    order.push(index);
  });
  if (rows.length < 2) return rows;
  const positions = rows.map((_, i) => i);
  positions.sort((a, b) => {
    const ai = order[a]!;
    const bi = order[b]!;
    return ai < bi ? -1 : ai > bi ? 1 : 0;
  });
  return positions.map((i) => rows[i]!);
}

/** Lazy `doc` of a text component → its body once somebody read it. */
interface LazyTextBody {
  /** What the body is built from: one source, one body. */
  readonly source: object;
  readonly built: () => Y.XmlFragment | undefined;
}

const lazyTextBodies = new WeakMap<object, LazyTextBody>();

/** A lazy text component's body if read yet (`undefined`), `null` if not lazy. */
export function builtTextBody(
  component: object,
): Y.XmlFragment | undefined | null {
  const lazy = lazyTextBodies.get(component);
  return lazy === undefined ? null : lazy.built();
}

/** What a lazy text component builds its body from, `null` if not lazy. */
export function lazyTextBodySource(component: object): object | null {
  return lazyTextBodies.get(component)?.source ?? null;
}

function lazyTextComponent(
  fields: Omit<TextComponent, 'doc'>,
  source: object,
  build: () => Y.XmlFragment,
): TextComponent {
  const component = { ...fields } as TextComponent;
  let fragment: Y.XmlFragment | undefined;
  Object.defineProperty(component, 'doc', {
    enumerable: true,
    configurable: true,
    get: () => (fragment ??= build()),
    // A node value is the caller's to reshape; the store is untouched.
    set: (value: Y.XmlFragment) => {
      fragment = value;
    },
  });
  lazyTextBodies.set(component, { source, built: () => fragment });
  return component;
}

function readText(yNode: Y.Map<unknown>): TextComponent {
  const autoResize =
    (yNode.get(TEXT_AUTO_RESIZE) as TextComponent['autoResize'] | undefined) ??
    'auto-both';
  const verticalAlign =
    (yNode.get(TEXT_VERTICAL_ALIGN) as
      | TextComponent['verticalAlign']
      | undefined) ?? 'top';
  const textTruncation =
    (yNode.get(TEXT_TRUNCATION) as
      | TextComponent['textTruncation']
      | undefined) ?? 'none';
  const maxLines =
    (yNode.get(TEXT_MAX_LINES) as number | null | undefined) ?? null;
  const leadingTrim =
    (yNode.get(TEXT_LEADING_TRIM) as
      | TextComponent['leadingTrim']
      | undefined) ?? 'none';
  const hangingPunctuation =
    (yNode.get(TEXT_HANGING_PUNCTUATION) as boolean | undefined) ?? false;
  const hangingList =
    (yNode.get(TEXT_HANGING_LIST) as boolean | undefined) ?? false;
  const carrier = yNode.get(TEXT_BODY);
  const fields = {
    autoResize,
    verticalAlign,
    textTruncation,
    maxLines,
    leadingTrim,
    hangingPunctuation,
    hangingList,
  };
  // A body kept outside the node's storage (the compact store), or behind a
  // carrier: either way built the first time anybody reads `doc`.
  if (isExternalTextBody(carrier))
    return lazyTextComponent(fields, carrier, () => carrier.fragment());
  if (isTextBodyCarrier(carrier) && carrier.doc) {
    const store = textBodyStoreFor(carrier.doc);
    return lazyTextComponent(fields, carrier, () => store.fragment(carrier));
  }
  const doc = yNode.get(TEXT_DOC) as Y.XmlFragment | undefined;
  if (!doc) {
    // Defensive — should never happen if writeText ran. If a stale node lacks
    // the doc, return an empty fragment from a temp Y.Doc to keep the shape valid.
    const tempDoc = new Y.Doc();
    return {
      autoResize,
      verticalAlign,
      textTruncation,
      maxLines,
      leadingTrim,
      hangingPunctuation,
      hangingList,
      doc: tempDoc.get('text-doc', Y.XmlFragment),
    };
  }
  return {
    autoResize,
    verticalAlign,
    textTruncation,
    maxLines,
    leadingTrim,
    hangingPunctuation,
    hangingList,
    doc,
  };
}

function readValueSources(
  yNode: Y.Map<unknown>,
): ValueSourcesComponent | undefined {
  const yMap = yNode.get(VALUE_SOURCES) as Y.Map<ValueSource> | undefined;
  if (!yMap) return undefined;
  // `Y.Map#size` walks an iterator over every entry; the copy counts instead.
  const sources: Record<string, ValueSource> = {};
  let count = 0;
  yMap.forEach((value, key) => {
    sources[hydratedValueSourceKey(yNode, key)] = value;
    count++;
  });
  return count === 0 ? undefined : { sources };
}

function readModeOverrides(
  yNode: Y.Map<unknown>,
): TokenThemeOverridesComponent | undefined {
  const yMap = yNode.get(TOKEN_THEME_OVERRIDES) as Y.Map<string> | undefined;
  if (!yMap) return undefined;
  const overrides: Record<string, string> = {};
  let count = 0;
  yMap.forEach((value, key) => {
    overrides[key] = value;
    count++;
  });
  return count === 0 ? undefined : { overrides };
}

/** 3 prefixed scalars (like `endpoints:*`) — the component is present iff any is set. */
function readComponentPropertyRefs(
  yNode: Y.Map<unknown>,
): ComponentPropertyRefsComponent | undefined {
  const hasVisible = yNode.has(COMPONENT_PROPERTY_REF_VISIBLE);
  const hasCharacters = yNode.has(COMPONENT_PROPERTY_REF_CHARACTERS);
  const hasMain = yNode.has(COMPONENT_PROPERTY_REF_MAIN_COMPONENT);
  if (!hasVisible && !hasCharacters && !hasMain) return undefined;
  const refs: ComponentPropertyRefsComponent = {};
  if (hasVisible)
    refs.visible = yNode.get(COMPONENT_PROPERTY_REF_VISIBLE) as string;
  if (hasCharacters)
    refs.characters = yNode.get(COMPONENT_PROPERTY_REF_CHARACTERS) as string;
  if (hasMain)
    refs.mainComponent = yNode.get(
      COMPONENT_PROPERTY_REF_MAIN_COMPONENT,
    ) as string;
  return refs;
}

/** Nested `Y.Map<defId, value>` (mirrors `readModeOverrides`). */
function readComponentProperties(
  yNode: Y.Map<unknown>,
): ComponentPropertiesComponent | undefined {
  const yMap = yNode.get(COMPONENT_PROPERTIES) as
    | Y.Map<string | boolean>
    | undefined;
  if (!yMap) return undefined;
  const values: Record<string, string | boolean> = {};
  let count = 0;
  yMap.forEach((value, key) => {
    values[key] = value;
    count++;
  });
  return count === 0 ? undefined : { values };
}
