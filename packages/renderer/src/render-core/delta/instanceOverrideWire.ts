import {
  appliesToInstanceBody,
  materializeInstancePropertyOverrides,
  normalizedInstanceOverridesHash,
  resolveInstanceTreeResult,
  type ComponentIndexReader,
  type ComponentLayerPath,
  type InstanceOccurrence,
  type InstanceOccurrenceLayer,
  type InstancePropertyOverride,
  type InstanceTreeGraph,
  type ResolveInstanceTreeResult,
} from '@repo/engine/scene';
import { canonicalJsonStringify, sha256 } from '@repo/shared';
import { getGeometryConfig, type BaseNode } from '@repo/engine/nodes';
import {
  INSTANCE_OVERRIDE_CORE_FLAGS,
  INSTANCE_OVERRIDE_HEADER_OFFSETS,
  INSTANCE_OVERRIDE_HEADER_SIZE,
  INSTANCE_OVERRIDE_RECORD_OFFSETS,
  INSTANCE_OVERRIDE_RECORD_SIZE,
  KINDS_V2,
  SECTION_BITS,
} from '../generated/deltaLayoutV2';
import { flattenTextNode } from '../readback/flattenTextDoc';
import type { DeltaWireRegistry } from './deltaWireRegistry';
import { setWireF32 } from './wireF32';
import type { NodeSections } from './collectNodeSections';
import {
  borderContourFor,
  cornerRadiusToWireTuple,
  geometryWireSectionFor,
} from './geometryWire';
import { encodeBaseSections, measureBaseSections } from './encodeBaseSections';
import { resolvedComponentPropsSection } from './componentPropsWire';
import { coreBlendMode } from './coreBlendWire';
import { resolveInstanceWireDependency, variantRef } from './nodeWireIdentity';
import { assertU16Count, carriedList } from './encodeSections';
import type {
  ComponentWireResolution,
  InstanceSwapTarget,
} from './componentWireResolution';
import {
  createInstanceRecordBatch,
  recordReachBelow,
  recordReachOf,
  type InstanceRecordBatch,
  type NestedRecordReach,
  type ReachedLayer,
} from './nestedRecordReach';
import type { InstanceTextLayoutProjection } from '../../systems/sceneGeometry/instanceTextLayoutProjection';

export type InstanceOverrideResolutionContext = ComponentWireResolution;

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
  readonly rootAppearance: BaseNode['components']['appearance'];
}

function pathKey(path: ComponentLayerPath): string {
  return JSON.stringify(path);
}

const ROOT_PATH_KEY = pathKey([]);

function coreMaskFor(properties: readonly InstancePropertyOverride[]): number {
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
    if (property.component === 'instance')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.INSTANCE_VARIANT;
    if (property.component === 'cornerRadius' && field === 'cornerRadius')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.CORNER_RADIUS;
    if (property.component === 'cornerSmoothing' && field === 'cornerSmoothing')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.CORNER_SMOOTHING;
    if (property.component === 'transform' && field === 'width')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.WIDTH;
    if (property.component === 'transform' && field === 'height')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.HEIGHT;
    if (property.component === 'transform' && field === 'x')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.X;
    if (property.component === 'transform' && field === 'y')
      mask |= INSTANCE_OVERRIDE_CORE_FLAGS.Y;
  }
  return mask;
}

type SectionDomain =
  /** PATH or RADIAL, whichever the layer's primitive owns. */
  | 'geometry'
  | keyof Pick<
      NodeSections,
      | 'fills'
      | 'strokes'
      | 'effects'
      | 'points'
      | 'image'
      | 'text'
      | 'componentProps'
    >;

function sectionDomain({
  property,
}: InstancePropertyOverride): SectionDomain | null {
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
    case 'path':
    case 'radialShape':
      return 'geometry';
    case 'componentProperties':
      return 'componentProps';
    default:
      return null;
  }
}

function addSectionDomains(
  domains: Set<SectionDomain>,
  overrides: readonly InstancePropertyOverride[],
): void {
  for (const override of overrides) {
    const domain = sectionDomain(override);
    if (domain !== null) domains.add(domain);
  }
}

function overrideSections(
  effective: BaseNode,
  domains: ReadonlySet<SectionDomain>,
  graph: InstanceTreeGraph,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext,
): NodeSections {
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
  if (domains.has('geometry')) {
    const geometry = geometryWireSectionFor(effective);
    if (geometry?.kind === 'path') {
      sections.path = geometry.path;
      sections.mask |= SECTION_BITS.path;
    } else if (geometry?.kind === 'radial') {
      sections.radial = geometry.radial;
      sections.mask |= SECTION_BITS.radial;
    }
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
    const props = resolvedComponentPropsSection(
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

const { X, Y, WIDTH, HEIGHT, CORNER_RADIUS } = INSTANCE_OVERRIDE_CORE_FLAGS;
const SIZE = WIDTH | HEIGHT;

type Box = Readonly<
  Pick<BaseNode['components']['transform'], 'x' | 'y' | 'width' | 'height'>
>;

function changedBoxFields(from: Box, to: Box): number {
  return (
    (from.x === to.x ? 0 : X) |
    (from.y === to.y ? 0 : Y) |
    (from.width === to.width ? 0 : WIDTH) |
    (from.height === to.height ? 0 : HEIGHT)
  );
}

/** A per-side border goes out as a ring drawn for one box. */
function hasBoxDrawnBorder(node: BaseNode): boolean {
  return (
    node.components.strokes?.strokes.some(
      ({ weight }) => weight.kind === 'per-side',
    ) === true && getGeometryConfig(node).primitive === 'rect'
  );
}

/** Sections whose value is drawn for one size, when the record changes it. */
function addBoxDrawnDomains(
  domains: Set<SectionDomain>,
  shown: BaseNode,
  coreMask: number,
): void {
  if (coreMask & (SIZE | CORNER_RADIUS) && hasBoxDrawnBorder(shown))
    domains.add('strokes');
  if ((coreMask & SIZE) === 0) return;
  const { primitive } = getGeometryConfig(shown);
  if (primitive === 'path') domains.add('geometry');
  else if (primitive === 'polyline') domains.add('points');
}

interface PersistentScope {
  readonly parent: PersistentScope | null;
  readonly sourceId: number;
  readonly length: number;
}

interface OccurrenceWireEntry extends ReachedLayer {
  readonly parent: OccurrenceWireEntry | null;
  readonly scope: PersistentScope | null;
}

/** What one record carries: the fields and sections the mirror lacks. */
interface RecordPlan {
  readonly source: BaseNode;
  /** The node its values are read from. */
  readonly shown: BaseNode;
  readonly scope: PersistentScope | null;
  readonly coreMask: number;
  readonly domains: ReadonlySet<SectionDomain>;
  /** Page whose component holds the layer: its references resolve there. */
  readonly pageId: string;
}

const NO_OVERRIDES: readonly InstancePropertyOverride[] = [];
const NO_DOMAINS: ReadonlySet<SectionDomain> = new Set();

/**
 * Overrides the instances nested around a layer keep on it that the mirror
 * cannot apply: their records name the layers of another variant.
 */
function undeliveredOverrides(
  layer: InstanceOccurrenceLayer,
  at: NestedRecordReach,
  below: NestedRecordReach,
): readonly InstancePropertyOverride[] {
  const reached = typeof at === 'string' ? undefined : at;
  const activeVariantId = layer.activeVariant?.id;
  const standsIn =
    reached !== undefined && reached.variantId === activeVariantId;
  let undelivered = NO_OVERRIDES;
  for (const { ownerKey, direct } of layer.keptOverrides)
    if (!standsIn || ownerKey < reached.ownerKey)
      undelivered = undelivered.concat(direct);
  const own = layer.sourceNode.components.instanceOverrides?.properties;
  const ownRecordStands =
    activeVariantId === undefined ||
    standsIn ||
    below === 'same' ||
    (reached === undefined &&
      typeof below !== 'string' &&
      below.ownerKey === layer.occurrenceKey);
  if (own !== undefined && !ownRecordStands)
    for (const override of own)
      if (override.layerPath.length === 0 && appliesToInstanceBody(override))
        undelivered = undelivered.concat(override);
  return undelivered;
}

/** Whether an inner instance's record holds this layer's whole text, so that a
 * property value changed around it would not show through. */
function keepsBoundText(layer: InstanceOccurrenceLayer): boolean {
  return (
    layer.sourceNode.components.componentPropertyRefs?.characters !==
      undefined &&
    layer.keptOverrides.some(({ direct }) =>
      direct.some((override) => sectionDomain(override) === 'text'),
    )
  );
}

function planRootRecord(
  rootSource: BaseNode,
  resolvedRoot: BaseNode,
  direct: readonly InstancePropertyOverride[],
  pageId: string,
  batch: InstanceRecordBatch,
): RecordPlan | undefined {
  const box = resolvedRoot.components.transform;
  const moved = changedBoxFields(rootSource.components.transform, box);
  if (moved === 0 && direct.length === 0) return undefined;
  const sent = batch.sentTransform(rootSource.id);
  const coreMask =
    (moved | (sent ? changedBoxFields(sent, box) : 0) | coreMaskFor(direct)) &
    // The instance's own record places it.
    ~(X | Y);
  const shown = materializeInstancePropertyOverrides(rootSource, [], direct);
  const placed = {
    ...shown,
    components: { ...shown.components, transform: box },
  };
  const domains = new Set<SectionDomain>();
  addSectionDomains(domains, direct);
  // Strokes of the instance itself go out with it, drawn for its box.
  if (
    coreMask & (SIZE | CORNER_RADIUS) &&
    resolvedRoot.components.strokes === undefined &&
    hasBoxDrawnBorder(placed)
  )
    domains.add('strokes');
  return {
    source: rootSource,
    shown: placed,
    scope: null,
    coreMask,
    domains,
    pageId,
  };
}

function planLayerRecord(
  entry: OccurrenceWireEntry,
  layer: InstanceOccurrenceLayer,
  at: NestedRecordReach,
  batch: InstanceRecordBatch,
): RecordPlan | undefined {
  const { sourceNode: source, node: shown, directOverrides: direct } = layer;
  const box = shown.components.transform;
  if (at === 'same') return undefined;
  // Only differences from what the inner records draw need another contour.
  const reached = typeof at !== 'string';
  const drawn = reached
    ? at.node.components.transform
    : source.components.transform;
  let coreMask = changedBoxFields(drawn, box);
  if (!reached) {
    const sent = batch.sentTransform(source.id);
    if (sent !== undefined) coreMask |= changedBoxFields(sent, box);
  }
  const undelivered = undeliveredOverrides(layer, at, entry.below);
  const sendsText = reached && keepsBoundText(layer);
  if (
    coreMask === 0 &&
    direct.length === 0 &&
    undelivered.length === 0 &&
    !sendsText
  )
    return undefined;
  const explicit = coreMaskFor(direct) | coreMaskFor(undelivered);
  coreMask |= reached ? explicit & ~(X | Y | SIZE) : explicit;
  const domains = new Set<SectionDomain>();
  addSectionDomains(domains, direct);
  addSectionDomains(domains, undelivered);
  if (sendsText) domains.add('text');
  if (coreMask === 0 && domains.size === 0) return undefined;
  addBoxDrawnDomains(domains, shown, coreMask);
  return {
    source,
    shown,
    scope: entry.scope,
    coreMask,
    domains,
    pageId: layer.enclosingComponent.pageId,
  };
}

/** A nested instance's variant is drawn at its own size; where the instance
 * stands at another, the record says so on the variant. */
function planVariantBoxRecord(
  entry: OccurrenceWireEntry,
  layer: InstanceOccurrenceLayer,
  registry: DeltaWireRegistry,
  batch: InstanceRecordBatch,
): RecordPlan | undefined {
  const { below } = entry;
  const { activeVariant: variant, node: shown } = layer;
  if (variant === undefined || below === 'same') return undefined;
  const drawn =
    typeof below === 'string'
      ? (batch.sentTransform(variant.id) ?? variant.components.transform)
      : below.node.components.transform;
  const coreMask = changedBoxFields(drawn, shown.components.transform) & SIZE;
  if (coreMask === 0) return undefined;
  const body = {
    ...variant,
    components: {
      ...variant.components,
      ...(shown.components.strokes && { strokes: shown.components.strokes }),
      ...(shown.components.cornerRadius && {
        cornerRadius: shown.components.cornerRadius,
      }),
      transform: shown.components.transform,
    },
  };
  return {
    source: variant,
    shown: body,
    scope: scopeBelow(entry, registry),
    coreMask,
    domains: hasBoxDrawnBorder(body) ? new Set(['strokes']) : NO_DOMAINS,
    pageId: layer.componentSourcePageId ?? layer.enclosingComponent.pageId,
  };
}

function scopeBelow(
  { source, scope }: OccurrenceWireEntry,
  registry: DeltaWireRegistry,
): PersistentScope | null {
  return source.components.instance === undefined
    ? scope
    : {
        parent: scope,
        sourceId: registry.intern(source.id),
        length: (scope?.length ?? 0) + 1,
      };
}

function instanceOverrideRecord(
  { source, shown, scope: lastScope, coreMask, domains, pageId }: RecordPlan,
  graph: InstanceTreeGraph,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext,
): FlatInstanceOverrideRecord {
  const scope = new Array<number>(lastScope?.length ?? 0);
  let scopeEntry = lastScope;
  for (let index = scope.length - 1; index >= 0; index -= 1) {
    scope[index] = scopeEntry!.sourceId;
    scopeEntry = scopeEntry!.parent;
  }
  const { components } = shown;
  const dependency = resolveInstanceWireDependency(
    pageId,
    resolution.components,
    shown,
  );
  if (
    components.instance &&
    coreMask & INSTANCE_OVERRIDE_CORE_FLAGS.INSTANCE_VARIANT
  ) {
    resolution.onSwapTarget?.({
      setId: components.instance.componentSetId,
      source: dependency?.source,
    });
  }
  return {
    sourceId: registry.intern(source.id),
    scope,
    coreMask,
    sections: overrideSections(shown, domains, graph, registry, {
      ...resolution,
      pageId,
    }),
    opacity: components.appearance.opacity,
    visible: components.appearance.visible,
    clipContent: components.children?.clipContent ?? false,
    blendMode: coreBlendMode(
      components.instance === undefined
        ? KINDS_V2[shown.type]
        : KINDS_V2.instance,
      components.appearance.blendMode,
    ),
    instanceVariant:
      components.instance === undefined || dependency === undefined
        ? 0
        : variantRef(
            dependency.source.scene,
            registry,
            components.instance.variantId,
          ),
    cornerRadius: cornerRadiusToWireTuple(components.cornerRadius),
    cornerSmoothing: components.cornerSmoothing?.cornerSmoothing ?? 0,
    width: components.transform.width,
    height: components.transform.height,
    x: components.transform.x,
    y: components.transform.y,
  };
}

/** What the records of an occurrence's layers are collected from, beside the
 * occurrence itself and the batch. */
interface LayerRecordsSource {
  readonly components: ComponentIndexReader;
  readonly graph: InstanceTreeGraph;
  /** The page whose texts the instance was laid out with; absent where none
   * of its texts was measured. */
  readonly measuredPageId: string | undefined;
}

/**
 * The records that every instance showing one occurrence sends for its layers.
 * Only the record of its root depends on where the instance stands.
 */
export interface OccurrenceLayerRecords {
  readonly from: LayerRecordsSource;
  readonly rootSource: BaseNode;
  readonly rootPageId: string;
  /** The instance's own changes of its root. */
  readonly rootDirect: readonly InstancePropertyOverride[];
  /** Layers with an override in the overrides' order, then those that only
   * the layout moved or resized. */
  readonly records: readonly FlatInstanceOverrideRecord[];
  /** How many of them go out before the record of the root. */
  readonly rootAt: number;
  readonly swapTargets: readonly InstanceSwapTarget[];
  /** Names the overrides and the boxes of `records`. */
  readonly digest: string;
}

function collectLayerRecords(
  instance: BaseNode,
  occurrence: InstanceOccurrence,
  from: LayerRecordsSource,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext,
  batch: InstanceRecordBatch,
): OccurrenceLayerRecords | null {
  const component = instance.components.instance;
  if (component === undefined) return null;
  const componentSet = resolution.components.resolveComponentSet({
    pageId: resolution.pageId,
    nodeId: component.componentSetId,
  });
  if (componentSet === undefined) return null;
  const rootSource = resolution.components.getVariant({
    pageId: componentSet.address.pageId,
    componentSetId: componentSet.address.nodeId,
    variantId: component.variantId,
  });
  if (rootSource === undefined) return null;

  const properties = instance.components.instanceOverrides?.properties ?? [];
  const requestedPathKeys = new Set<string>();
  const rootDirect: InstancePropertyOverride[] = [];
  for (const override of properties) {
    requestedPathKeys.add(pathKey(override.layerPath));
    if (override.layerPath.length === 0 && appliesToInstanceBody(override))
      rootDirect.push(override);
  }
  const authoredPlans = new Map<string, RecordPlan>();
  const derivedPlans: RecordPlan[] = [];
  const entriesByKey = new Map<number, OccurrenceWireEntry>([
    [
      0,
      {
        source: rootSource,
        layer: null,
        parent: null,
        below: 'none',
        scope: null,
      },
    ],
  ]);
  for (const layer of occurrence.layers) {
    const parent = entriesByKey.get(layer.occurrenceParentKey);
    if (parent === undefined) {
      throw new Error('Instance occurrence parent metadata is incomplete');
    }
    const at = recordReachOf(parent, layer);
    const entry: OccurrenceWireEntry = {
      source: layer.sourceNode,
      layer,
      parent,
      below: recordReachBelow(at, parent, layer, batch, from.measuredPageId),
      scope: scopeBelow(parent, registry),
    };
    entriesByKey.set(layer.occurrenceKey, entry);
    const plan = planLayerRecord(entry, layer, at, batch);
    if (plan !== undefined) {
      const [authored] = layer.directOverrides;
      if (authored === undefined) derivedPlans.push(plan);
      else authoredPlans.set(pathKey(authored.layerPath), plan);
    }
    const variantPlan = planVariantBoxRecord(entry, layer, registry, batch);
    if (variantPlan !== undefined) derivedPlans.push(variantPlan);
  }
  const plans: RecordPlan[] = [];
  let rootAt: number | undefined;
  for (const path of requestedPathKeys) {
    if (path === ROOT_PATH_KEY && rootDirect.length > 0) rootAt = plans.length;
    const plan = authoredPlans.get(path);
    if (plan !== undefined) plans.push(plan);
  }
  rootAt ??= plans.length;
  const swapTargets: InstanceSwapTarget[] = [];
  const layerResolution: InstanceOverrideResolutionContext = {
    ...resolution,
    onSwapTarget: (target) => swapTargets.push(target),
  };
  const records = plans
    .concat(derivedPlans)
    .map((plan) =>
      instanceOverrideRecord(plan, from.graph, registry, layerResolution),
    );
  return {
    from,
    rootSource,
    rootPageId: componentSet.address.pageId,
    rootDirect,
    records,
    rootAt,
    swapTargets,
    digest: digestIn(batch, {
      overrides: normalizedInstanceOverridesHash(properties),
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
    }),
  };
}

/** The layers' records, collected for the first instance that shows them. */
function layerRecordsOf(
  instance: BaseNode,
  occurrence: InstanceOccurrence,
  from: LayerRecordsSource,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext,
  batch: InstanceRecordBatch,
): OccurrenceLayerRecords | null {
  const known = batch.layerRecords.get(occurrence);
  const shared = known?.find(
    ({ from: { components, graph, measuredPageId } }) =>
      components === from.components &&
      graph === from.graph &&
      measuredPageId === from.measuredPageId,
  );
  if (shared !== undefined) return shared;
  const collected = collectLayerRecords(
    instance,
    occurrence,
    from,
    registry,
    resolution,
    batch,
  );
  if (collected === null) return null;
  if (known === undefined) batch.layerRecords.set(occurrence, [collected]);
  else known.push(collected);
  return collected;
}

/** The same canonical value hashes to the same digest: instances of one
 * component in like positions share it, so a batch digests each value once. */
function digestIn(batch: InstanceRecordBatch, value: unknown): string {
  const canonical = canonicalJsonStringify(value);
  let hex = batch.digests.get(canonical);
  if (hex === undefined) {
    hex = sha256(canonical);
    batch.digests.set(canonical, hex);
  }
  return hex;
}

export function collectInstanceOverrideWire(
  instance: BaseNode,
  graph: InstanceTreeGraph,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext | undefined,
  textProjection?: InstanceTextLayoutProjection,
  resolvedOccurrence?: ResolveInstanceTreeResult,
  recordBatch?: InstanceRecordBatch,
): FlatInstanceOverrides | undefined {
  if (resolution?.blockedInstanceIds?.has(instance.id)) return undefined;
  const hasOverrides =
    (instance.components.instanceOverrides?.properties.length ?? 0) > 0;
  if (!resolution) {
    if (!hasOverrides) return undefined;
    throw new Error(
      'Normalized instance overrides require a component index and page id',
    );
  }

  const resolve = (nested: BaseNode, { pageId }: { readonly pageId: string }) =>
    resolveInstanceTreeResult({
      pageId,
      graph,
      components: resolution.components,
      instanceId: nested.id,
      memo: resolution.memo,
      projectLayoutNode: textProjection?.project,
    });
  const occurrenceResult = resolvedOccurrence ?? resolve(instance, resolution);
  if (occurrenceResult.status === 'rejected') {
    throw new Error(
      `Instance ${instance.id} occurrence encoding failed; refusing a partial section`,
    );
  }
  if (occurrenceResult.status === 'unavailable') return undefined;
  const { occurrence, root } = occurrenceResult.tree;
  const batch =
    recordBatch ??
    createInstanceRecordBatch({ sentTransform: () => undefined, resolve });
  const layers = layerRecordsOf(
    instance,
    occurrence,
    {
      components: resolution.components,
      graph,
      measuredPageId: textProjection?.admittedInstanceIds.has(instance.id)
        ? resolution.pageId
        : undefined,
    },
    registry,
    resolution,
    batch,
  );
  if (layers === null) return undefined;

  const rootPlan = planRootRecord(
    layers.rootSource,
    root.node,
    layers.rootDirect,
    layers.rootPageId,
    batch,
  );
  const { transform: rootTransform, appearance: rootAppearance } =
    root.node.components;
  if (
    !hasOverrides &&
    rootPlan === undefined &&
    layers.records.length === 0 &&
    changedBoxFields(instance.components.transform, rootTransform) === 0
  ) {
    return undefined;
  }
  for (const target of layers.swapTargets) resolution.onSwapTarget?.(target);
  const { rootAt } = layers;
  const rootRecord =
    rootPlan && instanceOverrideRecord(rootPlan, graph, registry, resolution);
  const { x, y, width, height } = rootTransform;
  // Instances in different places are told apart by the box of the root.
  const hex = digestIn(batch, [
    layers.digest,
    rootRecord ? [rootAt, rootRecord.sourceId, rootRecord.coreMask] : null,
    [x, y, width, height],
  ]);
  return {
    hashHigh: Number.parseInt(hex.slice(0, 8), 16) >>> 0,
    hashLow: Number.parseInt(hex.slice(8, 16), 16) >>> 0,
    records:
      rootRecord === undefined
        ? layers.records
        : [
            ...layers.records.slice(0, rootAt),
            rootRecord,
            ...layers.records.slice(rootAt),
          ],
    rootTransform,
    rootAppearance,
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
