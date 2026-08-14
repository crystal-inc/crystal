import {
  resolveEditDecision,
  type EditTargetContext,
  type PropertyTarget,
  type SelectionCapabilityVisibility,
} from '@repo/engine/nodes';
import { nodeSceneTarget, type SceneGraphLike } from '@repo/engine/scene';
import {
  ALL_HANDLES_MASK,
  handleMaskForNode,
} from '../rendering/helpers/selectionGeometry';

export type SelectionControl =
  | 'outline'
  | 'resize'
  | 'rotation'
  | 'cornerRadius'
  | 'sizeBadge';

export interface SelectionControlState {
  readonly enabled: boolean;
  readonly visible: boolean;
}

export interface SelectionAffordances {
  readonly outline: SelectionControlState;
  readonly resize: SelectionControlState & { readonly handleMask: number };
  readonly rotation: SelectionControlState;
  readonly cornerRadius: SelectionControlState;
  readonly sizeBadge: SelectionControlState;
}

export type SelectionVisibility = Partial<
  Readonly<Record<SelectionControl, boolean>>
>;

/**
 * Drag creation is default-deny: adding a new selection control makes this
 * exhaustive record fail type checking until its creation visibility is chosen.
 */
export const CREATION_SELECTION_VISIBILITY = {
  outline: true,
  resize: true,
  rotation: false,
  cornerRadius: false,
  sizeBadge: true,
} as const satisfies Readonly<Record<SelectionControl, boolean>>;

export interface ResolveSelectionAffordancesInput {
  readonly targets: readonly EditTargetContext[];
  readonly visibility?: SelectionVisibility;
}

/** Map Engine capability names onto Renderer-owned control names once. */
export function selectionVisibilityFromCapabilities(
  capabilities: SelectionCapabilityVisibility,
): SelectionVisibility {
  return {
    ...(capabilities.resize === undefined
      ? {}
      : { resize: capabilities.resize }),
    ...(capabilities.rotate === undefined
      ? {}
      : { rotation: capabilities.rotate }),
  };
}

export const SELECTION_CONTROL_PROPERTIES = {
  resize: {
    kind: 'component-field',
    component: 'transform',
    path: ['width'],
  },
  rotation: {
    kind: 'component-field',
    component: 'transform',
    path: ['rotation'],
  },
  cornerRadius: {
    kind: 'component-field',
    component: 'cornerRadius',
    path: ['cornerRadius'],
  },
} as const satisfies Record<
  'resize' | 'rotation' | 'cornerRadius',
  PropertyTarget
>;

function propertyControl(
  property: PropertyTarget,
  targets: readonly EditTargetContext[],
  requestedVisible: boolean | undefined,
): SelectionControlState {
  const enabled = resolveEditDecision({ property, targets }).enabled;
  return {
    enabled,
    visible: enabled && requestedVisible !== false,
  };
}

/** One policy result shared by selection drawing, hit testing and accessibility. */
export function resolveSelectionAffordances({
  targets,
  visibility = {},
}: ResolveSelectionAffordancesInput): SelectionAffordances {
  const resize = propertyControl(
    SELECTION_CONTROL_PROPERTIES.resize,
    targets,
    visibility.resize,
  );
  const showsSizeBadgeByDefault = targets.every(
    ({ target }) => target.kind === 'node',
  );
  const handleMask =
    targets.length === 1
      ? handleMaskForNode(targets[0]!.node)
      : ALL_HANDLES_MASK;
  return {
    outline: { enabled: true, visible: visibility.outline !== false },
    resize: { ...resize, handleMask },
    rotation: propertyControl(
      SELECTION_CONTROL_PROPERTIES.rotation,
      targets,
      visibility.rotation,
    ),
    cornerRadius: propertyControl(
      SELECTION_CONTROL_PROPERTIES.cornerRadius,
      targets,
      visibility.cornerRadius,
    ),
    sizeBadge: {
      enabled: true,
      visible: visibility.sizeBadge ?? showsSizeBadgeByDefault,
    },
  };
}

/** Concrete-node adapter shared by chrome, hit testing, and accessibility. */
export function resolveNodeSelectionAffordances(
  graph: SceneGraphLike,
  nodeIds: Iterable<string>,
  visibility?: SelectionVisibility,
  targetContexts?: readonly EditTargetContext[],
): SelectionAffordances {
  if (targetContexts) {
    return resolveSelectionAffordances({
      targets: targetContexts,
      visibility,
    });
  }
  const targets: EditTargetContext[] = [];
  for (const nodeId of nodeIds) {
    const node = graph.getNode(nodeId);
    if (node) targets.push({ target: nodeSceneTarget(nodeId), node });
  }
  return resolveSelectionAffordances({ targets, visibility });
}
