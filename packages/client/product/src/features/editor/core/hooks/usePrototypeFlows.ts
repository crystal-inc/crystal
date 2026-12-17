import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { nodeSceneTarget, type SceneGraph } from '@repo/engine/scene';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { revealNode } from '@/features/editor/core/operations/viewport/revealNode';
import { startPrototypeFlow } from '@/features/editor/core/operations/prototype/startPrototypeFlow';
import {
  clearPrototypeFlowStart,
  setPrototypeFlowStart,
} from '@/features/editor/core/operations/prototype/setPrototypeFlowStart';
import { listPrototypeScreens } from '@/features/editor/core/operations/prototype/prototypeScreens';
import { prototypeOf } from '@/features/editor/core/prototype/prototypeTypes';
import { playPrototype } from '@/features/editor/core/prototype/prototypePlayback';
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

const FIELD = '\u0001';
const ENTRY = '\u0002';

/**
 * The page's flows and screens, re-read on every graph batch but re-rendering
 * only when a screen or a flow start changed — an edit inside a screen costs
 * one pass over the roots, not a render of the list.
 */
export function usePrototypeFlows(): PrototypeFlows {
  const graph = useSceneGraph();
  const doc = useWorkspaceDoc();
  const command = useReportedCommand('prototype-flows');
  const key = usePageFlowsKey(graph);
  const { flows, screens } = useMemo(() => parseKey(key), [key]);
  const screensWithoutFlow = useMemo(
    () => screens.filter(({ flow }) => flow === null),
    [screens],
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

function usePageFlowsKey(graph: SceneGraph | null): string {
  const subscribe = useCallback(
    (notify: () => void) => graph?.subscribeAll(notify) ?? (() => {}),
    [graph],
  );
  return useSyncExternalStore(subscribe, () => {
    if (!graph) return '';
    return listPrototypeScreens(graph)
      .map(({ id, name }) => {
        const flow = prototypeOf(graph.getNode(id))?.flowStart?.name;
        // A screen with no flow start carries an empty third field.
        return [id, name, flow === undefined ? '' : `=${flow}`].join(FIELD);
      })
      .join(ENTRY);
  });
}

function parseKey(key: string): {
  flows: PrototypeFlowEntry[];
  screens: (PrototypeFlowScreen & { flow: string | null })[];
} {
  const screens = key
    .split(ENTRY)
    .filter((entry) => entry !== '')
    .map((entry) => {
      const [id = '', name = '', flow = ''] = entry.split(FIELD);
      return { id, name, flow: flow === '' ? null : flow.slice(1) };
    });
  const flows = screens.flatMap(({ id, name, flow }) =>
    flow === null ? [] : [{ frameId: id, name: flow, screenName: name }],
  );
  return { flows, screens };
}
