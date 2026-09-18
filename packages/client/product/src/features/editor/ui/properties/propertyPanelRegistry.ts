import {
  propertyTargetKey,
  resolveEditDecision,
  type EditDecision,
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

export interface PanelPropertyAvailability {
  readonly supported: boolean;
  readonly decision: EditDecision;
}

export interface PropertyPanelSectionState {
  readonly id: PropertyPanelSectionId;
  readonly enabled: boolean;
}

export interface PropertyPanelSelection {
  readonly targets: readonly ResolvedSceneTarget[];
  readonly nodes: readonly ResolvedSceneTarget['node'][];
  readonly nodeIds: readonly string[];
  readonly bindingNodeId: string | undefined;
  readonly key: string;
  readonly sections: readonly PropertyPanelSectionState[];
  property(property: PropertyTarget): PanelPropertyAvailability;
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
  const decisions = targets.map((target) =>
    resolveEditDecision({ property, targets: [target] }),
  );
  return {
    supported:
      decisions.length > 0 &&
      decisions.every(
        (decision) => decision.enabled || decision.reason !== 'unsupported',
      ),
    decision: resolveEditDecision({ property, targets }),
  };
}

/** Hide unsupported sections; keep supported-but-restricted sections disabled. */
export function resolvePropertyPanelSections(
  targets: readonly EditTargetContext[],
): readonly PropertyPanelSectionState[] {
  return PROPERTY_PANEL_SECTIONS.flatMap((section) => {
    const properties = section.properties.map((property) =>
      resolvePanelProperty(targets, property),
    );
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
): PropertyPanelSelection {
  const properties = new Map<string, PanelPropertyAvailability>();
  const nodeIds = targets.flatMap(({ target }) =>
    target.kind === 'node' ? [target.nodeId] : [],
  );
  return {
    targets,
    nodes: targets.map(({ node }) => node),
    nodeIds,
    bindingNodeId:
      targets.length === 1 && nodeIds.length === 1 ? nodeIds[0] : undefined,
    key: targets.map(({ target }) => sceneTargetKey(target)).join('\n'),
    sections: resolvePropertyPanelSections(targets),
    property: (property) => {
      const key = propertyTargetKey(property);
      const cached = properties.get(key);
      if (cached) return cached;
      const availability = resolvePanelProperty(targets, property);
      properties.set(key, availability);
      return availability;
    },
  };
}
