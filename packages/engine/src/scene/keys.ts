/**
 * Type-safe key builders for node Y.Map fields. Spec §3.4 / §3.8.
 *
 * Convention: `<component>:<field>` for ECS component data (`transform:x`,
 * `appearance:opacity`, …). `sys:*` for engine identity / ordering. Bare
 * names for nested Y-types (`fills`, `bindings`, …) and the plugin escape
 * hatch `ext`.
 */

import type { NodeComponents } from '../nodes/types';

// --- Identity / hierarchy ---

export const SYS_ID = 'sys:id';
export const SYS_TYPE = 'sys:type';
export const SYS_NAME = 'sys:name';
export const SYS_PARENT_ID = 'sys:parentId';
export const SYS_INDEX = 'sys:index';
/**
 * A node's hierarchy placement (`{ parentId, index }`) as ONE value, so a
 * concurrent move resolves as a whole (last writer wins) and can never pair
 * one writer's parent with another's index. Written together with the legacy
 * `SYS_PARENT_ID` / `SYS_INDEX` pair during the transition; read only through
 * `./hierarchyPlacement` (see the rule there).
 */
export const SYS_PLACEMENT = 'sys:placement';
export const SYS_VERSION = 'sys:version';
export const EXT = 'ext';

/** Nested Y.Map of nodes on a page (`page.get(NODES)`). */
export const NODES = 'nodes';

// --- Transform (required) ---

export const TRANSFORM_X = 'transform:x';
export const TRANSFORM_Y = 'transform:y';
export const TRANSFORM_WIDTH = 'transform:width';
export const TRANSFORM_HEIGHT = 'transform:height';
export const TRANSFORM_BASIS = 'transform:basis';
export const TRANSFORM_FLIP_HORIZONTAL = 'transform:flipHorizontal';
/** The four transform scalars a native write token can certify. */
export const TRANSFORM_SCALAR_KEYS: ReadonlySet<string> = new Set([
  TRANSFORM_X,
  TRANSFORM_Y,
  TRANSFORM_WIDTH,
  TRANSFORM_HEIGHT,
]);

// --- Appearance (required) ---

export const APPEARANCE_OPACITY = 'appearance:opacity';
export const APPEARANCE_VISIBLE = 'appearance:visible';
export const APPEARANCE_LOCKED = 'appearance:locked';
export const APPEARANCE_BLEND_MODE = 'appearance:blendMode';

// --- Corner radius (optional) ---

export const CORNER_RADIUS = 'cornerRadius';

// --- Corner smoothing (optional) ---

export const CORNER_SMOOTHING = 'cornerSmoothing:cornerSmoothing';

// --- Children (frames only; the child set is derived from each child's
//     `sys:parentId` + `sys:index`: read via `graph.getChildIds(parentId)`). ---

export const CHILDREN_CLIP = 'children:clip';
/** Current Flex container config JSON blob. */
export const CHILDREN_FLEX_LAYOUT = 'children:flexLayout';

// --- Layout child (per-item flex-style sizing inside an auto-layout parent) ---

export const LAYOUT_CHILD = 'layoutChild';
export const CONSTRAINTS_PRESENT = 'constraints:present';
export const CONSTRAINTS_HORIZONTAL = 'constraints:horizontal';
export const CONSTRAINTS_VERTICAL = 'constraints:vertical';

// --- Layout grids (frames only; keyed internal rows, public ordered array) ---

export const LAYOUT_GRIDS_PRESENT = 'layoutGrids:present';
export const LAYOUT_GRID_ROW_PREFIX = 'layoutGrids:row:';
export const LAYOUT_GRID_ORDER_PREFIX = 'layoutGrids:order:';

// --- Text ---

export const TEXT_AUTO_RESIZE = 'text:autoResize';
export const TEXT_VERTICAL_ALIGN = 'text:verticalAlign';
export const TEXT_TRUNCATION = 'text:textTruncation';
export const TEXT_MAX_LINES = 'text:maxLines';
export const TEXT_LEADING_TRIM = 'text:leadingTrim';
export const TEXT_HANGING_PUNCTUATION = 'text:hangingPunctuation';
export const TEXT_HANGING_LIST = 'text:hangingList';
/** Legacy body: a `Y.XmlFragment` nested in the node map. Read in place and
 * converted to {@link TEXT_BODY} on the first write (`textBodyStore.ts`). */
export const TEXT_DOC = 'text:doc';
/** The node's text body document, carried as its ordered log of Yjs updates
 * (`Y.Array<Uint8Array>`). See `textBodyStore.ts`. */
export const TEXT_BODY = 'text:body';

// --- Image ---

export const IMAGE_SRC = 'image:src';
export const IMAGE_FIT = 'image:fit';
export const IMAGE_ADJUSTMENTS = 'image:adjustments';
export const IMAGE_CROP = 'image:crop';
export const IMAGE_TILE_SCALE = 'image:tileScale';

// --- Components / variants / instances ---

export const COMPONENT_SET_DEFAULT_VARIANT_ID = 'componentSet:defaultVariantId';
export const COMPONENT_SET_VARIANT_AXES = 'componentSet:variantAxes';
export const COMPONENT_VARIANT_COORDINATES = 'componentVariant:coordinates';
export const COMPONENT_LAYER_ID = 'componentLayer:id';
export const INSTANCE_COMPONENT_SET_ID = 'instance:componentSetId';
export const INSTANCE_VARIANT_ID = 'instance:variantId';
export const INSTANCE_INTERACTIVE_VARIANTS = 'instance:interactiveVariants';
/** Legacy: every override in one JSON array. Read (merged under the entries)
 *  until the next write migrates it; never written. */
export const INSTANCE_OVERRIDES_PROPERTIES = 'instanceOverrides:properties';
/** The component is present (possibly with zero overrides). */
export const INSTANCE_OVERRIDES_PRESENT = 'instanceOverrides:present';
/** One override per key: `<prefix><instanceOverrideKey(layerPath, property)>`. */
export const INSTANCE_OVERRIDE_ENTRY_PREFIX = 'instanceOverrides:entry:';
/** Text-colour range anchors of override ranges, keyed by range id. */
export const INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX =
  'instanceOverrides:rangeAnchor:';

// --- Component properties ---

export const COMPONENT_PROPERTY_DEFS_PRESENT = 'componentPropertyDefs:present';
export const COMPONENT_PROPERTY_DEF_PREFIX = 'componentPropertyDefs:entry:';
export const COMPONENT_PROPERTY_DEF_ORDER_PREFIX =
  'componentPropertyDefs:order:';
export const componentPropertyDefKey = (id: string): string =>
  `${COMPONENT_PROPERTY_DEF_PREFIX}${encodeURIComponent(id)}`;
/** Per-child references (each a def id): 3 prefixed scalars, like `endpoints:*`. */
export const COMPONENT_PROPERTY_REF_VISIBLE = 'componentPropertyRefs:visible';
export const COMPONENT_PROPERTY_REF_CHARACTERS =
  'componentPropertyRefs:characters';
export const COMPONENT_PROPERTY_REF_MAIN_COMPONENT =
  'componentPropertyRefs:mainComponent';
/** Resolved per-property values on the instance: nested `Y.Map<defId, value>`
 *  (per-property merge, like `themeOverrides`). */
export const COMPONENT_PROPERTIES = 'componentProperties';

// --- Line / arrow ---

export const POINTS = 'points';
export const ENDPOINTS_START = 'endpoints:start';
export const ENDPOINTS_END = 'endpoints:end';

// --- Path ---

export const PATH = 'path';

// --- Radial shape (polygon / star) ---

export const RADIAL_SHAPE_POINT_COUNT = 'radialShape:pointCount';
export const RADIAL_SHAPE_INNER_RATIO = 'radialShape:innerRatio';

// --- Export settings (keyed internal rows, public ordered array) ---

export const EXPORT_SETTINGS_PRESENT = 'exportSettings:present';
export const EXPORT_SETTING_ROW_PREFIX = 'exportSettings:row:';
export const EXPORT_SETTING_ORDER_PREFIX = 'exportSettings:order:';

// --- Behavior (keyed rows: one row + one fractional order key per entry id) ---

export const BEHAVIOR_PRESENT = 'behavior:present';
export const BEHAVIOR_ROW_PREFIX = 'behavior:row:';
export const BEHAVIOR_ORDER_PREFIX = 'behavior:order:';
export const behaviorRowKey = (entryId: string): string =>
  `${BEHAVIOR_ROW_PREFIX}${encodeURIComponent(entryId)}`;
export const behaviorOrderKey = (entryId: string): string =>
  `${BEHAVIOR_ORDER_PREFIX}${encodeURIComponent(entryId)}`;

// --- Prototype (one value: the whole component) ---

export const PROTOTYPE = 'prototype';

// --- Collections ---

export const FILLS = 'fills';
export const STROKES = 'strokes';
export const EFFECTS = 'effects';

// --- Token bindings / mode overrides ---

export const VALUE_SOURCES = 'valueSources';
/** Text-colour range anchors of ranged valueSources keys, keyed by range id. */
export const VALUE_SOURCES_RANGE_ANCHOR_PREFIX = 'valueSources:rangeAnchor:';
export const TOKEN_THEME_OVERRIDES = 'themeOverrides';

// --- Helpers ---

/**
 * Canonical list of component prefixes that can appear on a node. Used both
 * as membership set for `componentPrefixOf` and as the fallback "rebuild
 * all" set in `rebuildShadow`.
 */
export const COMPONENT_PREFIXES: ReadonlyArray<keyof NodeComponents> = [
  'transform',
  'appearance',
  'fills',
  'strokes',
  'cornerRadius',
  'cornerSmoothing',
  'children',
  'text',
  'points',
  'endpoints',
  'image',
  'effects',
  'path',
  'radialShape',
  'exportSettings',
  'behavior',
  'prototype',
  'componentSet',
  'componentVariant',
  'componentLayer',
  'instance',
  'instanceOverrides',
  'componentPropertyDefs',
  'componentPropertyRefs',
  'componentProperties',
  'valueSources',
  'themeOverrides',
  'layoutChild',
  'constraints',
  'layoutGrids',
];

/**
 * Extract the component prefix of a node-top-level Y.Map key. Returns `null`
 * for `sys:*`, `ext`, or any unrecognised key. Used by the observer pipeline
 * to fan out per-component subscriptions.
 */
export function componentPrefixOf(key: string): keyof NodeComponents | null {
  // Bare keys that ARE collections/components
  if (key === FILLS) return 'fills';
  if (key === STROKES) return 'strokes';
  if (key === EFFECTS) return 'effects';
  if (key === POINTS) return 'points';
  if (key === PATH) return 'path';
  if (key === PROTOTYPE) return 'prototype';
  if (key === EXPORT_SETTINGS_PRESENT) return 'exportSettings';
  if (key === COMPONENT_PROPERTY_DEFS_PRESENT) return 'componentPropertyDefs';
  if (key === COMPONENT_PROPERTIES) return 'componentProperties';
  if (key === VALUE_SOURCES) return 'valueSources';
  if (key === TOKEN_THEME_OVERRIDES) return 'themeOverrides';
  if (key === CORNER_RADIUS) return 'cornerRadius';
  if (key === LAYOUT_CHILD) return 'layoutChild';
  if (key === CONSTRAINTS_PRESENT) return 'constraints';
  if (key === LAYOUT_GRIDS_PRESENT) return 'layoutGrids';

  // Prefixed keys: `<component>:<field>`
  const colonIdx = key.indexOf(':');
  if (colonIdx === -1) return null;
  const prefix = key.slice(0, colonIdx);
  if (prefix === 'sys' || prefix === 'ext') return null;
  return (COMPONENT_PREFIXES as readonly string[]).includes(prefix)
    ? (prefix as keyof NodeComponents)
    : null;
}
