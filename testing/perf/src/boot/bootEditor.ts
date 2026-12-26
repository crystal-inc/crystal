import { WorkspaceDoc } from '@repo/workspace';
import type { ViewportState } from '@repo/engine/geometry';
import type { EngineWorkTotals, LandingPort } from '@repo/renderer';
import type { RenderCoreHost } from '@repo/renderer/render-core/RenderCoreHost';
import type { SceneTarget } from '@repo/engine/scene';
import {
  attachSceneGraph,
  createMainCanvasSession,
  clearLocalPresence,
  publishCurrentDoc,
  createEditorSpace,
  registerMainCanvasSession,
  runCanvasHistory,
} from '@repo/product/editor-engine';
import { installJsdomStubs } from '../env/jsdomSetup';
import { createFrameQueue } from '../env/frameQueue';
import { resetModuleGlobals } from '../env/resetGlobals';
import { createRecordingHost, type HostCounts } from '../host/recordingHost';
import { countBindingChecks } from './countBindingChecks';

export interface BootedEditor {
  /** The document every gesture commits into. */
  doc: WorkspaceDoc;
  /** The element the engine sizes its surface from and reads pointer input on. */
  canvas: HTMLCanvasElement;
  /** Live counters: the same object across the whole run; never replaced. */
  counts: HostCounts;
  /** Run exactly `n` animation frames. Returns how many callbacks ran. */
  flushFrames(n?: number): number;
  /** Callbacks queued but not yet run: 0 means the loop has gone back to sleep. */
  pending(): number;
  /** The exact number of selected targets after a scripted action settles. */
  selectionCount(): number;
  /** Select through the same state-provider seam as the Layers panel. */
  select(targets: readonly SceneTarget[]): void;
  /** Moves the camera directly through the `CanvasStateProvider`, rather than synthesizing
   *  the wheel deltas needed to land on an EXACT `x`/`y`/`scale`. */
  setViewport(viewport: Partial<ViewportState>): void;
  /** Selects a tool through the same `CanvasStateProvider` seam `useToolShortcuts` writes
   *  through: that hook is a React mount `bootEditor` never renders, so this is the seam a
   *  headless caller uses instead. */
  setTool(tool: string, subTool?: string): void;
  /** Undo or redo through the operation the editor's shortcut runs. */
  history(action: 'undo' | 'redo'): Promise<void>;
  /** What the engine's systems did since the boot; never reset, so read differences. */
  engineWork(): EngineWorkTotals;
  /** Token bindings checked since the boot; never reset, so read differences. */
  bindingChecks(): number;
  /** Zero every counter in place, so a later flush measures only what follows. */
  resetCounters(): void;
  /** The engine's landing port: a writer opens a scope so a large write shows at once. */
  landings: LandingPort;
  destroy(): Promise<void>;
}

/**
 * Boots the REAL editor headlessly: the product's own `CanvasStateProvider`, `PresenceProvider`
 * and plugin registration, with a `RenderCoreHost` that counts instead of rasterizing.
 * Constructs no engine internal: `createRenderCoreEngine`/`RenderCoreCanvasEngine.init` own
 * that assembly, so this harness never measures its own wiring instead of the product's.
 *
 * `clientId` is pinned: an unpinned client id changes the varint width baked into every
 * scalar write, moving delta byte counts with no product change behind it. The document is
 * `createEphemeral` (production factory, not `@repo/workspace/testing`): unpooled and
 * unpersisted, so two boots of the same `workspaceId` are independent documents.
 */
export async function bootEditor(opts: {
  workspaceId: string;
  width: number;
  height: number;
  dpr: number;
  /**
   * Open this captured document instead of a fresh one: the editor then meets
   * the scene the way it meets a file being opened, not one built under it.
   */
  snapshot?: Parameters<typeof WorkspaceDoc.createEphemeralFromSnapshot>[0];
  /**
   * Give the counting host capabilities it lacks (a real text measurement
   * core, say), so a profiling run measures work a stub would skip.
   */
  decorateHost?: (host: RenderCoreHost) => RenderCoreHost;
}): Promise<BootedEditor> {
  const surface = installJsdomStubs({
    width: opts.width,
    height: opts.height,
    dpr: opts.dpr,
  });
  // Before anything READS product state (`installJsdomStubs` runs first only because
  // resetting the theme store writes through zustand's `persist`, which wants a DOM).
  // `destroy()` unwinds only what this module published: the editor's own module-scoped
  // singletons survive a boot/destroy cycle in the same vitest worker, so this resets them.
  // Without it, a second run booted into the camera the first run left panned.
  resetModuleGlobals();
  // Installed BEFORE the engine exists: `init` drives a frame and arms the loop
  // synchronously, so a queue installed after would miss the first requestAnimationFrame.
  const frameQueue = createFrameQueue();

  let doc: WorkspaceDoc;
  try {
    doc = opts.snapshot
      ? await WorkspaceDoc.createEphemeralFromSnapshot(opts.snapshot)
      : await WorkspaceDoc.createEphemeral({
          workspaceId: opts.workspaceId,
          workspaceName: opts.workspaceId,
          clientId: 1,
        });
  } catch (error) {
    frameQueue.restore();
    surface.restore();
    throw error;
  }

  // The two module-level publications the state provider needs to resolve a document/scene.
  // `getActivePageId` resolves through `findScenePage`, so no active-page seeding is needed.
  const sessionScope = new AbortController();
  const releaseDocument = publishCurrentDoc(doc, sessionScope.signal);
  const page = doc.getPages()[0];
  if (!page) {
    releaseDocument();
    await doc.destroy();
    frameQueue.restore();
    surface.restore();
    throw new Error('bootEditor: the workspace document produced no pages');
  }
  const detachScene = attachSceneGraph(page.sceneGraph);

  const bindingChecks = countBindingChecks(doc);
  const recording = createRecordingHost();
  const { counts, reset } = recording;
  const host = opts.decorateHost?.(recording.host) ?? recording.host;
  const session = createMainCanvasSession(doc, sessionScope.signal);
  const releaseSession = registerMainCanvasSession(
    createEditorSpace(),
    session,
  );
  const engine = session.createRenderCoreEngine(host, surface.canvas);
  const state = session.state;

  try {
    engine.init(surface.container, state, session.presence);
  } catch (error) {
    // Unwinds exactly what `destroy()` below unwinds, same order: a partial `init` can have
    // already subscribed to presence and written a local key, which would leak into the
    // next boot in this worker if `clearLocalPresence` were skipped here.
    sessionScope.abort();
    releaseSession();
    engine.destroy();
    detachScene();
    releaseDocument();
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
    selectionCount: () => state.getSelection().targets.size,
    select: (targets) => state.select(targets),
    setViewport: (viewport) => state.setViewport(viewport),
    setTool: (tool, subTool) => {
      state.setActiveTool(tool);
      if (subTool !== undefined) state.setActiveSubTool(tool, subTool);
    },
    history: (action) => runCanvasHistory({ document: doc, engine, action }),
    engineWork: () => engine.readWorkTotals(),
    bindingChecks,
    resetCounters: reset,
    landings: engine.landings,
    async destroy(): Promise<void> {
      if (destroyed) return;
      destroyed = true;
      sessionScope.abort();
      releaseSession();
      engine.destroy();
      // Module-level product state is process-global; this unwinds only what THIS module
      // published; see the README's "What `destroy()` does not unwind" for the rest.
      detachScene();
      releaseDocument();
      // AFTER `engine.destroy()`: `clearLocalPresence` calls `notify()` over subscriber sets
      // it does NOT clear itself, the engine's own teardown drains those. Reversed, this
      // would fire a wake into a live engine listener mid-teardown.
      clearLocalPresence();
      await doc.destroy();
      frameQueue.restore();
      surface.restore();
    },
  };
}
