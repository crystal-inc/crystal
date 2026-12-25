import { nodeSceneTarget } from '@repo/engine/scene';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { revealNode } from '@/features/editor/core/operations/viewport/revealNode';
import { startPrototypeFlow } from '@/features/editor/core/operations/prototype/startPrototypeFlow';
import {
  clearPrototypeFlowStart,
  setPrototypeFlowStart,
} from '@/features/editor/core/operations/prototype/setPrototypeFlowStart';
import { playPrototype } from '@/features/editor/core/prototype/prototypePlayback';
import { usePrototypeScreens } from './usePrototypeScreens';
import { useReportedCommand } from './useReportedCommand';
import { useSceneGraph } from './useSelectedScene';

/** One flow of the page: the screen it starts on and its name. */
export interface PrototypeFlowEntry {
  readonly frameId: string;
  readonly name: string;
  /** The start screen's own name. */
  readonly screenName: string;
}

/** A page screen, as the flow list offers it. */
export interface PrototypeFlowScreen {
  readonly id: string;
  readonly name: string;
}

/** The page's flows (the Prototype tab with nothing selected) and their edits. */
export interface PrototypeFlows {
  /** Every flow start on the page, in page order. */
  readonly flows: readonly PrototypeFlowEntry[];
  /** Screens that start no flow yet: where a new flow can start. */
  readonly screensWithoutFlow: readonly PrototypeFlowScreen[];
  /** How many screens (top-level frames) the page has. */
  readonly screenCount: number;
  /** The last refused edit, shown inline until the next success. */
  readonly failure: string | null;
  /** Start a new flow on `frameId`, named after the next free `Flow N`. */
  start(frameId: string): void;
  rename(frameId: string, name: string): void;
  removeStart(frameId: string): void;
  /** Frame the flow's start screen and select it. */
  reveal(frameId: string): void;
  /** Play the flow starting on `frameId`. */
  play(frameId: string): void;
}

/** The page's flows and screens; see {@link usePrototypeScreens} for when they change. */
export function usePrototypeFlows(): PrototypeFlows {
  const graph = useSceneGraph();
  const doc = useWorkspaceDoc();
  const command = useReportedCommand('prototype-flows');
  const screens = usePrototypeScreens(graph);
  const flows = screens.flatMap(({ id, name, flowName }) =>
    flowName === null
      ? []
      : [{ frameId: id, name: flowName, screenName: name }],
  );
  const screensWithoutFlow = screens.filter(
    ({ flowName }) => flowName === null,
  );

  return {
    flows,
    screensWithoutFlow,
    screenCount: screens.length,
    failure: command.failure,
    start(frameId) {
      void command.run((context) =>
        startPrototypeFlow({ nodeId: frameId }, context),
      );
    },
    rename(frameId, name) {
      void command.run((context) =>
        setPrototypeFlowStart({ nodeId: frameId, name }, context),
      );
    },
    removeStart(frameId) {
      void command.run((context) =>
        clearPrototypeFlowStart({ nodeId: frameId }, context),
      );
    },
    reveal(frameId) {
      revealNode(doc, frameId);
    },
    play(frameId) {
      // A play starts on the flow the selection points at: point it at this
      // one. Leaving the play gives back this selection.
      mainCanvasViewState.selection
        .getState()
        .setSelection([nodeSceneTarget(frameId)]);
      playPrototype();
    },
  };
}
