import {
  createInstanceLayerLookup,
  resolveInstanceTreeResult,
  materializePropertyOverrideOnNode,
  normalizedInstanceOverridesHash,
  type ComponentLayerPath,
  type ComponentSourceScene,
  type SceneGraphLike,
  type InstancePropertyOverride,
  type SceneGraph,
  type ResolveInstanceTreeResult,
} from '@repo/engine/scene';
import { canonicalJsonStringify, sha256 } from '@repo/shared';
import type { BaseNode } from '@repo/engine/nodes';
import {
  INSTANCE_OVERRIDE_CORE_FLAGS,
  INSTANCE_OVERRIDE_HEADER_OFFSETS,
  INSTANCE_OVERRIDE_HEADER_SIZE,
  INSTANCE_OVERRIDE_RECORD_OFFSETS,
  INSTANCE_OVERRIDE_RECORD_SIZE,
  KINDS_V2,
  SECTION_BITS,
} from '../generated/deltaLayoutV2';
import { projectedSceneGraph } from '../../rendering/helpers/projectedSceneGraph';
import { flattenTextNode } from '../readback/flattenTextDoc';
import type { DeltaWireRegistry } from './deltaWireRegistry';
import { setWireF32 } from './wireF32';
import type { NodeSections } from './collectNodeSections';
import { borderContourFor, cornerRadiusToWireTuple } from './geometryWire';
import { encodeBaseSections, measureBaseSections } from './encodeBaseSections';
import { instanceComponentPropsSection } from './componentPropsWire';
import { coreBlendMode } from './coreBlendWire';
import { resolveInstanceWireDependency, variantRef } from './nodeWireIdentity';
import { assertU16Count, carriedList } from './encodeSections';
import type { ComponentWireResolution } from './componentWireResolution';
import {
  projectInstanceLayoutNode,
  type InstanceTextLayoutProjection,
} from '../../systems/sceneGeometry/instanceTextLayoutProjection';

export type InstanceOverrideResolutionContext = ComponentWireResolution;

/**
 * Canonical override value → its SHA-256 hex, shared by one wire batch.
 * Call-local scratch: created per encode and dropped with it, so it needs no
 * lifecycle beyond the batch (the digest of a string never goes stale).
 */
export type InstanceOverrideDigests = Map<string, string>;

export interface FlatInstanceOverrideRecord {
  readonly sourceId: number;
  readonly scope: readonly number[];
  readonly coreMask: number;
  readonly sections: NodeSections;
  readonly opacity: number;
  readonly visible: boolean;
  readonly clipContent: boolean;
  readonly blendMode: number;
  readonly instanceVariant: number;
  readonly cornerRadius: readonly [number, number, number, number];
  readonly cornerSmoothing: number;
  readonly width: number;
  readonly height: number;
  readonly x: number;
  readonly y: number;
}

export interface FlatInstanceOverrides {
  readonly hashHigh: number;
  readonly hashLow: number;
  readonly records: readonly FlatInstanceOverrideRecord[];
  /** Settled occurrence transform used by the outer instance CORE record. */
  readonly rootTransform: BaseNode['components']['transform'];
}

function pathKey(path: ComponentLayerPath): string {
  return JSON.stringify(path);
}

function materializeDirectOverrides(
  node: BaseNode,
  overrides: readonly NonNullable<
    BaseNode['components']['instanceOverrides']
  >['properties'][number][],
): BaseNode {
  let effective = node;
  for (const override of overrides) {
    effective = materializePropertyOverrideOnNode(
      effective,
      override.property,
      override.value,
    );
  }
  return effective;
}

function selectsVariant(
  property: InstancePropertyOverride['property'],
): boolean {
  return (
    property.kind === 'component-field' && property.component === 'instance'
  );
}

function coreMaskFor(
  properties: NonNullable<
    BaseNode['components']['instanceOverrides']
  >['properties'],
): number {
  let mask = 0;
  for (const { property } of properties) {
    if (property.kind !== 'component-field') continue;
    const [field] = property.path;
    if (property.component === 'appearance' && field === 'opacity')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.OPACITY;
    if (property.component === 'appearance' && field === 'visible')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.VISIBLE;
    if (property.component === 'children' && field === 'clipContent')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.CLIP_CONTENT;
    if (property.component === 'appearance' && field === 'blendMode')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.BLEND_MODE;
    if (selectsVariant(property))
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.INSTANCE_VARIANT;
    if (property.component === 'cornerRadius' && field === 'cornerRadius')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.CORNER_RADIUS;
    if (property.component === 'cornerSmoothing' && field === 'cornerSmoothing')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.CORNER_SMOOTHING;
    if (property.component === 'transform' && field === 'width')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.WIDTH;
    if (property.component === 'transform' && field === 'height')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.HEIGHT;
  }
  return mask;
}

function sectionDomain(
  property: NonNullable<
    BaseNode['components']['instanceOverrides']
  >['properties'][number]['property'],
):
  | keyof Pick<
      NodeSections,
      | 'fills'
      | 'strokes'
      | 'effects'
      | 'points'
      | 'image'
      | 'text'
      | 'componentProps'
    >
  | null {
  if (property.kind === 'collection-item-field') return property.component;
  if (property.kind === 'text-field') return 'text';
  if (property.kind !== 'component-field') return null;
  switch (property.component) {
    case 'fills':
    case 'strokes':
    case 'effects':
    case 'image':
    case 'text':
      return property.component;
    case 'endpoints':
      return 'points';
    case 'componentProperties':
      return 'componentProps';
    default:
      return null;
  }
}

function overrideSections(
  effective: BaseNode,
  direct: NonNullable<
    BaseNode['components']['instanceOverrides']
  >['properties'],
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext,
): NodeSections {
  const domains = new Set(
    direct.map(({ property }) => sectionDomain(property)),
  );
  const sections: NodeSections = { mask: 0 };
  if (domains.has('fills') && effective.components.fills !== undefined) {
    sections.fills = effective.components.fills.fills;
    sections.mask |= SECTION_BITS.fills;
  }
  if (domains.has('strokes') && effective.components.strokes !== undefined) {
    sections.strokes = effective.components.strokes.strokes.map((stroke) => ({
      stroke,
      borderContour: borderContourFor(effective, stroke),
    }));
    sections.mask |= SECTION_BITS.strokes;
  }
  if (domains.has('effects') && effective.components.effects !== undefined) {
    sections.effects = effective.components.effects.effects;
    sections.mask |= SECTION_BITS.effects;
  }
  if (domains.has('points') && effective.components.points !== undefined) {
    sections.points = effective.components.points;
    sections.endpoints = effective.components.endpoints;
    sections.mask |= SECTION_BITS.points;
  }
  if (domains.has('image') && effective.components.image !== undefined) {
    sections.image = effective.components.image;
    sections.mask |= SECTION_BITS.image;
  }
  if (domains.has('text') && effective.components.text !== undefined) {
    sections.text = flattenTextNode(effective, (family, weight, italic) =>
      registry.fontIdFor(family, weight, italic),
    );
    sections.mask |= SECTION_BITS.text;
  }
  if (domains.has('componentProps')) {
    const props = instanceComponentPropsSection(
      effective,
      graph,
      registry,
      resolution,
    );
    if (props !== undefined) {
      sections.componentProps = props;
      sections.mask |= SECTION_BITS.componentProps;
    }
  }
  return sections;
}

// Layout already solved active instances. For an installed instance, only
// project its source scene if an override can introduce a nested reference.
// A string property can be plain text: check its layer before walking a tree.
function foreignOverrideGraph(
  instance: BaseNode,
  graph: SceneGraph,
  { pageId, components }: ComponentWireResolution,
  scene: ComponentSourceScene,
) {
  let source: SceneGraphLike | undefined;
  let lookup: ReturnType<typeof createInstanceLayerLookup> | undefined;
  for (const { layerPath, property } of instance.components.instanceOverrides
    ?.properties ?? []) {
    if (!layerPath.length || property.kind !== 'component-field') continue;
    const variant = selectsVariant(property);
    if (!variant && sectionDomain(property) !== 'componentProps') continue;
    source ??= projectedSceneGraph(graph, (id) => scene.getNode(id));
    const defId = property.path[1];
    if (variant || defId === undefined) return source;
    lookup ??= createInstanceLayerLookup({
      graph: source,
      instanceId: instance.id,
      pageId,
      components,
    });
    const layer = lookup(layerPath);
    const set =
      layer &&
      resolveInstanceWireDependency(pageId, components, layer.sourceNode)
        ?.source;
    // Leave missing or ambiguous sources to the writer's full occurrence scope.
    if (
      !set ||
      (set.address.pageId === pageId && !scene.getNode(layer.sourceNode.id))
    )
      return source;
    const defs = set.node.components.componentPropertyDefs?.definitions;
    if (defs?.some((def) => def.id === defId && def.type === 'instanceSwap'))
      return source;
  }
}

export function collectInstanceOverrideWire(
  instance: BaseNode,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext | undefined,
  textProjection?: InstanceTextLayoutProjection,
  resolvedOccurrence?: ResolveInstanceTreeResult,
  digests?: InstanceOverrideDigests,
): FlatInstanceOverrides | undefined {
  if (resolution?.blockedInstanceIds?.has(instance.id)) return undefined;
  const properties = instance.components.instanceOverrides?.properties ?? [];
  if (!resolution) {
    if (properties.length === 0) return undefined;
    throw new Error(
      'Normalized instance overrides require a component index and page id',
    );
  }

  const occurrenceGraph =
    resolution.sourceScene && !resolvedOccurrence
      ? foreignOverrideGraph(
          instance,
          graph,
          resolution,
          resolution.sourceScene,
        )
      : graph;
  if (!occurrenceGraph) return undefined;
  const occurrenceResult =
    resolvedOccurrence ??
    resolveInstanceTreeResult({
      pageId: resolution.pageId,
      graph: occurrenceGraph,
      components: resolution.components,
      instanceId: instance.id,
      memo: resolution.memo,
      projectLayoutNode: (node, occurrenceKey, sourceNode) =>
        projectInstanceLayoutNode(
          textProjection,
          instance.id,
          node,
          occurrenceKey,
          sourceNode,
        ),
    });
  if (occurrenceResult.status === 'rejected') {
    throw new Error(
      `Instance ${instance.id} occurrence encoding failed; refusing a partial section`,
    );
  }
  if (occurrenceResult.status === 'unavailable') return undefined;
  const occurrence = occurrenceResult.tree;
  const component = instance.components.instance;
  if (component === undefined) return undefined;
  const componentSet = resolution.components.resolveComponentSet({
    pageId: resolution.pageId,
    nodeId: component.componentSetId,
  });
  if (componentSet === undefined) return undefined;
  const rootSource = resolution.components.getVariant({
    pageId: componentSet.address.pageId,
    componentSetId: componentSet.address.nodeId,
    variantId: component.variantId,
  });
  if (rootSource === undefined) return undefined;

  const directByPath = new Map<string, Array<(typeof properties)[number]>>();
  const requestedPathKeys: string[] = [];
  for (const override of properties) {
    const key = pathKey(override.layerPath);
    const direct = directByPath.get(key);
    if (direct === undefined) {
      directByPath.set(key, [override]);
      requestedPathKeys.push(key);
    } else direct.push(override);
  }
  interface OccurrenceWireEntry {
    readonly source: BaseNode;
    readonly effective: BaseNode;
    readonly projected: BaseNode;
    readonly pageId: string;
    readonly childrenPageId: string;
    readonly direct: readonly (typeof properties)[number][];
    readonly scope: PersistentScope | null;
  }
  interface PersistentScope {
    readonly parent: PersistentScope | null;
    readonly sourceId: number;
    readonly length: number;
  }
  const rootDirect = directByPath.get('[]') ?? [];
  const entriesByKey = new Map<number, OccurrenceWireEntry>([
    [
      0,
      {
        source: rootSource,
        effective: materializeDirectOverrides(rootSource, rootDirect),
        projected: occurrence.root.node,
        pageId: componentSet.address.pageId,
        childrenPageId: componentSet.address.pageId,
        direct: rootDirect,
        scope: null,
      },
    ],
  ]);
  const occurrenceKeyByPath = new Map<string, number>([['[]', 0]]);
  const derivedKeys = new Set<number>();
  for (const layer of occurrence.layers) {
    const parent = entriesByKey.get(layer.occurrenceParentKey);
    if (parent === undefined) {
      throw new Error('Instance occurrence parent metadata is incomplete');
    }
    const direct = layer.directOverrides;
    const scope =
      parent.source.components.instance === undefined
        ? parent.scope
        : {
            parent: parent.scope,
            sourceId: registry.intern(parent.source.id),
            length: (parent.scope?.length ?? 0) + 1,
          };
    const effective = materializeDirectOverrides(layer.sourceNode, direct);
    entriesByKey.set(layer.occurrenceKey, {
      source: layer.sourceNode,
      effective,
      projected: layer.node,
      pageId: parent.childrenPageId,
      childrenPageId: layer.componentSourcePageId ?? parent.childrenPageId,
      direct,
      scope,
    });
    if (direct.length)
      occurrenceKeyByPath.set(
        pathKey(direct[0]!.layerPath),
        layer.occurrenceKey,
      );
    const before = effective.components.transform;
    const after = layer.node.components.transform;
    if (
      before.x !== after.x ||
      before.y !== after.y ||
      before.width !== after.width ||
      before.height !== after.height
    ) {
      derivedKeys.add(layer.occurrenceKey);
    }
  }
  const rootEffective = entriesByKey.get(0)!.effective;
  const rootBefore = rootEffective.components.transform;
  const rootAfter = occurrence.root.node.components.transform;
  if (
    rootBefore.x !== rootAfter.x ||
    rootBefore.y !== rootAfter.y ||
    rootBefore.width !== rootAfter.width ||
    rootBefore.height !== rootAfter.height
  ) {
    derivedKeys.add(0);
  }
  const physicalRoot = instance.components.transform;
  const rootGeometryChanged =
    physicalRoot.x !== rootAfter.x ||
    physicalRoot.y !== rootAfter.y ||
    physicalRoot.width !== rootAfter.width ||
    physicalRoot.height !== rootAfter.height;
  if (
    properties.length === 0 &&
    derivedKeys.size === 0 &&
    !rootGeometryChanged
  ) {
    return undefined;
  }
  const recordKeys: number[] = [];
  const selected = new Set<number>();
  for (const path of requestedPathKeys) {
    const key = occurrenceKeyByPath.get(path);
    if (key !== undefined && !selected.has(key)) {
      selected.add(key);
      recordKeys.push(key);
    }
  }
  for (const key of derivedKeys) {
    if (selected.has(key)) continue;
    selected.add(key);
    recordKeys.push(key);
  }
  const records: FlatInstanceOverrideRecord[] = [];
  for (const key of recordKeys) {
    const entry = entriesByKey.get(key);
    if (entry === undefined) continue;
    const { source, effective, projected, direct } = entry;
    const scope = new Array<number>(entry.scope?.length ?? 0);
    let scopeEntry = entry.scope;
    for (let index = scope.length - 1; index >= 0; index -= 1) {
      scope[index] = scopeEntry!.sourceId;
      scopeEntry = scopeEntry!.parent;
    }
    const authoredMask = coreMaskFor(direct);
    const projectsPosition = key !== 0;
    const projectsX =
      projectsPosition &&
      projected.components.transform.x !== effective.components.transform.x;
    const projectsY =
      projectsPosition &&
      projected.components.transform.y !== effective.components.transform.y;
    const projectsWidth =
      projected.components.transform.width !==
      effective.components.transform.width;
    const projectsHeight =
      projected.components.transform.height !==
      effective.components.transform.height;
    const dependency = resolveInstanceWireDependency(
      entry.pageId,
      resolution.components,
      effective,
    );
    const instance = effective.components.instance;
    if (
      instance &&
      authoredMask & INSTANCE_OVERRIDE_CORE_FLAGS.INSTANCE_VARIANT
    ) {
      resolution.onSwapTarget?.({
        setId: instance.componentSetId,
        source: dependency?.source,
      });
    }
    records.push({
      sourceId: registry.intern(source.id),
      scope,
      coreMask:
        authoredMask |
        (projectsX ? INSTANCE_OVERRIDE_CORE_FLAGS.X : 0) |
        (projectsY ? INSTANCE_OVERRIDE_CORE_FLAGS.Y : 0) |
        (projectsWidth ? INSTANCE_OVERRIDE_CORE_FLAGS.WIDTH : 0) |
        (projectsHeight ? INSTANCE_OVERRIDE_CORE_FLAGS.HEIGHT : 0),
      sections: overrideSections(effective, direct, graph, registry, {
        ...resolution,
        pageId: entry.pageId,
      }),
      opacity: effective.components.appearance.opacity,
      visible: effective.components.appearance.visible,
      clipContent: effective.components.children?.clipContent ?? false,
      blendMode: coreBlendMode(
        effective.components.instance === undefined
          ? KINDS_V2[effective.type]
          : KINDS_V2.instance,
        effective.components.appearance.blendMode,
      ),
      instanceVariant:
        instance && dependency
          ? variantRef(dependency.source.scene, registry, instance.variantId)
          : 0,
      cornerRadius: cornerRadiusToWireTuple(effective.components.cornerRadius),
      cornerSmoothing:
        effective.components.cornerSmoothing?.cornerSmoothing ?? 0,
      width: projected.components.transform.width,
      height: projected.components.transform.height,
      x: projected.components.transform.x,
      y: projected.components.transform.y,
    });
  }

  const canonical = canonicalJsonStringify({
    overrides: normalizedInstanceOverridesHash(properties),
    rootGeometry: {
      x: rootAfter.x,
      y: rootAfter.y,
      width: rootAfter.width,
      height: rootAfter.height,
    },
    geometry: records.map(
      ({ sourceId, scope, coreMask, x, y, width, height }) => ({
        sourceId,
        scope,
        coreMask,
        x,
        y,
        width,
        height,
      }),
    ),
  });
  // The same canonical value hashes to the same digest: instances of one
  // component in like positions share it, so a batch digests each value once.
  let hex = digests?.get(canonical);
  if (hex === undefined) {
    hex = sha256(canonical);
    digests?.set(canonical, hex);
  }
  return {
    hashHigh: Number.parseInt(hex.slice(0, 8), 16) >>> 0,
    hashLow: Number.parseInt(hex.slice(8, 16), 16) >>> 0,
    records,
    rootTransform: rootAfter,
  };
}

export function measureInstanceOverrides(
  overrides: FlatInstanceOverrides,
  registry: DeltaWireRegistry,
): number {
  return (
    INSTANCE_OVERRIDE_HEADER_SIZE +
    carriedList(overrides.records, 'overrides').reduce(
      (size, record) =>
        size +
        INSTANCE_OVERRIDE_RECORD_SIZE +
        record.scope.length * 4 +
        measureBaseSections(record.sections, registry),
      0,
    )
  );
}

export function encodeInstanceOverrides(
  view: DataView,
  off: number,
  overrides: FlatInstanceOverrides,
  registry: DeltaWireRegistry,
): number {
  const records = carriedList(overrides.records, 'overrides');
  view.setUint32(
    off + INSTANCE_OVERRIDE_HEADER_OFFSETS.hashHigh,
    overrides.hashHigh,
    true,
  );
  view.setUint32(
    off + INSTANCE_OVERRIDE_HEADER_OFFSETS.hashLow,
    overrides.hashLow,
    true,
  );
  view.setUint16(
    off + INSTANCE_OVERRIDE_HEADER_OFFSETS.count,
    records.length,
    true,
  );
  off += INSTANCE_OVERRIDE_HEADER_SIZE;
  for (const record of records) {
    view.setUint32(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.sourceId,
      record.sourceId,
      true,
    );
    view.setUint16(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.coreMask,
      record.coreMask,
      true,
    );
    view.setUint16(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.scopeCount,
      assertU16Count(record.scope.length, 'instance override scope'),
      true,
    );
    view.setUint16(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.sectionMask,
      record.sections.mask,
      true,
    );
    setWireF32(
      view,
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.opacity,
      record.opacity,
      true,
    );
    view.setUint8(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.visible,
      record.visible ? 1 : 0,
    );
    view.setUint8(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.clipContent,
      record.clipContent ? 1 : 0,
    );
    view.setUint8(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.blendMode,
      record.blendMode,
    );
    view.setUint32(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.instanceVariant,
      record.instanceVariant,
      true,
    );
    for (let index = 0; index < 4; index++) {
      setWireF32(
        view,
        off + INSTANCE_OVERRIDE_RECORD_OFFSETS.cornerRadius + index * 4,
        record.cornerRadius[index]!,
        true,
      );
    }
    setWireF32(
      view,
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.cornerSmoothing,
      record.cornerSmoothing,
      true,
    );
    setWireF32(
      view,
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.width,
      record.width,
      true,
    );
    setWireF32(
      view,
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.height,
      record.height,
      true,
    );
    setWireF32(view, off + INSTANCE_OVERRIDE_RECORD_OFFSETS.x, record.x, true);
    setWireF32(view, off + INSTANCE_OVERRIDE_RECORD_OFFSETS.y, record.y, true);
    off += INSTANCE_OVERRIDE_RECORD_SIZE;
    for (const sourceId of record.scope) {
      view.setUint32(off, sourceId, true);
      off += 4;
    }
    off = encodeBaseSections(view, off, record.sections, registry);
  }
  return off;
}
