// packages/renderer/src/render-core/buildEngineContext.ts
//
// One-time ASSEMBLY of the `SharedEngineContext` for `RenderCoreCanvasEngine`,
// factored OUT of the engine's `init()` so the shell keeps only its frame-loop
// driver. Mirrors the "assemble the engine externally" precedent set by the client product
// `setupEngine.ts` (which assembles the engine's systems + interactions). This
// builds the render-AGNOSTIC context every system + interaction handler reads:
// it constructs the per-open sub-objects (keyboard, world-transform cache,
// spatial index, overlay LocalScene) and the text-editing shim, and threads the
// engine-referencing closures (`getPlugin`, `requestRender`) in through `deps`.
//
// It is PURE assembly — no frame-loop behavior lives here. The returned object
// has the identical shape + field values `init` produced inline before, so the
// renderers/systems/interactions that read `ctx.*` every frame are unaffected.
import type { CanvasStateProvider } from '../types';
import type {
  SharedEngineContext,
  TextEditingShim,
  EnginePlugin,
} from '../core/EnginePlugin';
import type { PresenceProvider } from '../core/PresenceProvider';
import type { DirtyTracker } from '../core/DirtyTracker';
import { KeyboardEmitter } from '../core/KeyboardEmitter';
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import {
  InstanceTreeMemo,
  LocalScene,
  type ResolveInstanceTreeResult,
} from '@repo/engine/scene';
import { FULL_DETAIL } from '../core/lod';
import { InteractionTaskScope } from '../interactions/InteractionTaskScope';

/**
 * What the engine hands the context builder. The two closures that must reach
 * back into the live engine — `getPlugin` (over the engine's plugin registry)
 * and `requestRender` (the push-path wake: signal a state change so the next
 * frame re-diffs) — arrive here rather than being rebuilt, so the builder stays
 * a pure assembly step with no engine reference of its own.
 */
export interface BuildEngineContextDeps {
  /** The GL canvas render-core's WebGL surface is bound to. */
  canvas: HTMLCanvasElement;
  /** The common DOM owner of the canvas and its canvas-local overlays. */
  interactionSurface: HTMLElement;
  /** The host's scene/selection/viewport/theme provider. */
  state: CanvasStateProvider;
  /** The host's ephemeral gesture-overlay presence provider. */
  presence: PresenceProvider;
  /**
   * The engine's live `DirtyTracker` (constructed by the driver so it keeps a
   * concrete reference for `poll()` / `hasPending()`). Stored on the context's
   * narrower `{ flush, markAll, markNode }` shim field.
   */
  dirtyTracker: DirtyTracker;
  /** The engine's live plugin registry — `getPlugin` closes over it. */
  plugins: Map<string, EnginePlugin>;
  /**
   * Push-path wake: set the state-dirty latch + invalidate + wake the loop.
   * The engine passes ONE closure it also feeds the wake-source subscriptions,
   * so a `ctx.requestRender()` and a wake-source signal are the same operation.
   */
  requestRender: () => void;
  getTextLayoutMetricsProvider?: SharedEngineContext['getTextLayoutMetricsProvider'];
  cameraGesturePreview?: SharedEngineContext['cameraGesturePreview'];
}

/**
 * Assemble the `SharedEngineContext` for a fresh engine open. Constructs the
 * per-open sub-objects (keyboard — started; world-transform cache; spatial
 * index; overlay LocalScene bound to the active graph) and the text-editing
 * shim, then returns the fully-populated context. The `textEditing` shim is
 * built here (it only needs `state`) instead of the old two-step
 * `textEditing: null` + patch, so the context leaves this function complete.
 */
export function buildEngineContext(
  deps: BuildEngineContextDeps,
): SharedEngineContext {
  const {
    canvas,
    interactionSurface,
    state,
    presence,
    dirtyTracker,
    plugins,
    requestRender,
  } = deps;

  const interactionTasks = new InteractionTaskScope();
  const keyboard = new KeyboardEmitter(
    () => interactionTasks.canStart() && (state.acceptsCommands?.() ?? true),
  );
  keyboard.start();

  const worldTransformCache = new WorldTransformCache();
  const spatialIndex = new SpatialIndex();
  const insertionIndex = new SpatialIndex();
  const localScene = new LocalScene(state.getGraph());
  const textEditing: TextEditingShim = {
    enterEditing: (nodeId, initialTextCreationProperties, entrySelection) =>
      state.enterEditing(nodeId, initialTextCreationProperties, entrySelection),
    exitEditing: () => state.exitEditing(),
    destroy: () => {},
  };

  return {
    canvas,
    interactionSurface,
    state,
    presence,
    keyboard,
    dirtyTracker,
    getPlugin: <T>(name: string) => plugins.get(name) as T | undefined,
    requestRender,
    getTextLayoutMetricsProvider: deps.getTextLayoutMetricsProvider,
    cameraGesturePreview: deps.cameraGesturePreview,
    textEditing,
    worldTransformCache,
    instanceTrees: new InstanceTreeMemo<ResolveInstanceTreeResult>(),
    spatialIndex,
    insertionIndex,
    insertionIndexGraph: null,
    insertionIndexVersion: -1,
    localScene,
    interactionTasks,
    lodFlags: { ...FULL_DETAIL },
  };
}
