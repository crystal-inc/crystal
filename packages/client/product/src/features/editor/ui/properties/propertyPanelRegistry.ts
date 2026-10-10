import { createCacheScope, measureDevWork } from '@repo/shared';
import {
  propertyTargetKey,
  resolvePropertyAvailability,
  preparePropertyAvailability,
  type PropertyAvailability,
  type EditTargetContext,
  type PropertyTarget,
} from '@repo/engine/nodes';
import { sceneTargetKey, type ResolvedSceneTarget } from '@repo/engine/scene';
import { PROPERTY_TARGET } from './propertyTargets';

export type PropertyPanelSectionId =
  | 'transform'
  | 'layoutGrid'
  | 'radialShape'
  | 'layoutChild'
  | 'fill'
  | 'stroke'
  | 'cornerRadius'
  | 'text'
  | 'effects'
  | 'appearance'
  | 'arrowheads'
  | 'image'
  | 'export';

export interface PropertyPanelSectionDefinition {
  readonly id: PropertyPanelSectionId;
  readonly properties: readonly PropertyTarget[];
}

export type PanelPropertyAvailability = PropertyAvailability;

export interface PropertyPanelSectionState {
  readonly id: PropertyPanelSectionId;
  readonly enabled: boolean;
}

export interface PropertyPanelSelection {
  /** Explicit immutable presentation/readout split; omitted means supplied snapshot. */
  readonly positionSource?: 'snapshot' | 'canonical';
  readonly targets: readonly ResolvedSceneTarget[];
  readonly nodes: readonly ResolvedSceneTarget['node'][];
  readonly nodeIds: readonly string[];
  readonly bindingNodeId: string | undefined;
  readonly key: string;
  readonly sections: readonly PropertyPanelSectionState[];
  property(property: PropertyTarget): PanelPropertyAvailability;
}

export interface OwnedPropertyPanelSelection extends PropertyPanelSelection {
  readonly disposed: boolean;
  dispose(): void;
}

/** Product owns only section order and the canonical properties each section presents. */
export const PROPERTY_PANEL_SECTIONS = [
  {
    id: 'transform',
    properties: [
      PROPERTY_TARGET.transform.x,
      PROPERTY_TARGET.transform.y,
      PROPERTY_TARGET.transform.width,
      PROPERTY_TARGET.transform.height,
      PROPERTY_TARGET.transform.rotation,
      PROPERTY_TARGET.transform.flipHorizontal,
      PROPERTY_TARGET.children.clipContent,
    ],
  },
  {
    id: 'layoutGrid',
    properties: [PROPERTY_TARGET.layoutGrids],
  },
  {
    id: 'radialShape',
    properties: [PROPERTY_TARGET.radialShape.pointCount],
  },
  {
    id: 'layoutChild',
    properties: [PROPERTY_TARGET.layoutChild.participation],
  },
  {
    id: 'fill',
    properties: [PROPERTY_TARGET.fills],
  },
  {
    id: 'stroke',
    properties: [PROPERTY_TARGET.strokes],
  },
  {
    id: 'cornerRadius',
    properties: [PROPERTY_TARGET.cornerRadius],
  },
  {
    id: 'text',
    properties: [
      PROPERTY_TARGET.text.content,
      PROPERTY_TARGET.text.verticalAlign,
      PROPERTY_TARGET.text.autoResize,
      PROPERTY_TARGET.text.maxLines,
    ],
  },
  {
    id: 'effects',
    properties: [PROPERTY_TARGET.effects],
  },
  {
    id: 'appearance',
    properties: [PROPERTY_TARGET.appearance.opacity],
  },
  {
    id: 'arrowheads',
    properties: [PROPERTY_TARGET.arrowheads.start],
  },
  {
    id: 'image',
    properties: [PROPERTY_TARGET.image.src],
  },
  {
    id: 'export',
    properties: [PROPERTY_TARGET.exportSettings],
  },
] as const satisfies readonly PropertyPanelSectionDefinition[];

/** Availability is support plus the exact Engine decision; mixed values are separate. */
export function resolvePanelProperty(
  targets: readonly EditTargetContext[],
  property: PropertyTarget,
): PanelPropertyAvailability {
  return measureDevWork(
    'inspector.property-availability',
    () => resolvePropertyAvailability({ property, targets }),
    () => ({ targets: targets.length }),
  );
}

/** Hide unsupported sections; keep supported-but-restricted sections disabled. */
function collectSections(
  resolve: (property: PropertyTarget) => PanelPropertyAvailability,
): readonly PropertyPanelSectionState[] {
  return PROPERTY_PANEL_SECTIONS.flatMap((section) => {
    const properties = section.properties.map(resolve);
    const supported = properties.filter(({ supported }) => supported);
    return supported.length === 0
      ? []
      : [
          {
            id: section.id,
            enabled: supported.some(({ decision }) => decision.enabled),
          },
        ];
  });
}

/** Build the immutable presentation model every panel section consumes. */
export function createPropertyPanelSelection(
  targets: readonly ResolvedSceneTarget[],
  positionSource: 'snapshot' | 'canonical' = 'snapshot',
): OwnedPropertyPanelSelection {
  // Owner: this immutable selection model. Property keys are bounded by the
  // schema and requested collection rows; one section list and policy closure.
  // The mounted inspector disposes on replacement/unmount. Saved readers retain
  // their immutable inputs, but disposed models never retain derived answers.
  const scope = createCacheScope();
  const properties = scope.map<string, PanelPropertyAvailability>();
  const sections = scope.slot<readonly PropertyPanelSectionState[] | undefined>(
    undefined,
  );
  const resolveSelection = scope.slot<
    ReturnType<typeof preparePropertyAvailability> | undefined
  >(undefined);
  const property = (target: PropertyTarget): PanelPropertyAvailability => {
    if (scope.disposed) return resolvePanelProperty(targets, target);
    const key = propertyTargetKey(target);
    const cached = properties.get(key);
    if (cached) return cached;
    const prepared = resolveSelection.current;
    const availability = prepared
      ? measureDevWork(
          'inspector.property-availability',
          () => prepared(target),
          () => ({ targets: targets.length }),
        )
      : resolvePanelProperty(targets, target);
    properties.set(key, availability);
    return availability;
  };
  const nodeIds = targets.flatMap(({ target }) =>
    target.kind === 'node' ? [target.nodeId] : [],
  );
  return {
    get disposed() {
      return scope.disposed;
    },
    dispose: () => scope.dispose(),
    positionSource,
    targets,
    nodes: targets.map(({ node }) => node),
    nodeIds,
    bindingNodeId:
      targets.length === 1 && nodeIds.length === 1 ? nodeIds[0] : undefined,
    key: targets.map(({ target }) => sceneTargetKey(target)).join('\n'),
    // Style projections may consume just one property. Do not derive every
    // section until requested; section discovery and fields share this snapshot's
    // decisions. Callers recreate the model when effective targets change.
    get sections() {
      if (scope.disposed)
        return collectSections((target) =>
          resolvePanelProperty(targets, target),
        );
      if (sections.current) return sections.current;
      // Section discovery asks about many properties of the same immutable
      // selection. Compile its decision inputs once; a single-property style
      // reader still uses the ordinary exact-target decision.
      resolveSelection.current = measureDevWork(
        'inspector.prepare-property-policy',
        () => preparePropertyAvailability(targets),
        () => ({ targets: targets.length }),
      );
      return (sections.current = collectSections(property));
    },
    property,
  };
}
