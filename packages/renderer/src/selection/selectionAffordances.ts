import {
  resolveEditDecision,
  type EditTargetContext,
  type PropertyTarget,
  type SelectionCapabilityVisibility,
} from '@repo/engine/nodes';
import {
  isLockedOnCanvas,
  isTargetLockedOnCanvas,
  nodeSceneTarget,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { GestureKind } from '../core/PresenceProvider';
import {
  ALL_HANDLES_MASK,
  handleMaskForNode,
} from '../rendering/helpers/selectionGeometry';

export type SelectionControl =
  'outline' | 'resize' | 'rotation' | 'cornerRadius' | 'sizeBadge';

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

/**
 * A move shows none of it. Every control here describes the element being
 * carried (where its edges are, how big it is, what could be grabbed on it)
 * and all of that is under the pointer where the user can already see it. What
 * says where the element is GOING is not a selection control and is not
 * governed by this record: the snap guides, the measurements between elements
 * and the drop-target highlight all stay.
 *
 * A resize or a rotate deliberately has no profile of its own. Those gestures
 * are performed BY one of these controls, and a handle that vanished under the
 * cursor holding it would be worse than the clutter it removed.
 */
export const MOVE_SELECTION_VISIBILITY = {
  outline: false,
  resize: false,
  rotation: false,
  cornerRadius: false,
  sizeBadge: false,
} as const satisfies Readonly<Record<SelectionControl, boolean>>;

/**
 * Which profile each gesture selects, stated once and exhaustively.
 *
 * The two profiles above are exhaustive over `SelectionControl`, so a new
 * CONTROL cannot be added without deciding what each gesture does with it. This
 * is the dual: exhaustive over `GestureKind`, so a new GESTURE cannot be added
 * without deciding which controls it shows. `undefined` is the answer for the
 * gestures that change nothing, and it is now a stated answer rather than a
 * fall-through nobody chose.
 */
export const SELECTION_VISIBILITY_BY_GESTURE = {
  drag: MOVE_SELECTION_VISIBILITY,
  creation: CREATION_SELECTION_VISIBILITY,
  resize: undefined,
  rotate: undefined,
  scale: undefined,
  'local-transform': undefined,
  'corner-radius': undefined,
} as const satisfies Readonly<
  Record<GestureKind, SelectionVisibility | undefined>
>;

/**
 * Does a gesture profile draw the selection frame at all?
 *
 * Whole-selection rather than per-scope, and that is why it is a function of
 * the profile alone: a node's own capabilities never speak about the outline
 * (`selectionVisibilityFromCapabilities` maps only `resize` and `rotation`), so
 * the profile is its only source and every scope of one selection shares it.
 *
 * `resolveSelectionAffordances` answers its `outline` field from here, and the
 * selection collector reads it directly for the multi-member light outlines
 * that never reach an affordance record: one statement of the rule, so the
 * frame drawn round the whole selection and the frames drawn round its members
 * cannot disagree about whether they are drawn.
 */
export function selectionOutlineVisible(
  visibility: SelectionVisibility = {},
): boolean {
  return visibility.outline !== false;
}

export interface ResolveSelectionAffordancesInput {
  readonly targets: readonly EditTargetContext[];
  readonly visibility?: SelectionVisibility;
  /**
   * A target is locked, or inside a locked layer (the engine's
   * `isLockedOnCanvas`). The canvas then offers no control that changes it:
   * a lock protects the canvas, while the property decision behind each
   * control answers for the panel and never consults a lock.
   */
  readonly lockedOnCanvas?: boolean;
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
  lockedOnCanvas: boolean,
): SelectionControlState {
  const enabled =
    !lockedOnCanvas && resolveEditDecision({ property, targets }).enabled;
  return {
    enabled,
    visible: enabled && requestedVisible !== false,
  };
}

/** One policy result shared by selection drawing, hit testing and accessibility. */
export function resolveSelectionAffordances({
  targets,
  visibility = {},
  lockedOnCanvas = false,
}: ResolveSelectionAffordancesInput): SelectionAffordances {
  const resize = propertyControl(
    SELECTION_CONTROL_PROPERTIES.resize,
    targets,
    visibility.resize,
    lockedOnCanvas,
  );
  const showsSizeBadgeByDefault = targets.every(
    ({ target }) => target.kind === 'node',
  );
  const handleMask =
    targets.length === 1
      ? handleMaskForNode(targets[0]!.node)
      : ALL_HANDLES_MASK;
  return {
    outline: { enabled: true, visible: selectionOutlineVisible(visibility) },
    resize: { ...resize, handleMask },
    rotation: propertyControl(
      SELECTION_CONTROL_PROPERTIES.rotation,
      targets,
      visibility.rotation,
      lockedOnCanvas,
    ),
    cornerRadius: propertyControl(
      SELECTION_CONTROL_PROPERTIES.cornerRadius,
      targets,
      visibility.cornerRadius,
      lockedOnCanvas,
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
      lockedOnCanvas: targetContexts.some(({ target }) =>
        isTargetLockedOnCanvas(graph, target),
      ),
    });
  }
  const targets: EditTargetContext[] = [];
  let lockedOnCanvas = false;
  for (const nodeId of nodeIds) {
    const node = graph.getNode(nodeId);
    if (!node) continue;
    targets.push({ target: nodeSceneTarget(nodeId), node });
    lockedOnCanvas ||= isLockedOnCanvas(graph, nodeId);
  }
  return resolveSelectionAffordances({ targets, visibility, lockedOnCanvas });
}
