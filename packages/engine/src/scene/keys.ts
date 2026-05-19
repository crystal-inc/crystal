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
export const SYS_VERSION = 'sys:version';
export const EXT = 'ext';

/** Nested Y.Map of nodes on a page (`page.get(NODES)`). */
export const NODES = 'nodes';

// --- Transform (required) ---

export const TRANSFORM_X = 'transform:x';
export const TRANSFORM_Y = 'transform:y';
export const TRANSFORM_WIDTH = 'transform:width';
export const TRANSFORM_HEIGHT = 'transform:height';
export const TRANSFORM_ROTATION = 'transform:rotation';
export const TRANSFORM_FLIP_HORIZONTAL = 'transform:flipHorizontal';
export const TRANSFORM_FLIP_VERTICAL = 'transform:flipVertical';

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
//     `sys:parentId` + `sys:index` — read via `graph.getChildIds(parentId)`). ---

export const CHILDREN_CLIP = 'children:clip';
/** Auto-layout config JSON blob (or absent when the frame is free-form). */
export const CHILDREN_LAYOUT = 'children:layout';

// --- Layout child (per-item flex-style sizing inside an auto-layout parent) ---

export const LAYOUT_CHILD = 'layoutChild';

// --- Text ---

export const TEXT_CONTENT = 'text:content';
export const TEXT_FONT_SIZE = 'text:fontSize';
export const TEXT_FONT_FAMILY = 'text:fontFamily';
export const TEXT_FONT_WEIGHT = 'text:fontWeight';
export const TEXT_LINE_HEIGHT = 'text:lineHeight';
export const TEXT_LETTER_SPACING = 'text:letterSpacing';
export const TEXT_PARAGRAPH_SPACING = 'text:paragraphSpacing';
export const TEXT_ALIGN = 'text:textAlign';
export const TEXT_VERTICAL_ALIGN = 'text:verticalAlign';
export const TEXT_AUTO_RESIZE = 'text:autoResize';
export const TEXT_DECORATION = 'text:textDecoration';
export const TEXT_TRANSFORM = 'text:textTransform';

// --- Image ---

export const IMAGE_SRC = 'image:src';
export const IMAGE_FIT = 'image:fit';

// --- Components / variants / instances ---

export const COMPONENT_IS_COMPONENT = 'component:isComponent';
export const COMPONENT_SET_DEFAULT_VARIANT_ID = 'componentSet:defaultVariantId';
export const INSTANCE_MAIN_COMPONENT_ID = 'instance:mainComponentId';
export const INSTANCE_ACTIVE_VARIANT_ID = 'instance:activeVariantId';

// --- Line / arrow ---

export const POINTS = 'points';
export const ARROWHEADS_START = 'arrowheads:startArrowhead';
export const ARROWHEADS_END = 'arrowheads:endArrowhead';

// --- Path ---

export const PATH = 'path';

// --- Collections ---

export const FILLS = 'fills';
export const STROKES = 'strokes';
export const EFFECTS = 'effects';

// --- Variable bindings / mode overrides ---

export const BINDINGS = 'bindings';
export const MODE_OVERRIDES = 'modeOverrides';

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
  'arrowheads',
  'image',
  'effects',
  'path',
  'component',
  'componentSet',
  'instance',
  'variableBindings',
  'variableModeOverrides',
  'layoutChild',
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
  if (key === BINDINGS) return 'variableBindings';
  if (key === MODE_OVERRIDES) return 'variableModeOverrides';
  if (key === CORNER_RADIUS) return 'cornerRadius';
  if (key === LAYOUT_CHILD) return 'layoutChild';

  // Prefixed keys: `<component>:<field>`
  const colonIdx = key.indexOf(':');
  if (colonIdx === -1) return null;
  const prefix = key.slice(0, colonIdx);
  if (prefix === 'sys' || prefix === 'ext') return null;
  return (COMPONENT_PREFIXES as readonly string[]).includes(prefix)
    ? (prefix as keyof NodeComponents)
    : null;
}
