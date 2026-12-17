import { useMemo } from 'react';
import { useStore } from 'zustand';
import { usePrototypePlayStore } from '@/features/editor/core/stores/prototypePlay';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import {
  listPrototypeFlows,
  type PrototypeFlow,
} from '@/features/editor/core/prototype/prototypeFlow';
import {
  backPrototypePlay,
  playPrototype,
  restartPrototypePlay,
  showPrototypeScreenInEditor,
  stopPrototype,
  togglePrototypeHotspots,
} from '@/features/editor/core/prototype/prototypePlayback';

/** Stable: the player's controls never change identity. */
const controls = {
  /**
   * Play: without an argument, the flow the selection points at (else the
   * page's first, else the selected screen); with a flow start's id (or any
   * screen's), that one. While playing, it switches to that flow.
   */
  play: (flowStartId?: string) => playPrototype(flowStartId),
  restart: restartPrototypePlay,
  back: backPrototypePlay,
  toggleHotspots: togglePrototypeHotspots,
  showInEditor: showPrototypeScreenInEditor,
  exit: () => stopPrototype(),
} as const;

/** The prototype player for components: whether it plays, and its controls. */
export function usePrototypePlay() {
  const playing = usePrototypePlayStore((state) => state.playing);
  return { playing: playing !== null, ...controls } as const;
}

/** What the running play shows (null when nothing plays), for the HUD. */
export function usePrototypePlayView() {
  return usePrototypePlayStore((state) => state.playing);
}

/** The hotspots' visibility: outlined for good (H), and the dead-click flash. */
export function usePrototypeHotspotDisplay() {
  const shown = usePrototypePlayStore((state) => state.hotspotsShown);
  const flash = usePrototypePlayStore((state) => state.hotspotFlash);
  return { shown, flash } as const;
}

const NO_FLOWS: readonly PrototypeFlow[] = [];

/**
 * The flows of the page being played (the main canvas's), in page order —
 * what the HUD's flow switcher offers. Follows the page as it changes.
 */
export function usePrototypePlayFlows(): readonly PrototypeFlow[] {
  const graph = useStore(mainCanvasViewState.scene, (state) => state.graph);
  const version = useStore(mainCanvasViewState.scene, (state) => state.version);
  return useMemo(
    () => (graph ? listPrototypeFlows(graph) : NO_FLOWS),
    // `version` is the graph's change counter: the list is re-read on change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, version],
  );
}
