import type { SceneGraph, ResolveInstanceTreeResult } from '@repo/engine/scene';
import {
  getGeometryConfig,
  type EndpointComponent,
  type BaseNode,
  type ImageComponent,
  type PathComponent,
  type PointsComponent,
  type RadialShapeComponent,
} from '@repo/engine/nodes';
import type { BuiltinEffect, Fill } from '@repo/paint';
import {
  withoutProgramEffects,
  withoutProgramFills,
  withoutProgramStrokes,
} from './withoutProgramItems';
import { SECTION_BITS } from '../generated/deltaLayoutV2';
import {
  type FlatComponentProps,
  type FlatTextDoc,
  type RadialWireData,
  type StrokeWireItem,
} from './encodeSections';
import { flattenTextNode } from '../readback/flattenTextDoc';
import type { DeltaWireRegistry } from './deltaWireRegistry';
import {
  collectInstanceOverrideWire,
  type FlatInstanceOverrides,
  type InstanceOverrideDigests,
  type InstanceOverrideResolutionContext,
} from './instanceOverrideWire';
import { borderContourFor } from './geometryWire';
import { instanceComponentPropsSection } from './componentPropsWire';
import type { InstanceTextLayoutProjection } from '../../systems/sceneGeometry/instanceTextLayoutProjection';

/** The token sections present on one node, plus their sectionMask. */
export interface NodeSections {
  mask: number;
  fills?: readonly Fill[];
  strokes?: readonly StrokeWireItem[];
  effects?: readonly BuiltinEffect[];
  points?: PointsComponent;
  endpoints?: EndpointComponent;
  path?: PathComponent;
  radial?: RadialWireData;
  image?: ImageComponent;
  text?: FlatTextDoc;
  /** B.1a — instance `componentProperties` values OR a child's ref def-ids. */
  componentProps?: FlatComponentProps;
  instanceOverrides?: FlatInstanceOverrides;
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
  instanceResolution?: InstanceOverrideResolutionContext,
  textProjection?: InstanceTextLayoutProjection,
  resolvedOccurrence?: ResolveInstanceTreeResult,
  overrideDigests?: InstanceOverrideDigests,
): NodeSections {
  const sections: NodeSections = { mask: 0 };
  const isInstance = node.components.instance !== undefined;
  // Program paints and effects are not drawable yet: filter them here so the
  // delta stays valid. A later change replaces this filter with real encoding.
  const fills = withoutProgramFills(node.components.fills?.fills ?? []);
  if (node.components.fills !== undefined && (isInstance || fills.length > 0)) {
    sections.fills = fills;
    sections.mask |= SECTION_BITS.fills;
  }
  const strokes = withoutProgramStrokes(node.components.strokes?.strokes ?? []);
  if (node.components.strokes !== undefined && (isInstance || strokes.length > 0)) {
    sections.strokes = strokes.map((stroke) => ({
      stroke,
      borderContour: borderContourFor(node, stroke),
    }));
    sections.mask |= SECTION_BITS.strokes;
  }
  const effects = withoutProgramEffects(node.components.effects?.effects ?? []);
  if (node.components.effects !== undefined && (isInstance || effects.length > 0)) {
    sections.effects = effects;
    sections.mask |= SECTION_BITS.effects;
  }

  if (isInstance) {
    // Instance: bare CORE (variant snapshot) + a componentProps section carrying
    // its `componentPropertyReferences` PREFIX (CP-E — a NESTED instance binds
    // its `mainComponent` to an outer's INSTANCE_SWAP def; an outer instance has
    // none) FOLLOWED BY its `componentProperties` values.
    const componentProps = instanceComponentPropsSection(
      node,
      graph,
      registry,
      instanceResolution,
    );
    if (componentProps !== undefined) {
      sections.componentProps = componentProps;
      sections.mask |= SECTION_BITS.componentProps;
    }
    const overrides = collectInstanceOverrideWire(
      node,
      graph,
      registry,
      instanceResolution,
      textProjection,
      resolvedOccurrence,
      overrideDigests,
    );
    if (overrides !== undefined) {
      sections.instanceOverrides = overrides;
      sections.mask |= SECTION_BITS.instanceOverrides;
    }
    return sections;
  }
  const points = node.components.points;
  if (points !== undefined && points.points.length > 0) {
    sections.points = points;
    sections.endpoints = node.components.endpoints;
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
  const text = flattenTextNode(node, (family, weight, italic) =>
    registry.fontIdFor(family, weight, italic),
  );
  if (text !== undefined) {
    sections.text = text;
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
