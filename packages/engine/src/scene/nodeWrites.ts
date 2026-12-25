/**
 * Node WRITE path: the write-mirror of `shadow.ts`'s read path. Pure functions
 * that serialize a `BaseNode` / component partial into its Y.Map keys.
 *
 * `buildNodeYMap` (detached shell, primitive fields only) and
 * `populateNestedYTypes` (nested Y types with diff-style read-before-write) are
 * a PAIR; Yjs construction correctness depends on their ordering: the shell is
 * built and attached to the doc via `yNodes.set(...)` FIRST, then the nested
 * types are populated so their `Y.XmlFragment` / `Y.Map` reads happen on an
 * integrated node (a read on a detached Y type warns "Invalid access").
 */

import * as Y from 'yjs';
import type {
  EndpointComponent,
  BaseNode,
  ChildrenComponent,
  ComponentPropertiesComponent,
  ComponentPropertyDefsComponent,
  ComponentPropertyRefsComponent,
  ConstraintsComponent,
  ExportSettingsComponent,
  ImageComponent,
  LayoutGridComponent,
  NodeComponents,
  NodeType,
  OptionalComponentKey,
  PathComponent,
  PointsComponent,
  TextComponent,
  ValueSource,
  ValueSourcesComponent,
  TokenThemeOverridesComponent,
} from '../nodes/types';
import type { AddNodeOptions, UpdateComponentOptions } from './SceneGraphLike';
import type { RadialShapeComponent } from '../nodes/radialShape';
import {
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  type BehaviorComponent,
} from '../nodes/behavior';
import {
  clearBehaviorRows,
  writeBehaviorRows,
  writeInitialBehaviorRows,
} from './behaviorRows';
import {
  repairPrototypeComponent,
  validatePrototypeComponent,
  type PrototypeComponent,
} from '../nodes/prototype';
import { normalizeTransformForWrite } from '../nodes/normalizeTransformForWrite';
import { textFragmentToPmJson } from '../nodes/text/textDocFragment';
import { deepClone } from '../utils/clone';
import { reanchorTextFillSources } from './textFillSourceHydration';
import {
  createTextBodyCarrier,
  nodeMapTextBody,
  nodeTextBodyCarrier,
  replaceTextBodyContent,
  textBodyStoreFor,
  type TextBodyCarrier,
} from './textBodyStore';
import {
  deleteInstanceOverrideProperties,
  writeInitialInstanceOverrideProperties,
  writeInstanceOverrideProperties,
} from './instanceOverrideRecords';
import { persistedValueSourceKey } from './valueSourceRangeKeys';
import { writeTextRangeAnchors } from './textRangeAnchorStorage';
import { shallowEqual } from '../utils/equality';
import { writeArrayCollection } from './collectionItems';
import { decodeCanonicalConstraints } from './constraintsSchema';
import { decodeCanonicalRadialShape } from './radialShapeSchema';
import {
  decodeCanonicalSkew,
  decodeCanonicalTransformBasis,
  type TransformBasis,
} from './transformBasisSchema';
import { writeHierarchyPlacement } from './hierarchyPlacement';
import { IS_DEV } from '../utils/env';
import { decodeCornerRadius } from './cornerRadiusSchema';
import {
  writeInitialKeyedRows,
  writeKeyedRows,
  writeComponentPropertyDefs,
  deletePrefixed,
} from './keyedRows';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  ENDPOINTS_END,
  ENDPOINTS_START,
  CHILDREN_CLIP,
  CHILDREN_FLEX_LAYOUT,
  COMPONENT_LAYER_ID,
  COMPONENT_PROPERTIES,
  COMPONENT_PROPERTY_DEFS_PRESENT,
  COMPONENT_PROPERTY_DEF_ORDER_PREFIX,
  COMPONENT_PROPERTY_DEF_PREFIX,
  COMPONENT_PROPERTY_REF_CHARACTERS,
  COMPONENT_PROPERTY_REF_MAIN_COMPONENT,
  COMPONENT_PROPERTY_REF_VISIBLE,
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  COMPONENT_SET_VARIANT_AXES,
  COMPONENT_VARIANT_COORDINATES,
  CONSTRAINTS_HORIZONTAL,
  CONSTRAINTS_PRESENT,
  CONSTRAINTS_VERTICAL,
  CORNER_RADIUS,
  CORNER_SMOOTHING,
  EFFECTS,
  EXPORT_SETTINGS_PRESENT,
  EXPORT_SETTING_ORDER_PREFIX,
  EXPORT_SETTING_ROW_PREFIX,
  FILLS,
  IMAGE_ADJUSTMENTS,
  IMAGE_CROP,
  IMAGE_FIT,
  IMAGE_SRC,
  IMAGE_TILE_SCALE,
  INSTANCE_VARIANT_ID,
  INSTANCE_INTERACTIVE_VARIANTS,
  INSTANCE_COMPONENT_SET_ID,
  LAYOUT_CHILD,
  LAYOUT_GRIDS_PRESENT,
  LAYOUT_GRID_ORDER_PREFIX,
  LAYOUT_GRID_ROW_PREFIX,
  TOKEN_THEME_OVERRIDES,
  PATH,
  PROTOTYPE,
  POINTS,
  RADIAL_SHAPE_INNER_RATIO,
  RADIAL_SHAPE_POINT_COUNT,
  STROKES,
  SYS_ID,
  SYS_NAME,
  SYS_TYPE,
  SYS_VERSION,
  TEXT_AUTO_RESIZE,
  TEXT_BODY,
  TEXT_DOC,
  TEXT_HANGING_LIST,
  TEXT_HANGING_PUNCTUATION,
  TEXT_LEADING_TRIM,
  TEXT_MAX_LINES,
  TEXT_TRUNCATION,
  TEXT_VERTICAL_ALIGN,
  TRANSFORM_BASIS,
  TRANSFORM_FLIP_HORIZONTAL,
  TRANSFORM_HEIGHT,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
  VALUE_SOURCES,
  VALUE_SOURCES_RANGE_ANCHOR_PREFIX,
} from './keys';

/**
 * Phase 1: build the Y.Map shell with all primitive fields. `sysIndex` is the
 * fractional index the caller already allocated (via the batch-sibling
 * allocator). It's passed in rather than computed here so this stays a pure
 * function of its inputs. Does NOT call any diff-style read-before-write
 * helpers. Those require the yNode to be attached to a Y.Doc first to avoid
 * Yjs "Invalid access" warnings. Returns the detached Y.Map ready to be
 * inserted into yNodes.
 */
export function buildNodeYMap(
  node: BaseNode,
  parentId: string | null,
  sysIndex: string,
  options?: AddNodeOptions,
): Y.Map<unknown> {
  const yNode = new Y.Map<unknown>();
  yNode.set(SYS_ID, node.id);
  yNode.set(SYS_TYPE, node.type);
  yNode.set(SYS_NAME, node.name);
  writeHierarchyPlacement(yNode, parentId, sysIndex);
  yNode.set(SYS_VERSION, 1);
  writeTransform(yNode, node.type, node.components.transform, options);
  writeAppearance(yNode, node.components.appearance);
  if (node.components.cornerRadius) {
    yNode.set(
      CORNER_RADIUS,
      decodeCornerRadius(node.components.cornerRadius.cornerRadius),
    );
  }
  if (node.components.cornerSmoothing) {
    yNode.set(
      CORNER_SMOOTHING,
      node.components.cornerSmoothing.cornerSmoothing,
    );
  }
  if (node.components.children) {
    yNode.set(CHILDREN_CLIP, node.components.children.clipContent ?? false);
    if (node.components.children.flexLayout) {
      yNode.set(
        CHILDREN_FLEX_LAYOUT,
        deepClone(node.components.children.flexLayout),
      );
    }
  }
  if (node.components.layoutChild) {
    yNode.set(LAYOUT_CHILD, deepClone(node.components.layoutChild));
  }
  if (node.components.constraints) {
    yNode.set(CONSTRAINTS_PRESENT, true);
    yNode.set(CONSTRAINTS_HORIZONTAL, node.components.constraints.horizontal);
    yNode.set(CONSTRAINTS_VERTICAL, node.components.constraints.vertical);
  }
  if (node.components.layoutGrids) {
    writeInitialKeyedRows(
      yNode,
      LAYOUT_GRIDS_PRESENT,
      LAYOUT_GRID_ROW_PREFIX,
      node.components.layoutGrids.grids,
    );
  }
  if (node.components.image) writeImage(yNode, node.components.image);
  if (node.components.points)
    yNode.set(POINTS, deepClone(node.components.points.points));
  if (node.components.endpoints)
    writeEndpoints(yNode, node.components.endpoints);
  if (node.components.path) yNode.set(PATH, deepClone(node.components.path));
  if (node.components.radialShape) {
    yNode.set(RADIAL_SHAPE_POINT_COUNT, node.components.radialShape.pointCount);
    if (node.components.radialShape.innerRatio !== undefined) {
      yNode.set(
        RADIAL_SHAPE_INNER_RATIO,
        node.components.radialShape.innerRatio,
      );
    }
  }
  if (node.components.exportSettings) {
    writeInitialKeyedRows(
      yNode,
      EXPORT_SETTINGS_PRESENT,
      EXPORT_SETTING_ROW_PREFIX,
      node.components.exportSettings.settings,
    );
  }
  if (node.components.behavior) {
    const { entries } = node.components.behavior;
    assertBehaviorEntryCount(entries);
    // An empty list is an absent component: nothing is written.
    if (entries.length > 0) writeInitialBehaviorRows(yNode, entries);
  }
  if (node.components.prototype) {
    writePrototype(yNode, node.components.prototype);
  }
  if (node.components.componentSet) {
    yNode.set(
      COMPONENT_SET_DEFAULT_VARIANT_ID,
      node.components.componentSet.defaultVariantId,
    );
    yNode.set(
      COMPONENT_SET_VARIANT_AXES,
      deepClone(node.components.componentSet.variantAxes),
    );
  }
  if (node.components.componentVariant) {
    yNode.set(
      COMPONENT_VARIANT_COORDINATES,
      deepClone(node.components.componentVariant.coordinates),
    );
  }
  if (node.components.componentLayer)
    yNode.set(COMPONENT_LAYER_ID, node.components.componentLayer.id);
  if (node.components.instance) {
    yNode.set(
      INSTANCE_COMPONENT_SET_ID,
      node.components.instance.componentSetId,
    );
    yNode.set(INSTANCE_VARIANT_ID, node.components.instance.variantId);
    if (node.components.instance.interactiveVariants !== undefined)
      yNode.set(
        INSTANCE_INTERACTIVE_VARIANTS,
        node.components.instance.interactiveVariants,
      );
  }
  if (node.components.instanceOverrides) {
    writeInitialInstanceOverrideProperties(
      yNode,
      node.components.instanceOverrides.properties,
    );
  }
  if (node.components.componentPropertyRefs) {
    writeComponentPropertyRefs(yNode, node.components.componentPropertyRefs);
  }
  // writeArrayCollection pushes into a fresh Y.Array without reading: safe
  // to call on a detached yNode, but kept here with the other collection
  // writers for consistency.
  if (node.components.fills)
    writeArrayCollection(yNode, FILLS, node.components.fills.fills, 'ordinal');
  if (node.components.strokes)
    writeArrayCollection(
      yNode,
      STROKES,
      node.components.strokes.strokes,
      'ordinal',
    );
  if (node.components.effects)
    writeArrayCollection(
      yNode,
      EFFECTS,
      node.components.effects.effects,
      'ordinal',
    );
  return yNode;
}

/**
 * Phase 2: write nested Y types that use diff-style read-before-write logic.
 * Must be called AFTER yNode has been attached via `yNodes.set(id, yNode)`
 * so that the nested Y.XmlFragment / Y.Map types are integrated into the
 * document before any read (toArray / keys / get) occurs.
 */
export function populateNestedYTypes(
  yNode: Y.Map<unknown>,
  node: BaseNode,
  textBody?: TextBodyCarrier,
): void {
  if (node.components.text) writeText(yNode, node.components.text, textBody);
  if (node.components.valueSources) {
    const text = node.components.text;
    const live = nodeMapTextBody(yNode);
    // Preserved body history already uses the source ranges' CRDT identities.
    writeValueSources(
      yNode,
      text && live && textBody === undefined
        ? {
            sources: reanchorTextFillSources(
              text.doc,
              live,
              node.components.valueSources.sources,
            ),
          }
        : node.components.valueSources,
    );
  }
  if (node.components.themeOverrides)
    writeModeOverrides(yNode, node.components.themeOverrides);
  if (node.components.componentPropertyDefs) {
    writeComponentPropertyDefs(yNode, node.components.componentPropertyDefs);
  }
  if (node.components.componentProperties)
    writeComponentProperties(yNode, node.components.componentProperties);
}

function writeTransform(
  yNode: Y.Map<unknown>,
  type: NodeType,
  t: NodeComponents['transform'],
  options?: AddNodeOptions,
): void {
  const r = transformForWrite(t, type, options);
  yNode.set(TRANSFORM_X, r.x);
  yNode.set(TRANSFORM_Y, r.y);
  yNode.set(TRANSFORM_WIDTH, r.width);
  yNode.set(TRANSFORM_HEIGHT, r.height);
  yNode.set(TRANSFORM_BASIS, {
    rotation: r.rotation,
    skew: r.skew ?? 0,
  } satisfies TransformBasis);
  yNode.set(TRANSFORM_FLIP_HORIZONTAL, r.flipHorizontal ?? false);
}

function writeAppearance(
  yNode: Y.Map<unknown>,
  a: NodeComponents['appearance'],
): void {
  yNode.set(APPEARANCE_OPACITY, a.opacity);
  yNode.set(APPEARANCE_VISIBLE, a.visible);
  yNode.set(APPEARANCE_LOCKED, a.locked);
  yNode.set(APPEARANCE_BLEND_MODE, a.blendMode);
}

export function writeComponentPartial<K extends keyof NodeComponents>(
  yNode: Y.Map<unknown>,
  key: K,
  partial: Partial<NonNullable<NodeComponents[K]>>,
  options?: UpdateComponentOptions,
): void {
  switch (key) {
    case 'transform':
      writeTransformPartial(
        yNode,
        partial as Partial<NodeComponents['transform']>,
        options,
      );
      return;
    case 'appearance':
      writeAppearancePartial(
        yNode,
        partial as Partial<NodeComponents['appearance']>,
      );
      return;
    case 'cornerRadius': {
      const p = partial as Partial<NonNullable<NodeComponents['cornerRadius']>>;
      if (p.cornerRadius !== undefined)
        yNode.set(CORNER_RADIUS, decodeCornerRadius(p.cornerRadius));
      return;
    }
    case 'cornerSmoothing': {
      const p = partial as Partial<
        NonNullable<NodeComponents['cornerSmoothing']>
      >;
      if (p.cornerSmoothing !== undefined)
        yNode.set(CORNER_SMOOTHING, p.cornerSmoothing);
      return;
    }
    case 'children': {
      const p = partial as Partial<ChildrenComponent>;
      if (p.clipContent !== undefined) yNode.set(CHILDREN_CLIP, p.clipContent);
      if (p.flexLayout !== undefined) {
        if (p.flexLayout === null) yNode.delete(CHILDREN_FLEX_LAYOUT);
        else yNode.set(CHILDREN_FLEX_LAYOUT, deepClone(p.flexLayout));
      }
      return;
    }
    case 'layoutChild': {
      const current = yNode.get(LAYOUT_CHILD) as
        NonNullable<NodeComponents['layoutChild']> | undefined;
      yNode.set(LAYOUT_CHILD, deepClone({ ...current, ...partial }));
      return;
    }
    case 'constraints': {
      writeConstraints(yNode, partial as Partial<ConstraintsComponent>);
      return;
    }
    case 'layoutGrids': {
      const p = partial as Partial<LayoutGridComponent>;
      if (p.grids !== undefined) {
        writeKeyedRows(
          yNode,
          LAYOUT_GRIDS_PRESENT,
          LAYOUT_GRID_ROW_PREFIX,
          LAYOUT_GRID_ORDER_PREFIX,
          p.grids,
        );
      }
      return;
    }
    case 'text': {
      writeTextPartial(yNode, partial as Partial<TextComponent>);
      return;
    }
    case 'image': {
      const p = partial as Partial<ImageComponent>;
      if (p.src !== undefined) yNode.set(IMAGE_SRC, p.src);
      if (p.fit !== undefined) yNode.set(IMAGE_FIT, p.fit);
      // Optional tone / crop / tile fields: keyed on PRESENCE, not value;
      // a present-but-`undefined` field CLEARS (mirrors `writeImage`'s
      // delete-when-absent), while a field ABSENT from the partial is left
      // untouched. A single-field update like `{ fit }` therefore must never
      // wipe the sibling sub-fields, yet `{ adjustments: undefined }` can unset.
      if ('adjustments' in p) {
        if (p.adjustments !== undefined)
          yNode.set(IMAGE_ADJUSTMENTS, deepClone(p.adjustments));
        else yNode.delete(IMAGE_ADJUSTMENTS);
      }
      if ('cropTransform' in p) {
        if (p.cropTransform !== undefined)
          yNode.set(IMAGE_CROP, [...p.cropTransform]);
        else yNode.delete(IMAGE_CROP);
      }
      if ('tileScale' in p) {
        if (p.tileScale !== undefined) yNode.set(IMAGE_TILE_SCALE, p.tileScale);
        else yNode.delete(IMAGE_TILE_SCALE);
      }
      return;
    }
    case 'points': {
      const p = partial as Partial<PointsComponent>;
      if (p.points !== undefined) yNode.set(POINTS, deepClone(p.points));
      return;
    }
    case 'endpoints': {
      const p = partial as Partial<EndpointComponent>;
      if (p.start !== undefined) yNode.set(ENDPOINTS_START, p.start);
      if (p.end !== undefined) yNode.set(ENDPOINTS_END, p.end);
      return;
    }
    case 'path': {
      const p = partial as Partial<PathComponent>;
      // Path is stored as a single JSON blob; merge partial into current value.
      const cur = (yNode.get(PATH) as PathComponent | undefined) ?? {
        subPaths: [],
        fillRule: 'nonzero' as const,
      };
      yNode.set(PATH, deepClone({ ...cur, ...p }));
      return;
    }
    case 'radialShape': {
      writeRadialShape(yNode, partial as Partial<RadialShapeComponent>);
      return;
    }
    case 'exportSettings': {
      const p = partial as Partial<ExportSettingsComponent>;
      if (p.settings !== undefined) {
        writeKeyedRows(
          yNode,
          EXPORT_SETTINGS_PRESENT,
          EXPORT_SETTING_ROW_PREFIX,
          EXPORT_SETTING_ORDER_PREFIX,
          p.settings,
        );
      }
      return;
    }
    case 'behavior': {
      const p = partial as Partial<BehaviorComponent>;
      if (p.entries === undefined) return;
      // The count is checked here and every entry by the row writer, both
      // before the first Yjs write, so a refused list leaves the node as it was.
      assertBehaviorEntryCount(p.entries);
      if (p.entries.length === 0) clearBehaviorRows(yNode);
      else writeBehaviorRows(yNode, p.entries);
      return;
    }
    case 'prototype': {
      // Fields merge over what is stored; `flowStart: undefined` removes it.
      const current = validatePrototypeComponent(yNode.get(PROTOTYPE)) ?? {
        interactions: [],
      };
      writePrototype(yNode, {
        ...current,
        ...(partial as Partial<PrototypeComponent>),
      });
      return;
    }
    case 'componentSet': {
      const p = partial as Partial<NonNullable<NodeComponents['componentSet']>>;
      if (p.defaultVariantId !== undefined)
        yNode.set(COMPONENT_SET_DEFAULT_VARIANT_ID, p.defaultVariantId);
      if (p.variantAxes !== undefined)
        yNode.set(COMPONENT_SET_VARIANT_AXES, deepClone(p.variantAxes));
      return;
    }
    case 'componentVariant': {
      const p = partial as Partial<
        NonNullable<NodeComponents['componentVariant']>
      >;
      if (p.coordinates !== undefined)
        yNode.set(COMPONENT_VARIANT_COORDINATES, deepClone(p.coordinates));
      return;
    }
    case 'componentLayer': {
      const p = partial as Partial<
        NonNullable<NodeComponents['componentLayer']>
      >;
      if (p.id !== undefined) yNode.set(COMPONENT_LAYER_ID, p.id);
      return;
    }
    case 'instance': {
      const p = partial as Partial<NonNullable<NodeComponents['instance']>>;
      if (p.componentSetId !== undefined)
        yNode.set(INSTANCE_COMPONENT_SET_ID, p.componentSetId);
      if (p.variantId !== undefined)
        yNode.set(INSTANCE_VARIANT_ID, p.variantId);
      if (p.interactiveVariants !== undefined)
        yNode.set(INSTANCE_INTERACTIVE_VARIANTS, p.interactiveVariants);
      return;
    }
    case 'instanceOverrides': {
      const p = partial as Partial<
        NonNullable<NodeComponents['instanceOverrides']>
      >;
      if (p.properties !== undefined)
        writeInstanceOverrideProperties(yNode, p.properties);
      return;
    }
    case 'componentPropertyDefs': {
      writeComponentPropertyDefs(
        yNode,
        partial as Partial<ComponentPropertyDefsComponent>,
      );
      return;
    }
    case 'componentPropertyRefs': {
      // Per-scalar set (like `endpoints`): each field is an individual key.
      writeComponentPropertyRefs(
        yNode,
        partial as Partial<ComponentPropertyRefsComponent>,
      );
      return;
    }
    case 'componentProperties':
      writeComponentProperties(
        yNode,
        partial as Partial<ComponentPropertiesComponent>,
      );
      return;
    case 'fills':
    case 'strokes':
    case 'effects':
      // Array collections cannot be patch-updated via generic
      // `updateComponent`: Y.Array needs individual element edits to
      // preserve CRDT semantics (concurrent peer edits must not be
      // clobbered by wipe-and-refill). Callers MUST use the dedicated
      // methods `updateCollectionItem` / `insertCollectionItem` /
      // `removeCollectionItem` instead. We log a dev-only warning here
      // so accidental calls surface loudly.
      if (IS_DEV) {
        console.warn(
          `[SceneGraph] updateComponent('${key}', ...) is a no-op. Use updateCollectionItem/insertCollectionItem/removeCollectionItem.`,
        );
      }
      return;
    case 'valueSources':
      writeValueSources(yNode, partial as Partial<ValueSourcesComponent>);
      return;
    case 'themeOverrides':
      writeModeOverrides(
        yNode,
        partial as Partial<TokenThemeOverridesComponent>,
      );
      return;
    default: {
      // Exhaustive via the `never` type of `key`; the custom message carries
      // the node id so production logs point at the offending write target.
      const _exhaustive: never = key;
      const nodeId = yNode.get(SYS_ID);
      throw new Error(
        `writeComponentPartial: unhandled component key '${String(_exhaustive)}' on node '${String(nodeId)}'`,
      );
    }
  }
}

/**
 * The whole component as ONE value. Only a canonical component is written —
 * anything `repairPrototypeComponent` would change is refused before the
 * first Yjs write — and an empty one is stored as absent.
 */
function writePrototype(
  yNode: Y.Map<unknown>,
  component: PrototypeComponent,
): void {
  const { component: canonical, repairs } = repairPrototypeComponent(component);
  if (repairs.length > 0) {
    const first = repairs[0]!;
    throw new Error(
      `prototype: ${first.field}${first.index === undefined ? '' : `[${first.index}]`}: ${first.message}`,
    );
  }
  if (canonical === null) yNode.delete(PROTOTYPE);
  else yNode.set(PROTOTYPE, canonical);
}

/**
 * The per-node entry cap belongs to the component writer (the row helpers
 * validate entries and ids, not the count).
 */
function assertBehaviorEntryCount(entries: unknown): void {
  if (!Array.isArray(entries)) {
    throw new Error('behavior: entries must be an array');
  }
  if (entries.length > MAX_BEHAVIOR_ENTRIES_PER_NODE) {
    throw new Error(
      `behavior: too many entries (${entries.length} > ${MAX_BEHAVIOR_ENTRIES_PER_NODE})`,
    );
  }
}

function writeTransformPartial(
  yNode: Y.Map<unknown>,
  p: Partial<NodeComponents['transform']>,
  options?: UpdateComponentOptions,
): void {
  const type = yNode.get(SYS_TYPE) as NodeType;
  const r = transformForWrite(p, type, options);
  const changesBasis = r.rotation !== undefined || 'skew' in p;
  const nextBasis = changesBasis
    ? decodeCanonicalTransformBasis({
        ...decodeCanonicalTransformBasis(yNode.get(TRANSFORM_BASIS)),
        ...(r.rotation === undefined ? {} : { rotation: r.rotation }),
        ...(!('skew' in p) ? {} : { skew: r.skew ?? 0 }),
      })
    : undefined;
  if (r.x !== undefined) yNode.set(TRANSFORM_X, r.x);
  if (r.y !== undefined) yNode.set(TRANSFORM_Y, r.y);
  if (r.width !== undefined) yNode.set(TRANSFORM_WIDTH, r.width);
  if (r.height !== undefined) yNode.set(TRANSFORM_HEIGHT, r.height);
  if (nextBasis !== undefined) yNode.set(TRANSFORM_BASIS, nextBasis);
  if ('flipHorizontal' in p)
    yNode.set(TRANSFORM_FLIP_HORIZONTAL, r.flipHorizontal ?? false);
}

function transformForWrite<T extends Partial<NodeComponents['transform']>>(
  transform: T,
  type: NodeType,
  options?: AddNodeOptions | UpdateComponentOptions,
): T {
  const normalized = normalizeTransformForWrite(type, transform);
  if (
    options &&
    'preserveFractionalTransform' in options &&
    options.preserveFractionalTransform
  ) {
    normalized.x = transform.x;
    normalized.y = transform.y;
    normalized.width = transform.width;
    normalized.height = transform.height;
  } else if (
    options &&
    'preserveFractionalPosition' in options &&
    options.preserveFractionalPosition
  ) {
    normalized.x = transform.x;
    normalized.y = transform.y;
  }
  // Both write paths funnel through here, the full-node write and the partial
  // update, so this is the one place that keeps a singular skew out of the
  // document. Validate the NORMALIZED value, since that is what gets stored.
  decodeCanonicalSkew(normalized.skew);
  return normalized;
}

function writeAppearancePartial(
  yNode: Y.Map<unknown>,
  p: Partial<NodeComponents['appearance']>,
): void {
  if (p.opacity !== undefined) yNode.set(APPEARANCE_OPACITY, p.opacity);
  if (p.visible !== undefined) yNode.set(APPEARANCE_VISIBLE, p.visible);
  if (p.locked !== undefined) yNode.set(APPEARANCE_LOCKED, p.locked);
  if (p.blendMode !== undefined) yNode.set(APPEARANCE_BLEND_MODE, p.blendMode);
}

export function clearComponent(
  yNode: Y.Map<unknown>,
  key: OptionalComponentKey,
): void {
  switch (key) {
    case 'cornerRadius':
      yNode.delete(CORNER_RADIUS);
      return;
    case 'cornerSmoothing':
      yNode.delete(CORNER_SMOOTHING);
      return;
    case 'children':
      yNode.delete(CHILDREN_CLIP);
      yNode.delete(CHILDREN_FLEX_LAYOUT);
      return;
    case 'layoutChild':
      yNode.delete(LAYOUT_CHILD);
      return;
    case 'constraints':
      yNode.delete(CONSTRAINTS_PRESENT);
      yNode.delete(CONSTRAINTS_HORIZONTAL);
      yNode.delete(CONSTRAINTS_VERTICAL);
      return;
    case 'layoutGrids':
      yNode.delete(LAYOUT_GRIDS_PRESENT);
      deletePrefixed(yNode, LAYOUT_GRID_ROW_PREFIX);
      deletePrefixed(yNode, LAYOUT_GRID_ORDER_PREFIX);
      return;
    case 'text':
      yNode.delete(TEXT_AUTO_RESIZE);
      yNode.delete(TEXT_VERTICAL_ALIGN);
      yNode.delete(TEXT_TRUNCATION);
      yNode.delete(TEXT_MAX_LINES);
      yNode.delete(TEXT_LEADING_TRIM);
      yNode.delete(TEXT_HANGING_PUNCTUATION);
      yNode.delete(TEXT_HANGING_LIST);
      yNode.delete(TEXT_DOC);
      yNode.delete(TEXT_BODY);
      return;
    case 'image':
      yNode.delete(IMAGE_SRC);
      yNode.delete(IMAGE_FIT);
      yNode.delete(IMAGE_ADJUSTMENTS);
      yNode.delete(IMAGE_CROP);
      yNode.delete(IMAGE_TILE_SCALE);
      return;
    case 'points':
      yNode.delete(POINTS);
      return;
    case 'endpoints':
      yNode.delete(ENDPOINTS_START);
      yNode.delete(ENDPOINTS_END);
      return;
    case 'path':
      yNode.delete(PATH);
      return;
    case 'radialShape':
      yNode.delete(RADIAL_SHAPE_POINT_COUNT);
      yNode.delete(RADIAL_SHAPE_INNER_RATIO);
      return;
    case 'exportSettings':
      yNode.delete(EXPORT_SETTINGS_PRESENT);
      deletePrefixed(yNode, EXPORT_SETTING_ROW_PREFIX);
      deletePrefixed(yNode, EXPORT_SETTING_ORDER_PREFIX);
      return;
    case 'behavior':
      clearBehaviorRows(yNode);
      return;
    case 'prototype':
      yNode.delete(PROTOTYPE);
      return;
    case 'componentSet':
      yNode.delete(COMPONENT_SET_DEFAULT_VARIANT_ID);
      yNode.delete(COMPONENT_SET_VARIANT_AXES);
      return;
    case 'componentVariant':
      yNode.delete(COMPONENT_VARIANT_COORDINATES);
      return;
    case 'componentLayer':
      yNode.delete(COMPONENT_LAYER_ID);
      return;
    case 'instance':
      yNode.delete(INSTANCE_COMPONENT_SET_ID);
      yNode.delete(INSTANCE_VARIANT_ID);
      yNode.delete(INSTANCE_INTERACTIVE_VARIANTS);
      return;
    case 'instanceOverrides':
      deleteInstanceOverrideProperties(yNode);
      return;
    case 'componentPropertyDefs':
      yNode.delete(COMPONENT_PROPERTY_DEFS_PRESENT);
      for (const field of yNode.keys()) {
        if (
          field.startsWith(COMPONENT_PROPERTY_DEF_PREFIX) ||
          field.startsWith(COMPONENT_PROPERTY_DEF_ORDER_PREFIX)
        )
          yNode.delete(field);
      }
      return;
    case 'componentPropertyRefs':
      yNode.delete(COMPONENT_PROPERTY_REF_VISIBLE);
      yNode.delete(COMPONENT_PROPERTY_REF_CHARACTERS);
      yNode.delete(COMPONENT_PROPERTY_REF_MAIN_COMPONENT);
      return;
    case 'componentProperties':
      yNode.delete(COMPONENT_PROPERTIES);
      return;
    case 'fills':
      yNode.delete(FILLS);
      return;
    case 'strokes':
      yNode.delete(STROKES);
      return;
    case 'effects':
      yNode.delete(EFFECTS);
      return;
    case 'valueSources':
      yNode.delete(VALUE_SOURCES);
      deletePrefixed(yNode, VALUE_SOURCES_RANGE_ANCHOR_PREFIX);
      return;
    case 'themeOverrides':
      yNode.delete(TOKEN_THEME_OVERRIDES);
      return;
    default: {
      const _exhaustive: never = key;
      const nodeId = yNode.get(SYS_ID);
      throw new Error(
        `clearComponent: unhandled component key '${String(_exhaustive)}' on node '${String(nodeId)}'`,
      );
    }
  }
}

function writeText(
  yNode: Y.Map<unknown>,
  t: TextComponent,
  body?: TextBodyCarrier,
): void {
  yNode.set(TEXT_AUTO_RESIZE, t.autoResize);
  yNode.set(TEXT_VERTICAL_ALIGN, t.verticalAlign);
  yNode.set(TEXT_TRUNCATION, t.textTruncation);
  yNode.set(TEXT_MAX_LINES, t.maxLines);
  yNode.set(TEXT_LEADING_TRIM, t.leadingTrim);
  yNode.set(TEXT_HANGING_PUNCTUATION, t.hangingPunctuation);
  yNode.set(TEXT_HANGING_LIST, t.hangingList);

  // The incoming `t.doc` is a fragment in some other document (a temp doc
  // the factory made, a clone, another node's body). The node gets a body
  // document of its own holding the same content (`textBodyStore.ts`).
  // A transfer provides the existing history so its relative anchors survive.
  yNode.delete(TEXT_DOC);
  yNode.set(
    TEXT_BODY,
    body ??
      createTextBodyCarrier(textFragmentToPmJson(t.doc), yNode.doc?.clientID),
  );
}

function writeTextPartial(
  yNode: Y.Map<unknown>,
  p: Partial<TextComponent>,
): void {
  // Container-level fields support partial update: the editor-side mutates
  // the doc via PM transactions, not via writeTextPartial, so `doc` is not
  // partial-updated here.
  if (p.autoResize !== undefined) yNode.set(TEXT_AUTO_RESIZE, p.autoResize);
  if (p.verticalAlign !== undefined)
    yNode.set(TEXT_VERTICAL_ALIGN, p.verticalAlign);
  if (p.textTruncation !== undefined)
    yNode.set(TEXT_TRUNCATION, p.textTruncation);
  if (p.maxLines !== undefined) yNode.set(TEXT_MAX_LINES, p.maxLines);
  if (p.leadingTrim !== undefined) yNode.set(TEXT_LEADING_TRIM, p.leadingTrim);
  if (p.hangingPunctuation !== undefined)
    yNode.set(TEXT_HANGING_PUNCTUATION, p.hangingPunctuation);
  if (p.hangingList !== undefined) yNode.set(TEXT_HANGING_LIST, p.hangingList);
  // If `p.doc` is ever set (rare: would mean wholesale doc replacement, e.g.
  // paste-as-text), perform the same detached-fragment replacement:
  if (p.doc !== undefined) {
    const json = textFragmentToPmJson(p.doc);
    const carrier = nodeTextBodyCarrier(yNode);
    if (carrier && yNode.doc) {
      // Replace content in place: observers on the body keep firing.
      const store = textBodyStoreFor(yNode.doc);
      if (store.fragment(carrier) !== p.doc)
        store.edit(
          carrier,
          (existing) => replaceTextBodyContent(existing, json),
          null,
        );
    } else {
      // A legacy nested body is replaced by a body document (first write).
      yNode.delete(TEXT_DOC);
      yNode.set(TEXT_BODY, createTextBodyCarrier(json, yNode.doc?.clientID));
    }
  }
}

function writeImage(yNode: Y.Map<unknown>, i: ImageComponent): void {
  yNode.set(IMAGE_SRC, i.src);
  yNode.set(IMAGE_FIT, i.fit);
  // Optional tone / crop / tile fields: stored only when present so a plain
  // image keeps a minimal Y.Map (and the shadow rebuild leaves them undefined).
  if (i.adjustments !== undefined)
    yNode.set(IMAGE_ADJUSTMENTS, deepClone(i.adjustments));
  else yNode.delete(IMAGE_ADJUSTMENTS);
  if (i.cropTransform !== undefined)
    yNode.set(IMAGE_CROP, [...i.cropTransform]);
  else yNode.delete(IMAGE_CROP);
  if (i.tileScale !== undefined) yNode.set(IMAGE_TILE_SCALE, i.tileScale);
  else yNode.delete(IMAGE_TILE_SCALE);
}

function writeEndpoints(yNode: Y.Map<unknown>, a: EndpointComponent): void {
  yNode.set(ENDPOINTS_START, a.start);
  yNode.set(ENDPOINTS_END, a.end);
}

function writeValueSources(
  yNode: Y.Map<unknown>,
  b: Partial<ValueSourcesComponent>,
): void {
  if (!b.sources) return;
  let yMap = yNode.get(VALUE_SOURCES) as Y.Map<unknown> | undefined;
  if (!yMap) {
    yMap = new Y.Map<unknown>();
    yNode.set(VALUE_SOURCES, yMap);
  }
  // Ranged text keys persist `{ from, to, id }`; their anchors go to the
  // node's valueSources anchor table (see valueSourceRangeKeys.ts).
  const anchors = new Map<string, string>();
  const next = new Map<string, ValueSource>();
  for (const [k, v] of Object.entries(b.sources))
    next.set(persistedValueSourceKey(k, anchors), v);
  // Diff-based update: wipe-and-refill loses concurrent edits in yjs.
  for (const k of [...yMap.keys()]) {
    if (!next.has(k)) yMap.delete(k);
  }
  for (const [k, v] of next) {
    const cur = yMap.get(k);
    if (!shallowEqual(cur, v)) yMap.set(k, v);
  }
  writeTextRangeAnchors(yNode, VALUE_SOURCES_RANGE_ANCHOR_PREFIX, anchors);
}

function writeModeOverrides(
  yNode: Y.Map<unknown>,
  m: Partial<TokenThemeOverridesComponent>,
): void {
  if (!m.overrides) return;
  let yMap = yNode.get(TOKEN_THEME_OVERRIDES) as Y.Map<string> | undefined;
  if (!yMap) {
    yMap = new Y.Map<string>();
    yNode.set(TOKEN_THEME_OVERRIDES, yMap);
  }
  // Diff-based update: wipe-and-refill loses concurrent edits in yjs.
  const nextKeys = new Set(Object.keys(m.overrides));
  for (const k of [...yMap.keys()]) {
    if (!nextKeys.has(k)) yMap.delete(k);
  }
  for (const [k, v] of Object.entries(m.overrides)) {
    if (yMap.get(k) !== v) yMap.set(k, v);
  }
}

/** 3 prefixed scalars (like `writeEndpoints`): set only the fields present. */
function writeComponentPropertyRefs(
  yNode: Y.Map<unknown>,
  r: Partial<ComponentPropertyRefsComponent>,
): void {
  if (r.visible !== undefined)
    yNode.set(COMPONENT_PROPERTY_REF_VISIBLE, r.visible);
  if (r.characters !== undefined)
    yNode.set(COMPONENT_PROPERTY_REF_CHARACTERS, r.characters);
  if (r.mainComponent !== undefined)
    yNode.set(COMPONENT_PROPERTY_REF_MAIN_COMPONENT, r.mainComponent);
}

function writeConstraints(
  yNode: Y.Map<unknown>,
  c: Partial<ConstraintsComponent>,
): void {
  const horizontal = c.horizontal ?? yNode.get(CONSTRAINTS_HORIZONTAL);
  const vertical = c.vertical ?? yNode.get(CONSTRAINTS_VERTICAL);
  decodeCanonicalConstraints(horizontal, vertical);
  if (c.horizontal !== undefined)
    yNode.set(CONSTRAINTS_HORIZONTAL, c.horizontal);
  if (c.vertical !== undefined) yNode.set(CONSTRAINTS_VERTICAL, c.vertical);
  yNode.set(CONSTRAINTS_PRESENT, true);
}

function writeRadialShape(
  yNode: Y.Map<unknown>,
  c: Partial<RadialShapeComponent>,
): void {
  const pointCount = c.pointCount ?? yNode.get(RADIAL_SHAPE_POINT_COUNT);
  // `innerRatio` is a distinct field: present-in-patch means set/clear, absent
  // means leave the stored value untouched (mirrors the image optional fields).
  const innerRatio =
    'innerRatio' in c
      ? c.innerRatio
      : yNode.has(RADIAL_SHAPE_INNER_RATIO)
        ? yNode.get(RADIAL_SHAPE_INNER_RATIO)
        : undefined;
  // Validate the MERGED result against the persisted model: fail closed,
  // never store corrupt geometry.
  decodeCanonicalRadialShape(pointCount, innerRatio);
  if (c.pointCount !== undefined)
    yNode.set(RADIAL_SHAPE_POINT_COUNT, c.pointCount);
  if ('innerRatio' in c) {
    if (c.innerRatio !== undefined)
      yNode.set(RADIAL_SHAPE_INNER_RATIO, c.innerRatio);
    else yNode.delete(RADIAL_SHAPE_INNER_RATIO);
  }
}

/**
 * Nested `Y.Map<defId, value>`, mirrors `writeModeOverrides`'s CRDT-friendly
 * per-key write, but is ADDITIVE: unlike themeOverrides (which treats the
 * partial as the full desired set and deletes absent keys), this NEVER deletes
 * keys absent from the incoming partial. Each `setInstanceProperty` writes ONE
 * defId, so a second write on a different defId must not clobber the first.
 * That per-property merge is the whole reason this carrier is a Y.Map, not a
 * blob. Only writes changed keys to keep CRDT churn minimal. Individual
 * removal uses `removeComponentPropertyValue`, which
 * deletes from this same nested map in place.
 */
function writeComponentProperties(
  yNode: Y.Map<unknown>,
  c: Partial<ComponentPropertiesComponent>,
): void {
  if (!c.values) return;
  let yMap = yNode.get(COMPONENT_PROPERTIES) as
    Y.Map<string | boolean> | undefined;
  if (!yMap) {
    yMap = new Y.Map<string | boolean>();
    yNode.set(COMPONENT_PROPERTIES, yMap);
  }
  for (const [k, v] of Object.entries(c.values)) {
    if (yMap.get(k) !== v) yMap.set(k, v);
  }
}
