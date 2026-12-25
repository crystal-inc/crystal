import { nodeSceneTarget } from '@repo/engine/scene';
import { effectiveSceneGraph } from '@repo/renderer/rendering/helpers/effectiveSceneGraph';
import { notify } from '@repo/ui-kit/feedback/notify';
import { mainCanvasViewState } from '../engine/canvasStateBinding';
import {
  getCurrentCanvasEngine,
  subscribeCurrentCanvasEngine,
} from '../engine/currentCanvasEngine';
import { getCurrentDoc } from '../engine/currentDoc';
import { findScenePage } from '../engine/scenePage';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '../engine/currentLocalScene';
import {
  mainCanvasSession,
  onMainCanvasCovered,
} from '../workspace/currentMainCanvasSession';
import { selectionTargetResolves } from '../workspace/selectionPruning';
import { zoomToNodes } from '../operations/viewport/zoomToNodes';
import {
  sceneSelectionNodeIds,
  sceneSelectionTargets,
} from '../selection/sceneSelection';
import { usePrototypePlayStore } from '../stores/prototypePlay';
import { useToolStore } from '../stores/tools';
import {
  listPrototypeFlows,
  resolvePrototypeFlow,
  type PrototypeFlow,
} from './prototypeFlow';
import { measurePrototypeScreen } from './measurePrototypeScreen';
import { measurePrototypeHotspots } from './prototypeHotspots';
import {
  PrototypePlaySession,
  type PrototypeCamera,
  type PrototypeClock,
  type PrototypePlayDeps,
  type PrototypePlayView,
} from './prototypePlaySession';
import { isPrototypeScreen, type PrototypeScene } from './prototypeTypes';

/**
 * Starting and stopping a play on the MAIN canvas: this module owns the one
 * running `PrototypePlaySession` and wires it to the editor — the page graph,
 * the canvas's LocalScene and play port, the camera, the tool store's
 * presenting switch and the HUD's store. A play ends on Exit / Esc, on Show
 * in editor, when a browser tab covers the canvas, when the page or the canvas
 * changes underneath it, or when its flow start goes away. Switching flows
 * swaps the session and keeps the play: the camera and the selection still go
 * back to what they were before Play.
 */

export const NOTHING_TO_PLAY_MESSAGE =
  'Select a frame to play, or set a flow start in the Prototype tab.';

const browserClock: PrototypeClock = {
  now: () => performance.now(),
  requestFrame: (callback) => {
    const handle = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(handle);
  },
  setTimer: (callback, ms) => {
    const handle = setTimeout(callback, ms);
    return () => clearTimeout(handle);
  },
};

type SessionDeps = Omit<PrototypePlayDeps, 'onView'>;

let running: {
  session: PrototypePlaySession;
  readonly deps: SessionDeps;
  readonly release: () => void;
  readonly restoreSelection: () => void;
} | null = null;

/**
 * Why a play ends. Only an exit (the user's own, or a browser tab opened over
 * the unchanged canvas) puts camera and selection back; Show in editor leaves
 * the camera on the screen it selects; a forced end (the page, graph or canvas
 * changed) leaves both to whatever replaced them.
 */
type StopReason = 'exit' | 'show-in-editor' | 'context-changed';

/**
 * Play a flow on the main canvas. Without `flowStartId`: the flow the
 * selection points at (or the page's first). With it: that flow start, or
 * that screen played as a flow of its own. While a play runs, this switches
 * it to the other flow instead of starting over.
 */
export function playPrototype(flowStartId?: string): boolean {
  const ports = mainCanvasViewState;
  const graph = ports.scene.getState().graph;
  if (running && graph && flowStartId !== undefined) {
    const flow = flowAt(graph, flowStartId);
    return flow ? switchFlow(flow) : false;
  }
  stopPrototype();
  const localScene = getCurrentLocalScene();
  const play = getCurrentCanvasEngine()?.play;
  const doc = getCurrentDoc();
  if (!graph || !localScene || !play || !doc) return false;
  const page = findScenePage(doc, graph);
  const selectionAtStart = sceneSelectionTargets(
    ports.selection.getState().selection,
  );
  const flow =
    flowStartId === undefined
      ? resolvePrototypeFlow(
          graph,
          sceneSelectionNodeIds(ports.selection.getState().selection),
        )
      : flowAt(graph, flowStartId);
  if (!flow) {
    notify(NOTHING_TO_PLAY_MESSAGE);
    return false;
  }
  // The camera before Play: every flow played in this run frames its own
  // start, and the run ends where it began.
  const viewAtStart = (({ x, y, scale }) => ({ x, y, scale }))(
    ports.viewport.getState(),
  );
  const camera: PrototypeCamera = {
    fit: (frameId) => {
      zoomToNodes(doc, [frameId], ports, mainCanvasSession.read()?.session);
      return () => ports.viewport.getState().animateTo(viewAtStart);
    },
  };
  const restoreSelection = () => {
    // Presenting cleared the selection; give the editor back what it had,
    // as far as the graph still holds it.
    if (ports.scene.getState().graph !== graph) return;
    ports.selection.getState().setSelection(
      page
        ? selectionAtStart.filter((target) =>
            selectionTargetResolves(
              {
                pageId: page.id,
                sceneGraph: graph,
                components: doc.componentIndex,
              },
              target,
            ),
          )
        : [],
    );
  };
  const deps: SessionDeps = {
    scene: graph,
    localScene,
    play,
    camera,
    clock: browserClock,
    onEnded: () => stopPrototype(),
    onDeadClick: () => usePrototypePlayStore.getState().flashHotspots(),
    measureHotspots: (nodeIds) =>
      measurePrototypeHotspots(nodeIds, effectiveSceneGraph(graph, localScene)),
    measureScreen: (frameId) =>
      page
        ? measurePrototypeScreen(frameId, {
            pageId: page.id,
            graph,
            localScene,
            components: doc.componentIndex,
            textMetrics:
              mainCanvasSession
                .read()
                ?.session.getTextLayoutMetricsProvider() ?? null,
          })
        : null,
  };
  // Presenting is switched on before the session starts (it clears the
  // selection and holds the tool), and must never outlive a failed start.
  useToolStore.getState().setPresenting(true);
  let session: PrototypePlaySession | null = null;
  try {
    session = startSession(deps, flow);
  } finally {
    if (!session) {
      useToolStore.getState().setPresenting(false);
      restoreSelection();
    }
  }
  if (!session) return false;
  // Anything the play was built on changing underneath ends it: the page,
  // the page's graph, the canvas's LocalScene or the canvas itself.
  const pageAtStart = ports.page.getState().activePageId;
  const engineAtStart = getCurrentCanvasEngine();
  const changed = () => stopPrototype('context-changed');
  const unsubscribePage = ports.page.subscribe((state) => {
    if (state.activePageId !== pageAtStart) changed();
  });
  const unsubscribeGraph = ports.scene.subscribe((state) => {
    if (state.graph !== graph) changed();
  });
  const unsubscribeLocalScene = subscribeCurrentLocalScene(() => {
    if (getCurrentLocalScene() !== localScene) changed();
  });
  const unsubscribeEngine = subscribeCurrentCanvasEngine(() => {
    if (getCurrentCanvasEngine() !== engineAtStart) changed();
  });
  // Covered, the canvas shows nothing to play and its keys belong elsewhere.
  const unsubscribeCovered = onMainCanvasCovered(() => stopPrototype());
  running = {
    session,
    deps,
    release: () => {
      unsubscribePage();
      unsubscribeGraph();
      unsubscribeLocalScene();
      unsubscribeEngine();
      unsubscribeCovered();
    },
    restoreSelection,
  };
  publish(session);
  return true;
}

export function restartPrototypePlay(): void {
  running?.session.restart();
}

/** The HUD's Back: close the top overlay, else return to the previous screen. */
export function backPrototypePlay(): void {
  running?.session.back();
}

/** Outline the hotspots for as long as the player is on, or stop doing so. */
export function togglePrototypeHotspots(): void {
  const store = usePrototypePlayStore.getState();
  store.setHotspotsShown(!store.hotspotsShown);
}

/**
 * Leave the player for the screen on show: the editor selects it and the
 * camera goes to it — where the reason to stop ("this needs fixing") is.
 */
export function showPrototypeScreenInEditor(): void {
  const current = running;
  if (!current) return;
  const screenId = current.session.screenId;
  stopPrototype('show-in-editor');
  const ports = mainCanvasViewState;
  const doc = getCurrentDoc();
  if (ports.scene.getState().graph?.getNode(screenId) === undefined) return;
  ports.selection.getState().setSelection([nodeSceneTarget(screenId)]);
  if (doc) zoomToNodes(doc, [screenId], ports);
}

/**
 * End the running play, if any; the canvas returns to editing. An exit the
 * user asked for (`'exit'`) also animates the camera back and restores the
 * selection; Show in editor and a forced end leave both alone.
 */
export function stopPrototype(reason: StopReason = 'exit'): void {
  const current = running;
  if (!current) return;
  running = null;
  current.release();
  current.session.exit({ restoreCamera: reason === 'exit' });
  useToolStore.getState().setPresenting(false);
  if (reason === 'exit') current.restoreSelection();
  usePrototypePlayStore.getState().setPlaying(null);
}

/** A flow start named by id: its flow, or the screen played as one. */
function flowAt(scene: PrototypeScene, frameId: string): PrototypeFlow | null {
  const flow = listPrototypeFlows(scene).find(
    (candidate) => candidate.frameId === frameId,
  );
  if (flow) return flow;
  const screen = scene.getNode(frameId);
  return isPrototypeScreen(screen) ? { frameId, name: screen!.name } : null;
}

function switchFlow(flow: PrototypeFlow): boolean {
  const current = running!;
  if (current.session.flow.frameId === flow.frameId) {
    current.session.restart();
    return true;
  }
  // One presenter draws at a time: the old session lets go of the canvas
  // (keeping the camera, which the new one reframes) before the new starts.
  current.session.exit({ restoreCamera: false });
  let session: PrototypePlaySession | null = null;
  try {
    session = startSession(current.deps, flow);
  } finally {
    if (!session) stopPrototype();
  }
  if (!session) return false;
  current.session = session;
  publish(session);
  return true;
}

function startSession(
  deps: SessionDeps,
  flow: PrototypeFlow,
): PrototypePlaySession | null {
  let started: PrototypePlaySession | null = null;
  const session = PrototypePlaySession.start(
    {
      ...deps,
      // Views published while the session builds itself arrive before
      // `running` names it; `publish` reads the first one afterwards.
      onView: (view) => {
        if (started && running?.session === started) publishView(flow, view);
      },
    },
    flow,
  );
  started = session;
  return session;
}

function publish(session: PrototypePlaySession): void {
  const view = session.currentView;
  if (view) publishView(session.flow, view);
}

function publishView(flow: PrototypeFlow, view: PrototypePlayView): void {
  usePrototypePlayStore.getState().setPlaying({
    flowStartId: flow.frameId,
    flowName: flow.name,
    ...view,
  });
}
