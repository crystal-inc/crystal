import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { SceneGraph } from '@repo/engine/scene';
import {
  MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
  type PrototypeFlowStart,
  type PrototypeInteraction,
} from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { nodeSceneTarget } from '@repo/engine/scene';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { PROTOTYPE_LABEL } from '@/features/editor/core/operations/prototype/commitPrototype';
import { addPrototypeInteraction } from '@/features/editor/core/operations/prototype/addPrototypeInteraction';
import { updatePrototypeInteraction } from '@/features/editor/core/operations/prototype/updatePrototypeInteraction';
import { removePrototypeInteraction } from '@/features/editor/core/operations/prototype/removePrototypeInteraction';
import {
  clearPrototypeFlowStart,
  setPrototypeFlowStart,
} from '@/features/editor/core/operations/prototype/setPrototypeFlowStart';
import {
  withPrototypeInteractionUpdated,
  type PrototypeInteractionPatch,
} from '@/features/editor/core/operations/prototype/prototypeInteractionList';
import {
  listPrototypeScreens,
  type PrototypeScreen,
} from '@/features/editor/core/operations/prototype/prototypeScreens';
import {
  isPrototypeScreen,
  prototypeOf,
  rootOf,
} from '@/features/editor/core/prototype/prototypeTypes';
import type { PropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import { startPrototypeFlow } from '@/features/editor/core/operations/prototype/startPrototypeFlow';
import { useReportedCommand } from './useReportedCommand';
import { usePrototypeFocus } from './usePrototypeFocus';
import { useSceneGraph } from './useSelectedScene';

const NO_INTERACTIONS: readonly PrototypeInteraction[] = [];

/** What the Prototype tab shows for the selection and the edits it offers. */
export interface PrototypeInteractions {
  /** The single concrete layer edited here; `undefined` for any other selection. */
  readonly nodeId: string | undefined;
  readonly interactions: readonly PrototypeInteraction[];
  /** The engine lets this edit reach the layer (not a slice or an instance layer); a lock guards only the canvas. */
  readonly editable: boolean;
  /**
   * The single target is a layer INSIDE an instance. The player runs only what
   * sits on the instance itself (a click lands on the instance), so nothing is
   * offered here. An instance root is an ordinary, editable layer.
   */
  readonly insideInstance: boolean;
  /** The layer is a screen (a top-level frame), so it can start a flow. */
  readonly isScreen: boolean;
  readonly flowStart: PrototypeFlowStart | undefined;
  /** Top-level frames on the page — where an interaction can lead. */
  readonly screens: readonly PrototypeScreen[];
  /** The screen the layer sits on (itself for a screen), or `null`. */
  readonly ownScreen: PrototypeScreen | null;
  readonly canAdd: boolean;
  /** The last refused edit, shown inline until the next success. */
  readonly failure: string | null;
  add(): void;
  update(interactionId: string, patch: PrototypeInteractionPatch): void;
  /**
   * The same edit, for a field gesture (a scrubbed duration or delay): it
   * previews through the live-edit overlay and lands as one undo step on
   * release; a discrete edit commits at once.
   */
  updateLive(interactionId: string, patch: PrototypeInteractionPatch): void;
  remove(interactionId: string): void;
  /** Rename the flow starting here, or (`null`) stop starting one. */
  setFlowStart(name: string | null): void;
  /** Start a flow here, named after the page's next free `Flow N`. */
  startFlow(): void;
  /** The screen a new interaction leads to: the first screen that is not the layer's own. */
  readonly defaultTarget: string | null;
}

/** The single selected layer's prototype — its interactions and flow start — and their edits. */
export function usePrototypeInteractions(
  selection: PropertyPanelSelection,
): PrototypeInteractions {
  const command = useReportedCommand(selection.key);
  const liveEdit = useLiveEditSession();
  const { focus } = usePrototypeFocus();
  const graph = useSceneGraph();
  const single =
    selection.targets.length === 1 ? selection.targets[0] : undefined;
  const nodeId =
    single?.target.kind === 'node' ? single.target.nodeId : undefined;
  const insideInstance = single?.target.kind === 'instance-layer';
  const editable =
    nodeId !== undefined &&
    selection.property(PROPERTY_TARGET.prototype.interactions).decision.enabled;
  const component = prototypeOf(single?.node);
  const interactions = component?.interactions ?? NO_INTERACTIONS;
  const isScreen = nodeId !== undefined && isPrototypeScreen(single?.node);

  const { screens, ownScreen } = usePrototypeDestinations(graph, nodeId);
  const defaultTarget = screens.find(({ id }) => id !== ownScreen)?.id ?? null;

  return {
    nodeId,
    interactions,
    editable,
    insideInstance,
    isScreen,
    flowStart: component?.flowStart,
    screens,
    ownScreen: screens.find(({ id }) => id === ownScreen) ?? null,
    canAdd:
      editable && interactions.length < MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
    failure: command.failure,
    defaultTarget,
    add() {
      if (!editable || !nodeId) return;
      // The new interaction opens at once, as one drawn on the canvas does.
      void command.run(async (context) => {
        const result = await addPrototypeInteraction(
          { nodeId, frameId: defaultTarget },
          context,
        );
        if (result.ok && result.data)
          focus({ nodeId, interactionId: result.data.interactionId });
        return result;
      });
    },
    update(interactionId, patch) {
      if (!editable || !nodeId) return;
      void command.run((context) =>
        updatePrototypeInteraction({ nodeId, interactionId, patch }, context),
      );
    },
    updateLive(interactionId, patch) {
      if (!editable || !nodeId || !graph) return;
      // The committed list, not the previewed one: each gesture frame
      // re-derives the whole list from the state the gesture started from.
      const current = prototypeOf(graph.getNode(nodeId))?.interactions ?? [];
      const next = withPrototypeInteractionUpdated(
        current,
        interactionId,
        patch,
      );
      if (!next) return;
      liveEdit.write(PROTOTYPE_LABEL.editInteraction, [
        createSetPropertyIntent(
          nodeSceneTarget(nodeId),
          PROPERTY_TARGET.prototype.interactions,
          [...next],
        ),
      ]);
    },
    remove(interactionId) {
      if (!editable || !nodeId) return;
      void command.run((context) =>
        removePrototypeInteraction({ nodeId, interactionId }, context),
      );
    },
    setFlowStart(name) {
      if (!editable || !nodeId) return;
      void command.run((context) =>
        name === null
          ? clearPrototypeFlowStart({ nodeId }, context)
          : setPrototypeFlowStart({ nodeId, name }, context),
      );
    },
    startFlow() {
      if (!editable || !nodeId) return;
      void command.run((context) => startPrototypeFlow({ nodeId }, context));
    },
  };
}

const FIELD = '\u0001';
const ENTRY = '\u0002';

/**
 * The page's screens and the screen holding `nodeId`, re-read on every graph
 * batch but re-rendering only when either actually changed — a screen added,
 * removed, renamed or reordered, or the layer moved to another screen. An
 * edit anywhere else on a large page costs one pass over the roots, not a
 * render of the tab.
 */
function usePrototypeDestinations(
  graph: SceneGraph | null,
  nodeId: string | undefined,
): { screens: readonly PrototypeScreen[]; ownScreen: string | null } {
  const subscribe = useCallback(
    (notify: () => void) => graph?.subscribeAll(notify) ?? (() => {}),
    [graph],
  );
  const key = useSyncExternalStore(subscribe, () => {
    if (!graph) return '';
    // The screen holding the layer is never a sensible default destination.
    const own = nodeId === undefined ? '' : (rootOf(graph, nodeId) ?? '');
    const screens = listPrototypeScreens(graph)
      .map(({ id, name }) => `${id}${FIELD}${name}`)
      .join(ENTRY);
    return `${own}${ENTRY}${screens}`;
  });
  return useMemo(() => {
    const [own = '', ...entries] = key.split(ENTRY);
    return {
      ownScreen: own === '' ? null : own,
      screens: entries
        .filter((entry) => entry !== '')
        .map((entry) => {
          const [id = '', name = ''] = entry.split(FIELD);
          return { id, name };
        }),
    };
  }, [key]);
}
