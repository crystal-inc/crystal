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
import type {
  AppearanceComponent,
  ArrowheadComponent,
  BaseNode,
  ComponentPropertyDef,
  ComponentPropertyDefsComponent,
  ComponentPropertiesComponent,
  ComponentPropertyRefsComponent,
  ConstraintsComponent,
  CornerRadiusComponent,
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
  VariableModeOverridesComponent,
} from '../nodes/types';
import type { Fill, Stroke, Effect } from '@repo/paint';
import type { LayoutChildConfig, LayoutConfig } from '../layout/types';
import { DEFAULT_LAYOUT_CONFIG } from '../layout/defaults';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  ARROWHEADS_END,
  ARROWHEADS_START,
  VALUE_SOURCES,
  CHILDREN_CLIP,
  CHILDREN_LAYOUT,
  CONSTRAINTS,
  CONSTRAINTS_HORIZONTAL,
  CONSTRAINTS_VERTICAL,
  LAYOUT_CHILD,
  COMPONENT_IS_COMPONENT,
  COMPONENT_PREFIXES,
  COMPONENT_PROPERTIES,
  COMPONENT_PROPERTY_DEFS,
  COMPONENT_PROPERTY_DEF_PREFIX,
  COMPONENT_PROPERTY_REF_CHARACTERS,
  COMPONENT_PROPERTY_REF_MAIN_COMPONENT,
  COMPONENT_PROPERTY_REF_VISIBLE,
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  CORNER_RADIUS,
  CORNER_SMOOTHING,
  EFFECTS,
  EXPORT_SETTINGS,
  EXPORT_SETTING_ROW_PREFIX,
  FILLS,
  IMAGE_ADJUSTMENTS,
  IMAGE_CROP,
  IMAGE_FIT,
  IMAGE_SRC,
  IMAGE_TILE_SCALE,
  LAYOUT_GRIDS,
  LAYOUT_GRID_ROW_PREFIX,
  INSTANCE_ACTIVE_VARIANT_ID,
  INSTANCE_MAIN_COMPONENT_ID,
  MODE_OVERRIDES,
  PATH,
  POINTS,
  STROKES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  TRANSFORM_FLIP_HORIZONTAL,
  TRANSFORM_HEIGHT,
  TRANSFORM_ROTATION,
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
} from './keys';
import { IS_DEV } from '../utils/env';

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
      console.error('[sceneShadow] Skipping malformed node (missing sys:id or sys:type)', { id, type });
    }
    return null;
  }

  // Mutable dictionary form; narrowed back to NodeComponents at return.
  const components: { [K in keyof NodeComponents]?: NodeComponents[K] } =
    prev && touched ? { ...prev.components } : {};

  const prefixes = touched ?? new Set<keyof NodeComponents>(COMPONENT_PREFIXES);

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
    parentId: (yNode.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
    components: components as NodeComponents,
  };

  return node;
}

/** Read one component's POJO from its Y.Map keys into the passed slot. */
function assignComponent(
  components: { [K in keyof NodeComponents]?: NodeComponents[K] },
  yNode: Y.Map<unknown>,
  prefix: keyof NodeComponents,
): void {
  switch (prefix) {
    case 'transform': {
      const flipH = !!(yNode.get(TRANSFORM_FLIP_HORIZONTAL) as boolean | undefined);
      components.transform = {
        x: yNode.get(TRANSFORM_X) as number,
        y: yNode.get(TRANSFORM_Y) as number,
        width: yNode.get(TRANSFORM_WIDTH) as number,
        height: yNode.get(TRANSFORM_HEIGHT) as number,
        rotation: yNode.get(TRANSFORM_ROTATION) as number,
        ...(flipH ? { flipHorizontal: true } : {}),
      };
      return;
    }
    case 'appearance':
      components.appearance = {
        opacity: yNode.get(APPEARANCE_OPACITY) as number,
        visible: yNode.get(APPEARANCE_VISIBLE) as boolean,
        locked: yNode.get(APPEARANCE_LOCKED) as boolean,
        blendMode: yNode.get(APPEARANCE_BLEND_MODE) as AppearanceComponent['blendMode'],
      };
      return;
    case 'cornerRadius':
      if (yNode.has(CORNER_RADIUS)) {
        components.cornerRadius = {
          cornerRadius: yNode.get(CORNER_RADIUS) as CornerRadiusComponent['cornerRadius'],
        };
      } else {
        delete components.cornerRadius;
      }
      return;
    case 'cornerSmoothing':
      if (yNode.has(CORNER_SMOOTHING)) {
        components.cornerSmoothing = { cornerSmoothing: yNode.get(CORNER_SMOOTHING) as number };
      } else {
        delete components.cornerSmoothing;
      }
      return;
    case 'children':
      if (yNode.has(CHILDREN_CLIP)) {
        const clipContent = yNode.get(CHILDREN_CLIP) as boolean;
        const stored = yNode.get(CHILDREN_LAYOUT) as Partial<LayoutConfig> | null | undefined;
        // Backfill defaults for `widthSizing`/`heightSizing` so legacy persisted
        // docs (predating these required keys) don't surface as runtime
        // `undefined` despite the type contract.
        const layout: LayoutConfig | null = stored ? { ...DEFAULT_LAYOUT_CONFIG, ...stored } : null;
        components.children = { clipContent, layout };
      } else {
        delete components.children;
      }
      return;
    case 'layoutChild':
      if (yNode.has(LAYOUT_CHILD)) {
        components.layoutChild = yNode.get(LAYOUT_CHILD) as LayoutChildConfig;
      } else {
        delete components.layoutChild;
      }
      return;
    case 'constraints':
      if (yNode.has(CONSTRAINTS) || yNode.has(CONSTRAINTS_HORIZONTAL) || yNode.has(CONSTRAINTS_VERTICAL)) {
        const legacy = yNode.get(CONSTRAINTS);
        const baseline = legacy && typeof legacy === 'object' ? legacy as Partial<ConstraintsComponent> : {};
        components.constraints = {
          horizontal: (yNode.get(CONSTRAINTS_HORIZONTAL) as ConstraintsComponent['horizontal'] | undefined) ?? baseline.horizontal!,
          vertical: (yNode.get(CONSTRAINTS_VERTICAL) as ConstraintsComponent['vertical'] | undefined) ?? baseline.vertical!,
        };
      } else {
        delete components.constraints;
      }
      return;
    case 'layoutGrids':
      if (yNode.has(LAYOUT_GRIDS) || hasPrefixed(yNode, LAYOUT_GRID_ROW_PREFIX)) {
        components.layoutGrids = {
          grids: readKeyedRows(yNode, LAYOUT_GRIDS, LAYOUT_GRID_ROW_PREFIX, 'grids') as LayoutGridComponent['grids'],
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
          startArrowhead: (yNode.get(ARROWHEADS_START) as ArrowheadComponent['startArrowhead']) ?? 'none',
          endArrowhead: (yNode.get(ARROWHEADS_END) as ArrowheadComponent['endArrowhead']) ?? 'none',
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
          image.adjustments = yNode.get(IMAGE_ADJUSTMENTS) as ImageComponent['adjustments'];
        }
        if (yNode.has(IMAGE_CROP)) {
          image.cropTransform = yNode.get(IMAGE_CROP) as ImageComponent['cropTransform'];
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
    case 'exportSettings':
      if (yNode.has(EXPORT_SETTINGS) || hasPrefixed(yNode, EXPORT_SETTING_ROW_PREFIX)) {
        components.exportSettings = {
          settings: readKeyedRows(yNode, EXPORT_SETTINGS, EXPORT_SETTING_ROW_PREFIX) as ExportSettingsComponent['settings'],
        };
      } else {
        delete components.exportSettings;
      }
      return;
    case 'component':
      if (yNode.get(COMPONENT_IS_COMPONENT)) components.component = { isComponent: true };
      else delete components.component;
      return;
    case 'componentSet':
      if (yNode.has(COMPONENT_SET_DEFAULT_VARIANT_ID)) {
        components.componentSet = {
          defaultVariantId: yNode.get(COMPONENT_SET_DEFAULT_VARIANT_ID) as string,
        };
      } else {
        delete components.componentSet;
      }
      return;
    case 'instance':
      if (yNode.has(INSTANCE_MAIN_COMPONENT_ID)) {
        components.instance = {
          mainComponentId: yNode.get(INSTANCE_MAIN_COMPONENT_ID) as string,
          activeVariantId: yNode.get(INSTANCE_ACTIVE_VARIANT_ID) as string,
        };
      } else {
        delete components.instance;
      }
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
    case 'variableModeOverrides': {
      const overrides = readModeOverrides(yNode);
      if (overrides) components.variableModeOverrides = overrides;
      else delete components.variableModeOverrides;
      return;
    }
  }
}

function hasPrefixed(yNode: Y.Map<unknown>, prefix: string): boolean {
  for (const key of yNode.keys()) if (key.startsWith(prefix)) return true;
  return false;
}

function readKeyedRows(
  yNode: Y.Map<unknown>, carrier: string, prefix: string, objectField?: string,
): unknown[] {
  const stored = yNode.get(carrier);
  const legacy = Array.isArray(stored)
    ? stored
    : objectField && stored && typeof stored === 'object' && Array.isArray((stored as Record<string, unknown>)[objectField])
      ? (stored as Record<string, unknown>)[objectField] as unknown[]
      : [];
  const byId = new Map<string, { item: unknown; order: number }>();
  legacy.forEach((item, order) => byId.set(`legacy:${order}`, { item, order }));
  for (const [field, value] of yNode) {
    if (!field.startsWith(prefix)) continue;
    const id = decodeURIComponent(field.slice(prefix.length));
    const rec = value as { item?: unknown; order?: number; deleted?: true } | undefined;
    if (rec?.deleted) byId.delete(id);
    else if (rec && 'item' in rec) byId.set(id, { item: rec.item, order: rec.order ?? Number.MAX_SAFE_INTEGER });
  }
  const orderPrefix = `${carrier}:order:`;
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

/** Read the keyed definition map, with backward compatibility for the former
 * JSON-array carrier. Concurrent order ties are resolved by stable def id. */
function readComponentPropertyDefs(yNode: Y.Map<unknown>): ComponentPropertyDefsComponent {
  const stored = yNode.get(COMPONENT_PROPERTY_DEFS);
  const entries: Array<{ definition: ComponentPropertyDef; order: number }> = [];
  if (Array.isArray(stored)) {
    stored.forEach((definition, order) => entries.push({ definition: definition as ComponentPropertyDef, order }));
  } else if (stored instanceof Y.Map) {
    // Compatibility with the briefly-used nested keyed representation.
    stored.forEach((value) => {
      const rec = value as { definition?: ComponentPropertyDef; order?: number } | undefined;
      if (rec?.definition) entries.push({ definition: rec.definition, order: rec.order ?? Number.MAX_SAFE_INTEGER });
    });
  }
  const byId = new Map(entries.map((entry) => [entry.definition.id, entry]));
  for (const [field, value] of yNode) {
    if (!field.startsWith(COMPONENT_PROPERTY_DEF_PREFIX)) continue;
    const id = decodeURIComponent(field.slice(COMPONENT_PROPERTY_DEF_PREFIX.length));
    const rec = value as { definition?: ComponentPropertyDef; order?: number; deleted?: true } | undefined;
    if (rec?.deleted) byId.delete(id);
    else if (rec?.definition) byId.set(rec.definition.id, {
      definition: rec.definition,
      order: rec.order ?? Number.MAX_SAFE_INTEGER,
    });
  }
  const merged = [...byId.values()];
  merged.sort((a, b) => a.order - b.order || a.definition.id.localeCompare(b.definition.id));
  return { definitions: merged.map((entry) => entry.definition) };
}

function hasComponentPropertyDefs(yNode: Y.Map<unknown>): boolean {
  if (yNode.has(COMPONENT_PROPERTY_DEFS)) return true;
  for (const field of yNode.keys()) {
    if (field.startsWith(COMPONENT_PROPERTY_DEF_PREFIX)) return true;
  }
  return false;
}

function readFills(yNode: Y.Map<unknown>): FillComponent | undefined {
  const arr = yNode.get(FILLS) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { fills: readSortedByIndex(arr) as Fill[] };
}
function readStrokes(yNode: Y.Map<unknown>): StrokeComponent | undefined {
  const arr = yNode.get(STROKES) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { strokes: readSortedByIndex(arr) as Stroke[] };
}
function readEffects(yNode: Y.Map<unknown>): EffectsComponent | undefined {
  const arr = yNode.get(EFFECTS) as Y.Array<Y.Map<unknown>> | undefined;
  if (!arr) return undefined;
  return { effects: readSortedByIndex(arr) as Effect[] };
}

function readSortedByIndex(arr: Y.Array<Y.Map<unknown>>): unknown[] {
  // Single pass: map→sort→strip in place, avoiding two intermediate array
  // allocations on every fills/strokes/effects rebuild.
  const out: Array<Record<string, unknown>> = arr.map((yMap) => yMap.toJSON() as Record<string, unknown>);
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
    (yNode.get(TEXT_AUTO_RESIZE) as TextComponent['autoResize'] | undefined) ?? 'auto-both';
  const verticalAlign =
    (yNode.get(TEXT_VERTICAL_ALIGN) as TextComponent['verticalAlign'] | undefined) ?? 'top';
  const textTruncation =
    (yNode.get(TEXT_TRUNCATION) as TextComponent['textTruncation'] | undefined) ?? 'none';
  const maxLines = (yNode.get(TEXT_MAX_LINES) as number | null | undefined) ?? null;
  const leadingTrim =
    (yNode.get(TEXT_LEADING_TRIM) as TextComponent['leadingTrim'] | undefined) ?? 'none';
  const hangingPunctuation =
    (yNode.get(TEXT_HANGING_PUNCTUATION) as boolean | undefined) ?? false;
  const hangingList = (yNode.get(TEXT_HANGING_LIST) as boolean | undefined) ?? false;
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

function readValueSources(yNode: Y.Map<unknown>): ValueSourcesComponent | undefined {
  const yMap = yNode.get(VALUE_SOURCES) as Y.Map<ValueSource> | undefined;
  if (!yMap || yMap.size === 0) return undefined;
  const sources: Record<string, ValueSource> = {};
  yMap.forEach((value, key) => {
    sources[key] = value;
  });
  return { sources };
}

function readModeOverrides(yNode: Y.Map<unknown>): VariableModeOverridesComponent | undefined {
  const yMap = yNode.get(MODE_OVERRIDES) as Y.Map<string> | undefined;
  if (!yMap || yMap.size === 0) return undefined;
  const overrides: Record<string, string> = {};
  yMap.forEach((value, key) => {
    overrides[key] = value;
  });
  return { overrides };
}

/** 3 prefixed scalars (like `arrowheads:*`) — the component is present iff any is set. */
function readComponentPropertyRefs(yNode: Y.Map<unknown>): ComponentPropertyRefsComponent | undefined {
  const hasVisible = yNode.has(COMPONENT_PROPERTY_REF_VISIBLE);
  const hasCharacters = yNode.has(COMPONENT_PROPERTY_REF_CHARACTERS);
  const hasMain = yNode.has(COMPONENT_PROPERTY_REF_MAIN_COMPONENT);
  if (!hasVisible && !hasCharacters && !hasMain) return undefined;
  const refs: ComponentPropertyRefsComponent = {};
  if (hasVisible) refs.visible = yNode.get(COMPONENT_PROPERTY_REF_VISIBLE) as string;
  if (hasCharacters) refs.characters = yNode.get(COMPONENT_PROPERTY_REF_CHARACTERS) as string;
  if (hasMain) refs.mainComponent = yNode.get(COMPONENT_PROPERTY_REF_MAIN_COMPONENT) as string;
  return refs;
}

/** Nested `Y.Map<defId, value>` (mirrors `readModeOverrides`). */
function readComponentProperties(yNode: Y.Map<unknown>): ComponentPropertiesComponent | undefined {
  const yMap = yNode.get(COMPONENT_PROPERTIES) as Y.Map<string | boolean> | undefined;
  if (!yMap || yMap.size === 0) return undefined;
  const values: Record<string, string | boolean> = {};
  yMap.forEach((value, key) => {
    values[key] = value;
  });
  return { values };
}
