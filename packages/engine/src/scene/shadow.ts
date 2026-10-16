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
  ArrowheadComponent,
  BaseNode,
  SceneNodeSnapshot,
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
  ARROWHEADS_END,
  ARROWHEADS_START,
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
  INSTANCE_COMPONENT_SET_ID,
  INSTANCE_OVERRIDES_PROPERTIES,
  TOKEN_THEME_OVERRIDES,
  PATH,
  POINTS,
  RADIAL_SHAPE_INNER_RATIO,
  RADIAL_SHAPE_POINT_COUNT,
  STROKES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  TRANSFORM_BASIS,
  TRANSFORM_FLIP_HORIZONTAL,
  TRANSFORM_HEIGHT,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
  TEXT_AUTO_RESIZE,
  TEXT_DOC,
  TEXT_HANGING_LIST,
  TEXT_HANGING_PUNCTUATION,
  TEXT_LEADING_TRIM,
  TEXT_MAX_LINES,
  TEXT_TRUNCATION,
  TEXT_VERTICAL_ALIGN,
  componentPrefixOf,
} from './keys';
import { IS_DEV } from '../utils/env';
import {
  createDecodedAppearance,
  createDecodedEmptyStrokes,
} from '../nodes/ownedLayoutInputs';
import { decodeCanonicalConstraints } from './constraintsSchema';
import { decodeCanonicalRadialShape } from './radialShapeSchema';
import { decodeCanonicalTransformBasis } from './transformBasisSchema';
import { decodeStrokeWeight } from './strokeWeightSchema';
import { SceneSchemaError } from './errors';
import { decodeCornerRadius } from './cornerRadiusSchema';
import {
  captureSceneReadComponents,
  isPublishedNodeSnapshot,
  publishNodeSnapshot,
  snapshotLayoutValue,
} from './nodeSnapshot';

/** Public decoder callers may supply a mutable draft as the previous value.
 * Native shadows already own their unchanged geometry and retain its identity. */
function publishRebuiltShadow(
  node: BaseNode,
  previous?: SceneNodeSnapshot,
): SceneNodeSnapshot {
  if (previous && !isPublishedNodeSnapshot(previous)) {
    node.components = captureSceneReadComponents(node.components);
  }
  return publishNodeSnapshot(node);
}

// These slots decode nested Y types into POJOs. The text document itself is
// retained by reference, so editing its children requires no shadow rebuild.
const NESTED_COMPONENT_KEYS = [
  FILLS,
  STROKES,
  EFFECTS,
  VALUE_SOURCES,
  TOKEN_THEME_OVERRIDES,
  COMPONENT_PROPERTIES,
] as const;

function changedWithin(
  type: Y.AbstractType<unknown>,
  transaction: Y.Transaction,
): boolean {
  const changes: ReadonlyMap<
    object,
    ReadonlySet<string | null>
  > = transaction.changed;
  if (changes.has(type)) return true;
  // A row edit is recorded on the row, not its array or owning node. Walk only
  // nested Y types; JSON values need no traversal because Yjs replaces them.
  if (type instanceof Y.Map || type instanceof Y.Array) {
    for (const value of type instanceof Y.Map ? type.values() : type) {
      if (value instanceof Y.AbstractType && changedWithin(value, transaction))
        return true;
    }
  }
  return false;
}

/** Read preceding writes without decoding untouched component slots again.
 * `prev` must describe this same Y.Map at the beginning of the transaction;
 * callers omit it for a new/replaced node. No derived data survives this call.
 */
export function rebuildTransactionShadow(
  yNode: Y.Map<unknown>,
  prev: SceneNodeSnapshot | undefined,
  transaction: Y.Transaction,
): SceneNodeSnapshot | null {
  if (!prev) return rebuildShadow(yNode);
  const changes: ReadonlyMap<
    object,
    ReadonlySet<string | null>
  > = transaction.changed;
  const keys = changes.get(yNode);
  if (keys?.has(SYS_ID) || keys?.has(SYS_TYPE)) return rebuildShadow(yNode);
  const touched = new Set<keyof NodeComponents>();
  if (keys) {
    for (const key of keys) {
      if (typeof key !== 'string') continue;
      const component = componentPrefixOf(key);
      if (component) touched.add(component);
    }
  }
  for (const key of NESTED_COMPONENT_KEYS) {
    const component = componentPrefixOf(key)!;
    if (touched.has(component)) continue;
    const value = yNode.get(key);
    if (value instanceof Y.AbstractType && changedWithin(value, transaction))
      touched.add(component);
  }
  if (!keys?.size && touched.size === 0) {
    return isPublishedNodeSnapshot(prev)
      ? prev
      : publishRebuiltShadow({ ...prev }, prev);
  }
  return rebuildShadow(yNode, prev, touched);
}

/**
 * Build a fresh `BaseNode` POJO from a Y.Map, reusing unchanged component
 * slots from `prev` when `touched` is provided.
 *
 * If `touched` is omitted, rebuild every component from scratch (used for
 * new-node insert or cold shadow initialization).
 */
export function rebuildShadow(
  yNode: Y.Map<unknown>,
  prev?: SceneNodeSnapshot,
  touched?: ReadonlySet<keyof NodeComponents>,
): SceneNodeSnapshot | null {
  return rebuildObserverShadow(yNode, prev, touched);
}

/** Same decoder/read sequence, accepting a private scalar component prefix. */
export function rebuildObserverShadow(
  yNode: Y.Map<unknown>,
  prev?: SceneNodeSnapshot,
  touched?: keyof NodeComponents | symbol | ReadonlySet<keyof NodeComponents>,
): SceneNodeSnapshot | null {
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

  const prefixes = touched ?? new Set<keyof NodeComponents>(COMPONENT_PREFIXES);

  if (typeof prefixes === 'string') {
    assignComponent(components, yNode, prefixes);
  } else if (typeof prefixes !== 'symbol') {
    for (const prefix of prefixes) {
      assignComponent(components, yNode, prefix);
    }
  }

  // Required components must always be present on a final POJO even if we
  // skipped them in the touched pass.
  if (!components.transform) assignComponent(components, yNode, 'transform');
  if (!components.appearance) assignComponent(components, yNode, 'appearance');

  const node: BaseNode = {
    id,
    type: type as NodeType,
    name: (yNode.get(SYS_NAME) as string | undefined) ?? '',
    parentId: (yNode.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
    components: components as NodeComponents,
  };

  return publishRebuiltShadow(node, prev);
}

/** Rebuild a shadow whose exact canonical changes are only transform:x/y.
 * The scene observer must exclude full/structural changes and retain the same
 * node identity before using this path. Unchanged fields have already been
 * decoded and validated by this owner; no derived cache or approximation is
 * introduced. Every component except transform retains its previous identity.
 */
export function rebuildPositionShadow(
  yNode: Y.Map<unknown>,
  previous: SceneNodeSnapshot,
): SceneNodeSnapshot {
  return publishRebuiltShadow(
    {
      ...previous,
      components: {
        ...previous.components,
        transform: {
          ...previous.components.transform,
          x: yNode.get(TRANSFORM_X) as number,
          y: yNode.get(TRANSFORM_Y) as number,
        },
      },
    },
    previous,
  );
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
  const transform: TransformComponent = {
    x: yNode.get(TRANSFORM_X) as number,
    y: yNode.get(TRANSFORM_Y) as number,
    width: yNode.get(TRANSFORM_WIDTH) as number,
    height: yNode.get(TRANSFORM_HEIGHT) as number,
    rotation: basis.rotation,
    ...(basis.skew === 0 ? {} : { skew: basis.skew }),
    ...(flipH ? { flipHorizontal: true } : {}),
  };
  return Object.freeze(transform);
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
    parentId: (yNode.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
    transform: readTransformComponent(yNode),
  };
}

/** Read one component's POJO from its Y.Map keys into the passed slot. */
function assignComponent(
  components: { [K in keyof NodeComponents]?: NodeComponents[K] },
  yNode: Y.Map<unknown>,
  prefix: keyof NodeComponents,
): void {
  switch (prefix) {
    case 'transform':
      components.transform = readTransformComponent(yNode);
      return;
    case 'appearance':
      components.appearance = createDecodedAppearance(
        yNode.get(APPEARANCE_OPACITY) as number,
        yNode.get(APPEARANCE_VISIBLE) as boolean,
        yNode.get(APPEARANCE_LOCKED) as boolean,
        yNode.get(APPEARANCE_BLEND_MODE) as AppearanceComponent['blendMode'],
      );
      return;
    case 'cornerRadius':
      if (yNode.has(CORNER_RADIUS)) {
        components.cornerRadius = {
          cornerRadius: decodeCornerRadius(yNode.get(CORNER_RADIUS)),
        };
      } else {
        delete components.cornerRadius;
      }
      return;
    case 'cornerSmoothing':
      if (yNode.has(CORNER_SMOOTHING)) {
        components.cornerSmoothing = {
          cornerSmoothing: yNode.get(CORNER_SMOOTHING) as number,
        };
      } else {
        delete components.cornerSmoothing;
      }
      return;
    case 'children':
      if (yNode.has(CHILDREN_CLIP)) {
        const clipContent = yNode.get(CHILDREN_CLIP) as boolean;
        const flexLayout = yNode.get(CHILDREN_FLEX_LAYOUT) as
          | FlexLayout
          | undefined;
        components.children = {
          clipContent,
          ...(flexLayout === undefined
            ? {}
            : { flexLayout: snapshotLayoutValue(flexLayout) }),
        };
      } else {
        delete components.children;
      }
      return;
    case 'layoutChild':
      if (yNode.has(LAYOUT_CHILD)) {
        components.layoutChild = snapshotLayoutValue(
          yNode.get(LAYOUT_CHILD) as FlexItemLayout,
        );
      } else {
        delete components.layoutChild;
      }
      return;
    case 'constraints':
      if (yNode.get(CONSTRAINTS_PRESENT) === true) {
        components.constraints = decodeCanonicalConstraints(
          yNode.get(CONSTRAINTS_HORIZONTAL),
          yNode.get(CONSTRAINTS_VERTICAL),
        );
      } else if (yNode.has(CONSTRAINTS_PRESENT)) {
        throw new SceneSchemaError({
          kind: 'InvalidPresenceMarker',
          component: 'constraints',
          value: yNode.get(CONSTRAINTS_PRESENT),
        });
      } else {
        delete components.constraints;
      }
      return;
    case 'layoutGrids':
      if (yNode.has(LAYOUT_GRIDS_PRESENT)) {
        components.layoutGrids = {
          grids: readKeyedRows(
            yNode,
            LAYOUT_GRID_ROW_PREFIX,
            LAYOUT_GRID_ORDER_PREFIX,
          ) as LayoutGridComponent['grids'],
        };
      } else {
        delete components.layoutGrids;
      }
      return;
    case 'fills':
      components.fills = readFills(yNode);
      if (!components.fills) delete components.fills;
      return;
    case 'strokes':
      components.strokes = readStrokes(yNode);
      if (!components.strokes) delete components.strokes;
      return;
    case 'effects':
      components.effects = readEffects(yNode);
      if (!components.effects) delete components.effects;
      return;
    case 'text':
      if (yNode.has(TEXT_DOC)) components.text = readText(yNode);
      else delete components.text;
      return;
    case 'points':
      if (yNode.has(POINTS)) {
        components.points = { points: yNode.get(POINTS) as [number, number][] };
      } else {
        delete components.points;
      }
      return;
    case 'arrowheads':
      if (yNode.has(ARROWHEADS_START) || yNode.has(ARROWHEADS_END)) {
        components.arrowheads = {
          startArrowhead:
            (yNode.get(
              ARROWHEADS_START,
            ) as ArrowheadComponent['startArrowhead']) ?? 'none',
          endArrowhead:
            (yNode.get(ARROWHEADS_END) as ArrowheadComponent['endArrowhead']) ??
            'none',
        };
      } else {
        delete components.arrowheads;
      }
      return;
    case 'image':
      if (yNode.has(IMAGE_SRC)) {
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
        components.image = image;
      } else {
        delete components.image;
      }
      return;
    case 'path':
      if (yNode.has(PATH)) components.path = yNode.get(PATH) as PathComponent;
      else delete components.path;
      return;
    case 'radialShape':
      if (yNode.has(RADIAL_SHAPE_POINT_COUNT)) {
        // Fail-closed decode: an out-of-range persisted count / ratio throws a
        // typed SceneSchemaError rather than being silently clamped.
        components.radialShape = decodeCanonicalRadialShape(
          yNode.get(RADIAL_SHAPE_POINT_COUNT),
          yNode.has(RADIAL_SHAPE_INNER_RATIO)
            ? yNode.get(RADIAL_SHAPE_INNER_RATIO)
            : undefined,
        );
      } else {
        delete components.radialShape;
      }
      return;
    case 'exportSettings':
      if (yNode.has(EXPORT_SETTINGS_PRESENT)) {
        components.exportSettings = {
          settings: readKeyedRows(
            yNode,
            EXPORT_SETTING_ROW_PREFIX,
            EXPORT_SETTING_ORDER_PREFIX,
          ) as ExportSettingsComponent['settings'],
        };
      } else {
        delete components.exportSettings;
      }
      return;
    case 'componentSet':
      if (yNode.has(COMPONENT_SET_DEFAULT_VARIANT_ID)) {
        components.componentSet = {
          defaultVariantId: yNode.get(
            COMPONENT_SET_DEFAULT_VARIANT_ID,
          ) as string,
          variantAxes: yNode.get(COMPONENT_SET_VARIANT_AXES) as NonNullable<
            NodeComponents['componentSet']
          >['variantAxes'],
        };
      } else {
        delete components.componentSet;
      }
      return;
    case 'componentVariant':
      if (yNode.has(COMPONENT_VARIANT_COORDINATES)) {
        components.componentVariant = {
          coordinates: yNode.get(COMPONENT_VARIANT_COORDINATES) as NonNullable<
            NodeComponents['componentVariant']
          >['coordinates'],
        };
      } else delete components.componentVariant;
      return;
    case 'componentLayer':
      if (yNode.has(COMPONENT_LAYER_ID)) {
        components.componentLayer = {
          id: yNode.get(COMPONENT_LAYER_ID) as NonNullable<
            NodeComponents['componentLayer']
          >['id'],
        };
      } else delete components.componentLayer;
      return;
    case 'instance':
      if (yNode.has(INSTANCE_COMPONENT_SET_ID)) {
        components.instance = {
          componentSetId: yNode.get(INSTANCE_COMPONENT_SET_ID) as string,
          variantId: yNode.get(INSTANCE_VARIANT_ID) as string,
        };
      } else {
        delete components.instance;
      }
      return;
    case 'instanceOverrides':
      if (yNode.has(INSTANCE_OVERRIDES_PROPERTIES)) {
        components.instanceOverrides = {
          properties: yNode.get(INSTANCE_OVERRIDES_PROPERTIES) as NonNullable<
            NodeComponents['instanceOverrides']
          >['properties'],
        };
      } else delete components.instanceOverrides;
      return;
    case 'componentPropertyDefs':
      if (hasComponentPropertyDefs(yNode)) {
        components.componentPropertyDefs = readComponentPropertyDefs(yNode);
      } else {
        delete components.componentPropertyDefs;
      }
      return;
    case 'componentPropertyRefs': {
      const refs = readComponentPropertyRefs(yNode);
      if (refs) components.componentPropertyRefs = refs;
      else delete components.componentPropertyRefs;
      return;
    }
    case 'componentProperties': {
      const props = readComponentProperties(yNode);
      if (props) components.componentProperties = props;
      else delete components.componentProperties;
      return;
    }
    case 'valueSources': {
      const sources = readValueSources(yNode);
      if (sources) components.valueSources = sources;
      else delete components.valueSources;
      return;
    }
    case 'themeOverrides': {
      const overrides = readModeOverrides(yNode);
      if (overrides) components.themeOverrides = overrides;
      else delete components.themeOverrides;
      return;
    }
  }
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
  return { fills: readSortedByIndex(arr) as Fill[] };
}
function readStrokes(yNode: Y.Map<unknown>): StrokeComponent | undefined {
  const arr = yNode.get(STROKES) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  // Fail-closed: normalize + validate each stroke's `weight` on decode, so a
  // corrupt persisted value throws a typed SceneSchemaError instead of leaking a
  // NaN / malformed weight downstream.
  const raw = readSortedByIndex(arr) as Array<Record<string, unknown>>;
  const strokes = raw.map(
    (item) =>
      ({
        ...item,
        weight: decodeStrokeWeight(item.weight),
      }) as unknown as Stroke,
  );
  // Protect the empty layout contribution at its construction owner. Later
  // geometry/metadata publication must not inspect untouched paint payloads.
  if (strokes.length === 0) {
    return createDecodedEmptyStrokes();
  }
  return { strokes };
}
function readEffects(yNode: Y.Map<unknown>): EffectsComponent | undefined {
  const arr = yNode.get(EFFECTS) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { effects: readSortedByIndex(arr) as Effect[] };
}

function readSortedByIndex(arr: Y.Array<Y.Map<unknown>>): unknown[] {
  // Single pass: map→sort→strip in place, avoiding two intermediate array
  // allocations on every fills/strokes/effects rebuild.
  const out: Array<Record<string, unknown>> = arr.map(
    (yMap) => yMap.toJSON() as Record<string, unknown>,
  );
  out.sort((a, b) => {
    const ai = (a[SYS_INDEX] as string | undefined) ?? '';
    const bi = (b[SYS_INDEX] as string | undefined) ?? '';
    return ai < bi ? -1 : ai > bi ? 1 : 0;
  });
  // Strip the internal ordering field from the emitted POJO so Fill /
  // Stroke / Effect shapes stay clean at the domain boundary.
  for (const entry of out) delete entry[SYS_INDEX];
  return out;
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
  if (!yMap || yMap.size === 0) return undefined;
  const sources: Record<string, ValueSource> = {};
  yMap.forEach((value, key) => {
    sources[key] = value;
  });
  return { sources };
}

function readModeOverrides(
  yNode: Y.Map<unknown>,
): TokenThemeOverridesComponent | undefined {
  const yMap = yNode.get(TOKEN_THEME_OVERRIDES) as Y.Map<string> | undefined;
  if (!yMap || yMap.size === 0) return undefined;
  const overrides: Record<string, string> = {};
  yMap.forEach((value, key) => {
    overrides[key] = value;
  });
  return { overrides };
}

/** 3 prefixed scalars (like `arrowheads:*`) — the component is present iff any is set. */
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
  if (!yMap || yMap.size === 0) return undefined;
  const values: Record<string, string | boolean> = {};
  yMap.forEach((value, key) => {
    values[key] = value;
  });
  return { values };
}
