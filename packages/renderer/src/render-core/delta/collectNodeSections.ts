import type { SceneGraph } from '@repo/engine/scene';
import { cornersToTuple, expandCornerValue } from '@repo/shared';
import {
  getGeometryConfig,
  hasComponent,
  type ArrowheadComponent,
  type BaseNode,
  type ComponentPropertyDef,
  type ImageComponent,
  type NodeComponents,
  type PathComponent,
  type PointsComponent,
  type RadialShapeComponent,
  type SubPath,
} from '@repo/engine/nodes';
import { borderRegion, type RectCornerRadii } from '@repo/engine/geometry';
import type { Effect, Fill, Stroke } from '@repo/paint';
import { SECTION_BITS } from '../generated/deltaLayoutV2';
import {
  type FlatComponentProps,
  type FlatPropValue,
  type FlatTextDoc,
  type RadialWireData,
  type StrokeWireItem,
} from './encodeSections';
import { flattenTextDoc } from '../readback/flattenTextDoc';
import type { DeltaWireRegistry } from './deltaWireRegistry';

/** The variable sections present on one node, plus their sectionMask. */
export interface NodeSections {
  mask: number;
  fills?: readonly Fill[];
  strokes?: readonly StrokeWireItem[];
  effects?: readonly Effect[];
  points?: PointsComponent;
  arrowheads?: ArrowheadComponent;
  path?: PathComponent;
  radial?: RadialWireData;
  image?: ImageComponent;
  text?: FlatTextDoc;
  /** B.1a — instance `componentProperties` values OR a child's ref def-ids. */
  componentProps?: FlatComponentProps;
}

/**
 * Whether the node is inside the serializable v2 scene. Every NodeType now
 * maps to a wire kind (text became kind 10 in phase 5), so all nodes are
 * serializable. Kept as a single named predicate so the incremental path's
 * "left the serializable scene → REMOVE" branch reads intentionally rather
 * than inlining `true`; a future non-serializable kind only changes here.
 */
export function isSerializable(_node: BaseNode): boolean {
  return true;
}

/**
 * The CORE `_reserved` value for an instance's `variantId` (C.7). The
 * variant frame lives elsewhere in the tree (inside its componentSet) and is
 * emitted as its own record; this returns its interned u32 so the Rust mirror
 * can find that subtree and snapshot it.
 *
 * VISIT-ORDER INDEPENDENCE: the variant may be serialized AFTER the instance
 * (the componentSet subtree is visited in DFS order, which can land either
 * side of the instance). The forward-parent-reference contract already lets
 * the reader tolerate an id referenced before its own UPSERT, so interning
 * the variant HERE is safe — it assigns the same stable u32 the variant's own
 * record will carry. A missing or non-serializable variant (deleted, or under
 * a text ancestor) returns 0 → the reader paints nothing (no phantom intern of
 * a node that never gets a record).
 */
export function variantRef(
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  variantId: string,
): number {
  const node = graph.getNode(variantId);
  if (node === undefined || !isSerializable(node)) return 0;
  return registry.intern(variantId);
}

/**
 * Collect the node's wire sections (fixed order: fills, strokes, effects,
 * points, path, image, text, componentProps, radial — each present iff
 * non-empty/applicable) and their sectionMask.
 *
 * COMPONENT PROPS (B.1a): an INSTANCE serializes as bare CORE for its variant
 * snapshot PLUS a componentProps section carrying its `componentProperties`
 * VALUES (so the render walk can resolve per-instance overrides). A
 * NON-instance variant-child that binds `componentPropertyReferences`
 * additionally emits a componentProps section carrying its 3 ref def-ids. The
 * reader dispatches the two on `Kind::Instance`.
 */
export function sectionsOf(
  node: BaseNode,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
): NodeSections {
  const sections: NodeSections = { mask: 0 };
  const isInstance = node.components.instance !== undefined;
  const fills = node.components.fills?.fills;
  if (fills !== undefined && (isInstance || fills.length > 0)) {
    sections.fills = fills;
    sections.mask |= SECTION_BITS.fills;
  }
  const strokes = node.components.strokes?.strokes;
  if (strokes !== undefined && (isInstance || strokes.length > 0)) {
    sections.strokes = strokes.map((stroke) => ({
      stroke,
      borderContour: borderContourFor(node, stroke),
    }));
    sections.mask |= SECTION_BITS.strokes;
  }
  const effects = node.components.effects?.effects;
  if (effects !== undefined && (isInstance || effects.length > 0)) {
    sections.effects = effects;
    sections.mask |= SECTION_BITS.effects;
  }

  if (isInstance) {
    // Instance: bare CORE (variant snapshot) + a componentProps section carrying
    // its `componentPropertyReferences` PREFIX (CP-E — a NESTED instance binds
    // its `mainComponent` to an outer's INSTANCE_SWAP def; an outer instance has
    // none) FOLLOWED BY its `componentProperties` values.
    const props = node.components.componentProperties;
    const refs = node.components.componentPropertyRefs;
    const values = flattenInstanceComponentProps(
      node,
      props?.values ?? {},
      graph,
      registry,
    );
    const hasRefs =
      refs !== undefined &&
      (refs.visible !== undefined ||
        refs.characters !== undefined ||
        refs.mainComponent !== undefined);
    if (values.length > 0 || hasRefs) {
      sections.componentProps = {
        role: 'instance',
        visible:
          refs?.visible !== undefined
            ? registry.componentPropDefIdFor(refs.visible)
            : 0,
        characters:
          refs?.characters !== undefined
            ? registry.componentPropDefIdFor(refs.characters)
            : 0,
        mainComponent:
          refs?.mainComponent !== undefined
            ? registry.componentPropDefIdFor(refs.mainComponent)
            : 0,
        values,
      };
      sections.mask |= SECTION_BITS.componentProps;
    }
    return sections;
  }
  const points = node.components.points;
  if (points !== undefined && points.points.length > 0) {
    sections.points = points;
    sections.arrowheads = node.components.arrowheads;
    sections.mask |= SECTION_BITS.points;
  }
  const geometry = geometryWireSectionFor(node);
  if (geometry?.kind === 'path') {
    sections.path = geometry.path;
    sections.mask |= SECTION_BITS.path;
  } else if (geometry?.kind === 'radial') {
    sections.radial = geometry.radial;
    sections.mask |= SECTION_BITS.radial;
  }
  const image = node.components.image;
  if (image !== undefined) {
    sections.image = image;
    sections.mask |= SECTION_BITS.image;
  }
  const text = node.components.text;
  if (text !== undefined) {
    sections.text = flattenTextDoc(text, (family, weight, italic) =>
      registry.fontIdFor(family, weight, italic),
    );
    sections.mask |= SECTION_BITS.text;
  }
  // B.1a — a variant-child that binds its visibility / text / nested-instance to
  // a component property emits its `componentPropertyReferences` (interned
  // def-ids). Emitted iff at least one slot is bound (an all-unbound refs
  // component would just decode to `None`).
  const refs = node.components.componentPropertyRefs;
  if (
    refs !== undefined &&
    (refs.visible !== undefined ||
      refs.characters !== undefined ||
      refs.mainComponent !== undefined)
  ) {
    sections.componentProps = {
      role: 'refs',
      visible:
        refs.visible !== undefined
          ? registry.componentPropDefIdFor(refs.visible)
          : 0,
      characters:
        refs.characters !== undefined
          ? registry.componentPropDefIdFor(refs.characters)
          : 0,
      mainComponent:
        refs.mainComponent !== undefined
          ? registry.componentPropDefIdFor(refs.mainComponent)
          : 0,
    };
    sections.mask |= SECTION_BITS.componentProps;
  }
  return sections;
}

/**
 * The canonical node primitive owns its geometry section. This prevents stale
 * component data from crossing the renderer boundary as both PATH and RADIAL:
 * polygon/star own RADIAL, authored paths own PATH, and every other primitive
 * owns neither of these sections.
 */
function geometryWireSectionFor(
  node: BaseNode,
):
  | { kind: 'path'; path: PathComponent }
  | { kind: 'radial'; radial: RadialWireData }
  | undefined {
  switch (getGeometryConfig(node).primitive) {
    case 'path': {
      const path = node.components.path;
      return path !== undefined && path.subPaths.length > 0
        ? { kind: 'path', path }
        : undefined;
    }
    case 'radial': {
      const radial: RadialShapeComponent | undefined =
        node.components.radialShape;
      return radial !== undefined ? { kind: 'radial', radial } : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * The `[outer, inner]` border contour to transport for a per-side stroke, or
 * `undefined` for a uniform weight (the reader Skia-strokes the scalar width) —
 * or a non-rect node (per-side stroke is rect-only, matching the engine's
 * `supportsPerSideStroke` gate). Derived from the SAME engine `borderRegion` the
 * hit-test + SVG export use, so render / selection / export can't drift. An
 * all-zero per-side weight paints nothing → `undefined` (scalar-width path).
 */
function borderContourFor(
  node: BaseNode,
  stroke: Stroke,
): SubPath[] | undefined {
  if (stroke.weight.kind !== 'per-side') return undefined;
  if (getGeometryConfig(node).primitive !== 'rect') return undefined;
  const t = node.components.transform;
  const [tl, tr, br, bl] = cornerRadiusToWireTuple(
    node.components.cornerRadius,
  );
  const radii: RectCornerRadii = {
    topLeft: tl,
    topRight: tr,
    bottomRight: br,
    bottomLeft: bl,
  };
  const contour = borderRegion(
    { width: t.width, height: t.height },
    radii,
    stroke.weight,
    stroke.position,
  );
  return contour.length > 0 ? contour : undefined;
}

/**
 * Flatten an INSTANCE's `componentProperties.values` into the wire values
 * (def-ids interned, values kind-tagged by the DEF's type). Classification:
 * `boolean → bool` (B.1a visibility), an `instanceSwap` def's value → `ref`
 * (CP-E: the value is a target componentSet id; it's resolved to the target's
 * DEFAULT variant id and interned, so the Rust lens repoints the nested
 * instance directly to a variant it can paint), everything else `→ text` (CP-D
 * character content; variant-axis values ride along harmlessly — no child
 * references them, so they're excluded from `props_hash` and never resolved).
 * The def type comes from the instance's source set (`componentSetId`).
 */
function flattenInstanceComponentProps(
  instance: BaseNode,
  values: Record<string, string | boolean>,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
): { defId: number; value: FlatPropValue }[] {
  const defs = instanceDefs(instance, graph);
  const defTypes = new Map(defs.map((def) => [def.id, def.type]));
  const effectiveValues: Record<string, string | boolean> = {};
  for (const def of defs) effectiveValues[def.id] = def.defaultValue;
  Object.assign(effectiveValues, values);
  const out: { defId: number; value: FlatPropValue }[] = [];
  for (const [defId, value] of Object.entries(effectiveValues)) {
    let flat: FlatPropValue;
    if (typeof value === 'boolean') {
      flat = { kind: 'bool', value };
    } else if (defTypes.get(defId) === 'instanceSwap') {
      flat = {
        kind: 'ref',
        target: swapTargetVariantRef(value, graph, registry),
      };
    } else {
      flat = { kind: 'text', text: value };
    }
    out.push({ defId: registry.componentPropDefIdFor(defId), value: flat });
  }
  return out;
}

/**
 * `def.id → type` for an instance's source-set property defs (CP-E — used to
 * encode an instanceSwap value as a `ref` rather than `text`). Empty when the
 * source set / its defs aren't resolvable (a dangling instance) — every value
 * then falls back to `bool`/`text` by JS type, never crashing the serialize path.
 */
function instanceDefs(
  instance: BaseNode,
  graph: SceneGraph,
): ComponentPropertyDef[] {
  const setId = instance.components.instance?.componentSetId;
  const set = setId !== undefined ? graph.getNode(setId) : undefined;
  const defs =
    set !== undefined && hasComponent(set, 'componentPropertyDefs')
      ? set.components.componentPropertyDefs.definitions
      : [];
  return defs;
}

/**
 * Resolve an instanceSwap value (a TARGET componentSet id) to the interned id
 * of that set's DEFAULT variant — the swap target the Rust lens repoints to.
 * The engine owns "default variant of a set", so it's resolved HERE (exactly as
 * an instance's own `variantId` is), keeping render-core read-only.
 * Returns `0` for an unresolvable target (missing set / non-set / no
 * serializable default variant) → the lens keeps the nested instance's own
 * variant (never-silent, no crash).
 */
function swapTargetVariantRef(
  targetSetId: string,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
): number {
  const set = graph.getNode(targetSetId);
  if (set !== undefined && hasComponent(set, 'componentSet')) {
    return variantRef(
      graph,
      registry,
      set.components.componentSet.defaultVariantId,
    );
  }
  return 0;
}

/** Normalize the canonical corner radius to the float4 wire order. */
export function cornerRadiusToWireTuple(
  corner: NodeComponents['cornerRadius'],
): readonly [number, number, number, number] {
  if (corner === undefined) return [0, 0, 0, 0];
  return cornersToTuple(expandCornerValue(corner.cornerRadius));
}
