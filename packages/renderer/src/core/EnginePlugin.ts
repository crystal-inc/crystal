import type { SelectionWorldSummary } from './SelectionWorldSummary';
// packages/renderer/src/core/EnginePlugin.ts
import type {
  CanvasStateProvider,
  DirtyFlags,
  TextEditingEntrySelection,
} from '../types';
import type { KeyboardEmitter } from './KeyboardEmitter';
import type { PresenceProvider } from './PresenceProvider';
import type { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import type {
  InstanceTreeMemo,
  LocalScene,
  ResolveInstanceTreeResult,
  SceneGraphLike,
} from '@repo/engine/scene';
import type { LodFlags } from './lod';
import type { InteractionTaskScope } from '../interactions/InteractionTaskScope';
import type { CameraGesturePreview } from '../interactions/gestures/CameraGesturePreview';
import type {
  NodeComponents,
  TextCreationProperties,
} from '@repo/engine/nodes';
import type { TextLayoutMetricsProvider } from '../text-metrics/types';
import type {
  ArrivalStagingRead,
  LandingPort,
} from './arrivalStaging/types';

export interface Disposable {
  destroy(): void;
}

export interface EnginePlugin extends Disposable {
  readonly name: string;
  /**
   * Systems + interaction handlers init against the render-agnostic
   * {@link SharedEngineContext} — the view of the engine every plugin reads.
   * Hit-testing goes through the engine `spatialIndex`; state / presence /
   * keyboard / dirty are all backend-neutral, so a plugin never reaches for the
   * concrete renderer.
   */
  init(context: SharedEngineContext): void;
}

/**
 * Minimal interface for the text-editing subsystem as seen by renderer plugins.
 * Text editing is handled by the PM EditorView overlay in the client product; this shim
 * exposes the subset of methods renderer plugins need without coupling them
 * to a specific editing implementation.
 */
export interface TextEditingShim {
  enterEditing(
    nodeId: string,
    initialTextCreationProperties?: TextCreationProperties,
    entrySelection?: TextEditingEntrySelection,
  ): void;
  exitEditing(): void;
  destroy(): void;
}

/**
 * The engine context — every field a system or interaction handler reads.
 * Backend-neutral: hit-testing goes through the engine `spatialIndex`, and
 * state / presence / keyboard / dirty are all renderer-agnostic, so the SAME
 * systems + handlers register + run verbatim under the render-core engine.
 *
 * Systems (`EngineSystem.init`) and interaction handlers (`InputHandler.init`)
 * are typed against THIS. Rendering is driven by the render-core delta + chrome
 * + presence, not by a display list the plugins touch.
 */
export interface SharedEngineContext {
  /** Pure current-source service. Undefined declines; null is ready-empty.
   * Available before a Chrome frame; never reads presented renderer state. */
  readSelectionWorldSummary?: () => SelectionWorldSummary | null | undefined;
  canvas: HTMLCanvasElement;
  /**
   * DOM surface that owns canvas-local interactions. Unlike the GL canvas,
   * this also contains DOM overlays (for example the active text editor), so
   * bubbling input from either path reaches the same interaction handlers.
   */
  interactionSurface?: HTMLElement;
  cameraGesturePreview?: CameraGesturePreview;
  state: CanvasStateProvider;
  presence: PresenceProvider;
  keyboard: KeyboardEmitter;
  dirtyTracker: {
    flush(): DirtyFlags;
    /**
     * Whole-scene resync. `source` names the caller for wake attribution — a
     * `markAll` re-derives every node where a signal re-runs a diff, so the
     * profiler counts the two apart and needs to know which caller fired.
     */
    markAll(source?: string): void;
    markNode(id: string): void;
    /** Queue an exact component touch; a full update of the node still dominates. */
    markNodeComponents?(
      id: string,
      components: readonly (keyof NodeComponents)[],
    ): void;
  };
  getPlugin<T>(name: string): T | undefined;
  requestRender: () => void;
  /** Current metrics and font-id owner for this canvas; null disables measurement. */
  getTextLayoutMetricsProvider?: () => TextLayoutMetricsProvider | null;
  textEditing: TextEditingShim | null;
  worldTransformCache: WorldTransformCache;
  /**
   * Instance resolutions shared by the systems and the serializer of this
   * canvas; each reuse is proven against the asking view's own reads.
   * Absent in narrow contexts, which then resolve every time.
   */
  instanceTrees?: InstanceTreeMemo<ResolveInstanceTreeResult>;
  /**
   * R-tree of node visual AABBs in world space, kept in step with the scene by
   * `SpatialIndexSystem`. Plugins query it for hit-test candidate filtering
   * (SelectionHandler / NodeDragInteraction) — O(log n + k) instead of an
   * O(n) brute-force scan over every node.
   */
  spatialIndex: SpatialIndex;
  /** Broad-phase boxes for canvas insertion, including the unrotated frame box
   * used by its exact drop policy. Maintained by SpatialIndexSystem. */
  insertionIndex: SpatialIndex;
  /** Commit identity indexed by insertionIndex; a just-mutated graph is searched
   * directly until SpatialIndexSystem catches up at the next frame. */
  insertionIndexGraph: SceneGraphLike | null;
  insertionIndexVersion: number;
  /** Committed ids changed since `insertionIndexVersion`, whose boxes the index
   * may no longer hold; null when unknown. Every other entry is still exact. */
  insertionIndexChanges?: () => ReadonlySet<string> | null;
  /**
   * Ephemeral overlay scene. Always present — the engine constructs it on init().
   * Scene serialization reads the effective view through LocalScene's resolvers;
   * external consumers write to it from the host app. An empty LocalScene is a
   * pass-through (no ghosts, no overrides, no hides) so callers don't need to
   * special-case its presence.
   */
  localScene: LocalScene;
  /** Generation + drain boundary for async work started by input handlers. */
  interactionTasks: InteractionTaskScope;
  /**
   * Current viewport LOD flags, held across threshold hysteresis by `LodSystem`.
   * Mutated in place before chrome is collected in the same camera frame.
   * These derived flags do not invalidate document geometry or tokens.
   */
  lodFlags: LodFlags;
  /**
   * Large arrivals held off the canvas until they are revealed at once. A
   * staged node is in the document but not yet pointable, snappable or drawn.
   * Absent where no engine stages (tests, headless readers).
   */
  staging?: ArrivalStagingRead;
  /** Writers open a landing here so a large write shows at once. */
  landings?: LandingPort;
}
