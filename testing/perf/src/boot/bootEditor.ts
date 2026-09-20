import { WorkspaceDoc } from '@repo/workspace';
import type { ViewportState } from '@repo/engine/geometry';
import {
  attachSceneGraph,
  createRenderCoreEngine,
  createStateProvider,
  presenceProvider,
  clearLocalPresence,
  setCurrentDoc,
} from '@repo/product/editor-engine';
import { installJsdomStubs } from '../env/jsdomSetup';
import { createFrameQueue } from '../env/frameQueue';
import { resetModuleGlobals } from '../env/resetGlobals';
import { createRecordingHost, type HostCounts } from '../host/recordingHost';

export interface BootedEditor {
  /** The document every gesture commits into. */
  doc: WorkspaceDoc;
  /** The element the engine sizes its surface from and reads pointer input on. */
  canvas: HTMLCanvasElement;
  /** Live counters — the same object across the whole run; never replaced. */
  counts: HostCounts;
  /** Run exactly `n` animation frames. Returns how many callbacks ran. */
  flushFrames(n?: number): number;
  /** Callbacks queued but not yet run — 0 means the loop has gone back to sleep. */
  pending(): number;
  /**
   * Move the camera directly, through the exact `CanvasStateProvider` the
   * engine was `init`-ed with — the same interface `NavigationHandler`'s real
   * wheel/pinch handling calls, invoked here instead of synthesizing the
   * wheel deltas that would be needed to land on an EXACT `x`/`y`/`scale`.
   * `ViewportManager` reads it back on the next frame, same as a real gesture.
   */
  setViewport(viewport: Partial<ViewportState>): void;
  /**
   * Select a tool directly, through the exact `CanvasStateProvider` the
   * engine was `init`-ed with — the same interface `useToolShortcuts` (the
   * real `r` -> rectangle keybinding) would write through, one layer lower.
   * That hook is mounted only by `Toolbar.tsx` (React), which `bootEditor`
   * never renders, so this is the seam a headless caller has to use instead
   * — not a bypass, since `setActiveTool`/`setActiveSubTool` are the same
   * calls the hook itself makes.
   */
  setTool(tool: string, subTool?: string): void;
  /** Zero every counter in place, so a later flush measures only what follows. */
  resetCounters(): void;
  destroy(): Promise<void>;
}

/**
 * Boot the REAL editor headlessly: the product's own `CanvasStateProvider`
 * over a real `WorkspaceDoc`, the product's own `PresenceProvider`, the
 * product's own plugin registration, and a `RenderCoreHost` that counts what
 * crosses the seam instead of rasterizing it.
 *
 * Everything this module supplies is an interface the editor already injects —
 * the host, the canvas, the container. It constructs no engine internal:
 * `createRenderCoreEngine` owns which plugins exist and in what order,
 * and `RenderCoreCanvasEngine.init` owns the delta serializer, the chrome
 * producer, the presence bridge, the graph binding, the dirty tracker and the
 * frame driver. A harness that assembled those itself would be measuring its
 * own assembly.
 *
 * `clientId` is pinned so two runs of the same scenario produce the same Yjs
 * bytes — an unpinned client id changes the varint width baked into every
 * scalar write, which moves delta byte counts without any product change.
 *
 * The document is `createEphemeral`, a PRODUCTION factory (not the test-only
 * `@repo/workspace/testing` subpath): unpooled and unpersisted, so no
 * IndexedDB provider attaches and two boots of the same `workspaceId` are
 * independent documents.
 */
export async function bootEditor(opts: {
  workspaceId: string;
  width: number;
  height: number;
  dpr: number;
}): Promise<BootedEditor> {
  const surface = installJsdomStubs({
    width: opts.width,
    height: opts.height,
    dpr: opts.dpr,
  });
  // Before anything READS product state. (`installJsdomStubs` runs first only
  // because resetting the theme store writes through zustand's `persist`, which
  // wants a DOM; it touches no product state itself.)
  //
  // `destroy()` unwinds only what this module published; the editor's own
  // module-scoped singletons — the nine stores the engine observes, the
  // creation-property memory, the theme memo — survive a boot/destroy cycle,
  // and a vitest worker runs many boots in one process. Measured: without this,
  // a second run of one script reported chromeBytes 0 where the first reported
  // 270, purely because it booted into the camera the first run left panned.
  resetModuleGlobals();
  // Installed BEFORE the engine exists: `init` drives a frame and arms the loop
  // synchronously, so a queue installed afterwards would miss the first
  // `requestAnimationFrame` and `flushFrames` would never reach that frame.
  const frameQueue = createFrameQueue();

  let doc: WorkspaceDoc;
  try {
    doc = await WorkspaceDoc.createEphemeral({
      workspaceId: opts.workspaceId,
      workspaceName: opts.workspaceId,
      clientId: 1,
    });
  } catch (error) {
    frameQueue.restore();
    surface.restore();
    throw error;
  }

  // The two module-level publications `useBootstrapWorkspace` makes for the
  // state provider to resolve a document and a scene. `getActivePageId`
  // resolves through `findScenePage`, so the active-page store needs no seeding
  // for the mounted page to be the answer.
  setCurrentDoc(doc);
  const page = doc.getPages()[0];
  if (!page) {
    setCurrentDoc(null);
    await doc.destroy();
    frameQueue.restore();
    surface.restore();
    throw new Error('bootEditor: the workspace document produced no pages');
  }
  const detachScene = attachSceneGraph(page.sceneGraph);

  const { host, counts, reset } = createRecordingHost();
  const engine = createRenderCoreEngine(host, surface.canvas);
  const state = createStateProvider();

  try {
    engine.init(surface.container, state, presenceProvider);
  } catch (error) {
    // Unwinds exactly what `destroy()` below unwinds, in the same order. A
    // partial `init` can have subscribed to presence AND written a local key
    // before it threw, so skipping `clearLocalPresence` here would leak that
    // presence into the next boot in this worker.
    engine.destroy();
    detachScene();
    setCurrentDoc(null);
    clearLocalPresence();
    await doc.destroy();
    frameQueue.restore();
    surface.restore();
    throw error;
  }

  let destroyed = false;

  return {
    doc,
    canvas: surface.canvas,
    counts,
    flushFrames: (n = 1) => frameQueue.flushFrames(n),
    pending: () => frameQueue.pending(),
    setViewport: (viewport) => state.setViewport(viewport),
    setTool: (tool, subTool) => {
      state.setActiveTool(tool);
      if (subTool !== undefined) state.setActiveSubTool(tool, subTool);
    },
    resetCounters: reset,
    async destroy(): Promise<void> {
      if (destroyed) return;
      destroyed = true;
      engine.destroy();
      // Module-level product state is process-global: a boot that left the
      // scene attached or the current doc published would poison the next one
      // in the same process. This unwinds only what THIS module published —
      // see the README's "What `destroy()` does not unwind" for the rest.
      detachScene();
      setCurrentDoc(null);
      // AFTER `engine.destroy()`, and the order is load-bearing.
      // `clearLocal()` clears `localPresence` and `keyedData` and then calls
      // `notify()` over its subscriber sets — which it does NOT clear. The
      // engine's teardown is what drains them (`wireInputAndWakeSources`
      // collects the `presence.subscribe` / `subscribeKeyed` unsubs into the
      // disposer `destroy()` runs). Reversed, this would fire a wake into a
      // live engine listener mid-teardown.
      clearLocalPresence();
      await doc.destroy();
      frameQueue.restore();
      surface.restore();
    },
  };
}
