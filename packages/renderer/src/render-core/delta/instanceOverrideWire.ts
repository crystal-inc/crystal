import {
  componentLayerPathsEqual,
  materializeInstancePropertyOverrides,
  normalizedInstanceOverridesHash,
  resolveInstanceLayer,
  type ComponentLayerPath,
  type SceneGraph,
} from '@repo/engine/scene';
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
import { flattenTextDoc } from '../readback/flattenTextDoc';
import type { DeltaWireRegistry } from './deltaWireRegistry';
import type { NodeSections } from './collectNodeSections';
import { borderContourFor, cornerRadiusToWireTuple } from './geometryWire';
import { encodeBaseSections, measureBaseSections } from './encodeBaseSections';
import { instanceComponentPropsSection } from './componentPropsWire';
import { coreBlendMode } from './coreBlendWire';
import { resolveInstanceWireDependency, variantRef } from './nodeWireIdentity';
import { assertU16Count } from './encodeSections';
import type { ComponentWireResolution } from './componentWireResolution';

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
}

export interface FlatInstanceOverrides {
  readonly hashHigh: number;
  readonly hashLow: number;
  readonly records: readonly FlatInstanceOverrideRecord[];
}

function sourceForPath(
  instance: BaseNode,
  path: ComponentLayerPath,
  graph: SceneGraph,
  resolution: InstanceOverrideResolutionContext,
): { readonly node: BaseNode; readonly sourcePageId: string } | undefined {
  const component = instance.components.instance;
  if (!component) return undefined;
  const componentSet = resolution.components.resolveComponentSet({
    pageId: resolution.pageId,
    nodeId: component.componentSetId,
  });
  if (componentSet === undefined) return undefined;
  if (path.length === 0) {
    const variant = resolution.components.getVariant({
      pageId: componentSet.address.pageId,
      componentSetId: componentSet.address.nodeId,
      variantId: component.variantId,
    });
    return variant === undefined
      ? undefined
      : { node: variant, sourcePageId: componentSet.address.pageId };
  }
  const node = resolveInstanceLayer({
    pageId: resolution.pageId,
    graph,
    components: resolution.components,
    instanceId: instance.id,
    layerPath: path,
  })?.sourceNode;
  return node === undefined
    ? undefined
    : { node, sourcePageId: componentSet.address.pageId };
}

function scopeForPath(
  instance: BaseNode,
  path: ComponentLayerPath,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext,
): readonly number[] {
  const scope: number[] = [];
  for (let length = 1; length < path.length; length++) {
    const resolved = resolveInstanceLayer({
      pageId: resolution.pageId,
      graph,
      components: resolution.components,
      instanceId: instance.id,
      layerPath: path.slice(0, length),
    });
    if (resolved?.sourceNode.components.instance !== undefined) {
      scope.push(registry.intern(resolved.sourceNode.id));
    }
  }
  return scope;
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
    if (property.component === 'instance' && field === 'variantId')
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
    case 'arrowheads':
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
    sections.arrowheads = effective.components.arrowheads;
    sections.mask |= SECTION_BITS.points;
  }
  if (domains.has('image') && effective.components.image !== undefined) {
    sections.image = effective.components.image;
    sections.mask |= SECTION_BITS.image;
  }
  if (domains.has('text') && effective.components.text !== undefined) {
    sections.text = flattenTextDoc(
      effective.components.text,
      (family, weight, italic) => registry.fontIdFor(family, weight, italic),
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

export function collectInstanceOverrideWire(
  instance: BaseNode,
  graph: SceneGraph,
  registry: DeltaWireRegistry,
  resolution: InstanceOverrideResolutionContext | undefined,
): FlatInstanceOverrides | undefined {
  if (resolution?.blockedInstanceIds?.has(instance.id)) return undefined;
  const properties = instance.components.instanceOverrides?.properties ?? [];
  if (properties.length === 0) return undefined;
  if (!resolution) {
    throw new Error(
      'Normalized instance overrides require a component index and page id',
    );
  }

  const paths: ComponentLayerPath[] = [];
  for (const override of properties) {
    if (
      !paths.some((path) => componentLayerPathsEqual(path, override.layerPath))
    ) {
      paths.push(override.layerPath);
    }
  }
  const records: FlatInstanceOverrideRecord[] = [];
  for (const path of paths) {
    const direct = properties.filter((override) =>
      componentLayerPathsEqual(path, override.layerPath),
    );
    const resolvedSource = sourceForPath(instance, path, graph, resolution);
    if (!resolvedSource) continue;
    const source = resolvedSource.node;
    const effective = materializeInstancePropertyOverrides(
      source,
      path,
      properties,
    );
    records.push({
      sourceId: registry.intern(source.id),
      scope: scopeForPath(instance, path, graph, registry, resolution),
      coreMask: coreMaskFor(direct),
      sections: overrideSections(
        effective,
        direct,
        graph,
        registry,
        resolution,
      ),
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
        effective.components.instance === undefined
          ? 0
          : (() => {
              const dependency = resolveInstanceWireDependency(
                resolvedSource.sourcePageId,
                resolution.components,
                effective,
              );
              return dependency === undefined
                ? 0
                : variantRef(
                    dependency.source.scene,
                    registry,
                    effective.components.instance.variantId,
                  );
            })(),
      cornerRadius: cornerRadiusToWireTuple(effective.components.cornerRadius),
      cornerSmoothing:
        effective.components.cornerSmoothing?.cornerSmoothing ?? 0,
      width: effective.components.transform.width,
      height: effective.components.transform.height,
    });
  }

  const hex = normalizedInstanceOverridesHash(properties).slice(
    'sha256:'.length,
  );
  return {
    hashHigh: Number.parseInt(hex.slice(0, 8), 16) >>> 0,
    hashLow: Number.parseInt(hex.slice(8, 16), 16) >>> 0,
    records,
  };
}

export function measureInstanceOverrides(
  overrides: FlatInstanceOverrides,
): number {
  return (
    INSTANCE_OVERRIDE_HEADER_SIZE +
    overrides.records.reduce(
      (size, record) =>
        size +
        INSTANCE_OVERRIDE_RECORD_SIZE +
        record.scope.length * 4 +
        measureBaseSections(record.sections),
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
    assertU16Count(overrides.records.length, 'instance override'),
    true,
  );
  off += INSTANCE_OVERRIDE_HEADER_SIZE;
  for (const record of overrides.records) {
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
    view.setFloat32(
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
      view.setFloat32(
        off + INSTANCE_OVERRIDE_RECORD_OFFSETS.cornerRadius + index * 4,
        record.cornerRadius[index]!,
        true,
      );
    }
    view.setFloat32(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.cornerSmoothing,
      record.cornerSmoothing,
      true,
    );
    view.setFloat32(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.width,
      record.width,
      true,
    );
    view.setFloat32(
      off + INSTANCE_OVERRIDE_RECORD_OFFSETS.height,
      record.height,
      true,
    );
    off += INSTANCE_OVERRIDE_RECORD_SIZE;
    for (const sourceId of record.scope) {
      view.setUint32(off, sourceId, true);
      off += 4;
    }
    off = encodeBaseSections(view, off, record.sections, registry);
  }
  return off;
}
