// packages/renderer/src/core/DirtyTracker.ts
import type { NodeComponents } from '@repo/engine/nodes';
import {
  sceneTargetKey,
  type SceneTargetKey,
  type SceneChangeReader,
} from '@repo/engine/scene';
import type { CanvasStateProvider, DirtyFlags } from '../types';
import {
  CANVAS_BACKGROUND_GESTURE_SLOT,
  readKeyedPresenceSlot,
  type GesturePresence,
  type PresenceProvider,
} from './PresenceProvider';

/**
 * Sentinel id in `DirtyFlags.nodes` meaning "full sync" (a page switch or a
 * synthetic `markAll()`). Exported so consumers that read the flushed node set
 * directly (the render-core fork's shared-drain handoff) can detect it without
 * hardcoding the string.
 */
export const ALL_SENTINEL = '__all__';

/**
 * Told, per call, who asked for a whole-scene resync: the string a
 * {@link DirtyTracker.markAll} caller passed.
 *
 * Typed as a plain string rather than the renderer's `WakeSource` union so this
 * module keeps its place at the bottom of the package: `core/` is imported by
 * `render-core/`, not the other way round. The reporting side narrows the value
 * and files anything it does not recognize under `unattributed`.
 */
export type FullResyncReporter = (source: string) => void;

/** What `markAll()` records when its caller named no source. */
export const UNATTRIBUTED_RESYNC_SOURCE = 'unattributed';

function setsEqual<T>(a: Set<T>, b: Set<T>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export class DirtyTracker {
  private pollDepth = 0;
  private _nodes = new Set<string>();
  private readonly pendingFontText = new Set<string>();
  /**
   * Accumulates the engine's per-node touched component keys across polls,
   * unioned until the next `flush()`. Mirrors `_nodes` but only carries
   * precise incremental edits ('touched' op); structurally added/recreated
   * nodes are absent (= full update). Drained into `DirtyFlags.nodeTouches`.
   */
  private _nodeTouches = new Map<string, Set<keyof NodeComponents>>();
  /** Ids marked by an overlay change, and ids marked for any other reason. */
  private readonly _overlayNodes = new Set<string>();
  private readonly _sourceNodes = new Set<string>();
  private _transformPositionOnly = new Map<string, boolean>();
  private readonly _siblingOrderOnlyNodes = new Set<string>();
  private _fullUpdateNodes = new Set<string>();
  private _viewport = false;
  private _selection = false;
  private _background = false;
  private _cursor = false;
  private _editing = false;
  private _tokens = false;
  private _presence = false;

  private changeReader: SceneChangeReader | null = null;
  private lastSceneVersion = 0;
  private lastGraph: unknown = null;
  private lastViewportX = 0;
  private lastViewportY = 0;
  private lastViewportScale = 1;
  // The provider publishes an immutable target map. Keep its canonical identity
  // so pointer/presence-only wakes do not re-enumerate the entire selection.
  private lastSelectedTargets:
    ReturnType<CanvasStateProvider['getSelection']>['targets'] | null = null;
  private lastSelectedTargetKeys: Set<SceneTargetKey> = new Set();
  private lastHoveredTargetKey: SceneTargetKey | null = null;
  private lastDropTargetId: string | null = null;
  private lastTool = '';
  private lastSubTool = '';
  private lastTheme = '';
  private lastDotColor = 0;
  private lastBackground = 0;
  private lastBackgroundPattern = '';
  private lastCanvasColor = '';
  private lastEditingNodeId: string | null = null;
  private lastEditingCursorPos = 0;
  private lastEditingSelStart: number | null = null;
  private lastEditingSelEnd: number | null = null;
  private lastTokenVersion = 0;
  private lastLocalPresence: GesturePresence | null = null;
  private lastRemotePresences: ReadonlyMap<number, GesturePresence> | null =
    null;
  private lastRemotePresenceSize = 0;
  /**
   * Last value of the ephemeral canvas-background override keyed slot
   * (`gesture/canvasBackground`). A canvas-preference scrub writes it through
   * keyed presence without changing the stored preference; clearing the slot on
   * release makes the background return to the stored value.
   * Fresh object per preview frame, so reference-compare detects every step.
   */
  private lastBgOverride: unknown = undefined;
  private readonly state: CanvasStateProvider;
  private readonly presenceProvider: PresenceProvider | null;
  private readonly reportFullResync: FullResyncReporter | null;

  /**
   * @param reportFullResync optional observer told who asked for each
   *   whole-scene resync. The profiler's wake attribution is its only consumer;
   *   without it `markAll` behaves exactly as before.
   */
  constructor(
    state: CanvasStateProvider,
    presence?: PresenceProvider,
    reportFullResync?: FullResyncReporter,
  ) {
    this.state = state;
    this.presenceProvider = presence ?? null;
    this.reportFullResync = reportFullResync ?? null;
    this.snapshot();
  }

  poll(): void {
    this.pollDepth += 1;
    try {
      this.pollState();
    } finally {
      this.pollDepth -= 1;
    }
  }

  private pollState(): void {
    const graph = this.state.getGraph();
    // Observer failure can leave a partial shadow without a version advance.
    // Revoke already-polled witnesses before checking that version so a later
    // flush cannot publish changed geometry through the position-only path.
    if (graph.hasCompleteShadowProjection?.() === false) {
      this._siblingOrderOnlyNodes.clear();
      for (const id of this._transformPositionOnly.keys())
        this._transformPositionOnly.set(id, false);
    }

    // Detect graph instance change (page switch) → full re-render
    if (graph !== this.lastGraph) {
      this._nodes.add(ALL_SENTINEL);
      this.changeReader?.dispose();
      this.changeReader = graph.createChangeReader?.() ?? null;
      this.lastGraph = graph;
      this.lastSceneVersion = graph.getVersion();
      // A page switch discards the whole coherent journal, including precision.
      graph.getRecentNodeChanges();
    } else {
      const v = graph.getVersion();
      if (v !== this.lastSceneVersion) {
        const independent = this.changeReader?.read();
        // Keep the coherent journal bounded. Draining it cannot steal another
        // view's independent delivery; graph adapters consume it directly.
        const journal = graph.getRecentNodeChanges();
        const changes = independent ?? journal;
        for (const [id, row] of changes) {
          const siblingOrderOnly =
            row.siblingOrderOnly === true &&
            (!this._nodes.has(id) || this._siblingOrderOnlyNodes.has(id));
          this._nodes.add(id);
          this._sourceNodes.add(id);
          if (row.touched === undefined) {
            this.markNode(id);
            if (siblingOrderOnly) this._siblingOrderOnlyNodes.add(id);
            continue;
          }
          this._siblingOrderOnlyNodes.delete(id);
          if (this._fullUpdateNodes.has(id)) continue;
          if (row.positionOnly !== undefined)
            this._transformPositionOnly.set(
              id,
              (this._transformPositionOnly.get(id) ?? true) && row.positionOnly,
            );
        }
        // Populate node ids and precision before iterating borrowed prefix sets:
        // a supported reentrant flush must see the complete change membership.
        for (const [id, row] of changes) {
          if (row.touched === undefined || this._fullUpdateNodes.has(id))
            continue;
          let acc = this._nodeTouches.get(id);
          if (!acc) {
            acc = new Set<keyof NodeComponents>();
            this._nodeTouches.set(id, acc);
          }
          // The renderer owns its metadata; no borrowed set can be mutated by
          // a later observer, consumer or reentrant poll.
          for (const key of row.touched) acc.add(key);
        }
        this.lastSceneVersion = v;
      }
    }

    const vp = this.state.getViewport();
    if (
      vp.x !== this.lastViewportX ||
      vp.y !== this.lastViewportY ||
      vp.scale !== this.lastViewportScale
    ) {
      this._viewport = true;
      this.lastViewportX = vp.x;
      this.lastViewportY = vp.y;
      this.lastViewportScale = vp.scale;
    }

    const sel = this.state.getSelection();
    const selectedTargetKeys =
      sel.targets === this.lastSelectedTargets
        ? this.lastSelectedTargetKeys
        : new Set(sel.targets.keys());
    const membershipChanged =
      selectedTargetKeys !== this.lastSelectedTargetKeys &&
      !setsEqual(selectedTargetKeys, this.lastSelectedTargetKeys);
    this.lastSelectedTargets = sel.targets;
    this.lastSelectedTargetKeys = selectedTargetKeys;
    const hoveredTargetKey = sel.hoveredTarget
      ? sceneTargetKey(sel.hoveredTarget)
      : null;
    if (
      membershipChanged ||
      hoveredTargetKey !== this.lastHoveredTargetKey ||
      sel.dropTargetFrameId !== this.lastDropTargetId
    ) {
      this._selection = true;
      this.lastHoveredTargetKey = hoveredTargetKey;
      this.lastDropTargetId = sel.dropTargetFrameId;
    }

    const theme = this.state.getTheme();
    if (
      theme.theme !== this.lastTheme ||
      theme.dotColor !== this.lastDotColor ||
      theme.background !== this.lastBackground ||
      theme.backgroundPattern !== this.lastBackgroundPattern ||
      theme.canvasColor !== this.lastCanvasColor
    ) {
      this._background = true;
      this.lastTheme = theme.theme;
      this.lastDotColor = theme.dotColor;
      this.lastBackground = theme.background;
      this.lastBackgroundPattern = theme.backgroundPattern;
      this.lastCanvasColor = theme.canvasColor;
    }

    const tool = this.state.getActiveTool();
    if (
      tool.activeTool !== this.lastTool ||
      tool.activeSubTool !== this.lastSubTool
    ) {
      this._cursor = true;
      this.lastTool = tool.activeTool;
      this.lastSubTool = tool.activeSubTool;
    }

    const editing = this.state.getEditingState();
    const editingNodeChanged = editing.nodeId !== this.lastEditingNodeId;
    if (
      editingNodeChanged ||
      editing.cursorPos !== this.lastEditingCursorPos ||
      editing.selectionStart !== this.lastEditingSelStart ||
      editing.selectionEnd !== this.lastEditingSelEnd
    ) {
      this._editing = true;
      // Cursor/range changes are presentation. Only an editing-node transition
      // invalidates scene nodes; unchanged text must retain its layout snapshot.
      if (editingNodeChanged) {
        if (editing.nodeId) {
          this._nodes.add(editing.nodeId);
          this._sourceNodes.add(editing.nodeId);
        }
        if (this.lastEditingNodeId) {
          this._nodes.add(this.lastEditingNodeId);
          this._sourceNodes.add(this.lastEditingNodeId);
        }
      }
      this.lastEditingNodeId = editing.nodeId;
      this.lastEditingCursorPos = editing.cursorPos;
      this.lastEditingSelStart = editing.selectionStart;
      this.lastEditingSelEnd = editing.selectionEnd;
    }

    const varStore = this.state.getTokenStore?.();
    if (varStore) {
      const vv = varStore.getVersion();
      if (vv !== this.lastTokenVersion) {
        this._tokens = true;
        this.lastTokenVersion = vv;
      }
    }

    if (this.presenceProvider) {
      // Ephemeral canvas-background preference preview. Feed it into the same
      // `background` flag the stored theme uses, so the live override is redrawn
      // (and reverts when the slot clears on release).
      const bgOverride = readKeyedPresenceSlot(
        this.presenceProvider,
        CANVAS_BACKGROUND_GESTURE_SLOT,
      );
      if (bgOverride !== this.lastBgOverride) {
        this._background = true;
        this.lastBgOverride = bgOverride;
      }
      // Local presence: gestures write a fresh GesturePresence object on each
      // change, so reference equality is a reliable dirty signal.
      const local = this.presenceProvider.getLocalPresence();
      if (local !== this.lastLocalPresence) {
        this._presence = true;
        this.lastLocalPresence = local;
      }
      // Remote presences: compare map reference + size. A new map indicates
      // structural change; same reference with a new size indicates in-place
      // mutation (future-proofing for awareness adapters).
      const remote = this.presenceProvider.getRemotePresences();
      if (
        remote !== this.lastRemotePresences ||
        remote.size !== this.lastRemotePresenceSize
      ) {
        this._presence = true;
        this.lastRemotePresences = remote;
        this.lastRemotePresenceSize = remote.size;
      }
    }
  }

  flush(): DirtyFlags {
    const exclusive = this.pollDepth === 0;
    const nodes = exclusive ? this._nodes : new Set(this._nodes);
    const fullSync = nodes.has(ALL_SENTINEL);
    const nodeTouches = fullSync
      ? new Map<string, Set<keyof NodeComponents>>()
      : exclusive
        ? this._nodeTouches
        : new Map(
            Array.from(this._nodeTouches, ([id, keys]) => [id, new Set(keys)]),
          );
    const transformPositionOnly = fullSync
      ? new Map<string, boolean>()
      : exclusive
        ? this._transformPositionOnly
        : new Map(this._transformPositionOnly);
    // The resource channel already invalidated these paragraphs in render-core.
    // Keep ordinary edits (including opaque adds, editing and overlay changes)
    // authoritative when they arrive in the same frame.
    let fontOnlyNodes: Set<string> | undefined;
    for (const id of this.pendingFontText) {
      this._siblingOrderOnlyNodes.delete(id);
      if (nodes.has(id)) {
        nodeTouches.get(id)?.add('text');
      } else {
        nodes.add(id);
        if (!fullSync) nodeTouches.set(id, new Set(['text']));
        (fontOnlyNodes ??= new Set()).add(id);
      }
    }
    this.pendingFontText.clear();
    const overlayOnlyNodes = fullSync
      ? undefined
      : [...this._overlayNodes].filter((id) => !this._sourceNodes.has(id));
    const flags: DirtyFlags = {
      ...(!fullSync && this._siblingOrderOnlyNodes.size
        ? { siblingOrderOnlyNodes: new Set(this._siblingOrderOnlyNodes) }
        : {}),
      ...(fontOnlyNodes ? { fontOnlyNodes } : {}),
      ...(overlayOnlyNodes?.length
        ? { overlayOnlyNodes: new Set(overlayOnlyNodes) }
        : {}),
      isEmpty:
        nodes.size === 0 &&
        !this._viewport &&
        !this._selection &&
        !this._background &&
        !this._cursor &&
        !this._editing &&
        !this._tokens &&
        !this._presence,
      nodes,
      nodeTouches,
      transformPositionOnly,
      viewport: this._viewport,
      selection: this._selection,
      background: this._background,
      cursor: this._cursor,
      editing: this._editing,
      tokens: this._tokens,
      presence: this._presence,
    };
    // Between polls, transfer ownership instead of copying every dirty entry.
    // A provider getter/iterator may flush during poll while its producer still
    // holds a ledger reference. Such a reentrant drain needs a detached copy.
    if (exclusive) {
      this._nodes = new Set();
      this._nodeTouches = new Map();
      this._transformPositionOnly = new Map();
    } else {
      this._nodes.clear();
      this._nodeTouches.clear();
      this._transformPositionOnly.clear();
    }
    this._fullUpdateNodes.clear();
    this._siblingOrderOnlyNodes.clear();
    this._overlayNodes.clear();
    this._sourceNodes.clear();
    this._viewport = false;
    this._selection = false;
    this._background = false;
    this._cursor = false;
    this._editing = false;
    this._tokens = false;
    this._presence = false;
    return flags;
  }

  /**
   * True if any internal flag/node set is non-empty, i.e. a `markAll()`,
   * `markNode()`, or a `poll()` has queued work that has not yet been
   * `flush()`ed. The render-on-demand loop reads this to decide whether to
   * stay awake one more frame: a `markAll()` fired DURING a frame (for example,
   * from the error-recovery catch) lands here
   * AFTER the frame's `flush()`, so the loop re-arms to render it next frame
   * rather than sleeping on stale-but-marked state.
   */
  hasPending(): boolean {
    return (
      this._nodes.size > 0 ||
      this.pendingFontText.size > 0 ||
      this._viewport ||
      this._selection ||
      this._background ||
      this._cursor ||
      this._editing ||
      this._tokens ||
      this._presence
    );
  }

  markFontText(id: string): void {
    this.pendingFontText.add(id);
    this._sourceNodes.add(id);
  }

  markNodeComponents(
    id: string,
    components: readonly (keyof NodeComponents)[],
  ): void {
    this.addTouches(id, components);
    this._sourceNodes.add(id);
  }

  private addTouches(
    id: string,
    components: Iterable<keyof NodeComponents>,
  ): void {
    this._siblingOrderOnlyNodes.delete(id);
    this._nodes.add(id);
    if (this._fullUpdateNodes.has(id)) return;
    let touched = this._nodeTouches.get(id);
    if (!touched) {
      touched = new Set<keyof NodeComponents>();
      this._nodeTouches.set(id, touched);
    }
    for (const key of components) {
      touched.add(key);
      if (key === 'transform') this._transformPositionOnly.set(id, false);
    }
  }

  markNode(id: string): void {
    this.markFullUpdate(id);
    this._sourceNodes.add(id);
  }

  /**
   * An update whose only cause is a LocalScene overlay change: of these
   * components, or a full one when the change says no more than the id.
   */
  markOverlayNode(
    id: string,
    components?: Iterable<keyof NodeComponents>,
  ): void {
    if (components) this.addTouches(id, components);
    else this.markFullUpdate(id);
    this._overlayNodes.add(id);
  }

  private markFullUpdate(id: string): void {
    this._siblingOrderOnlyNodes.delete(id);
    this._nodes.add(id);
    this._fullUpdateNodes.add(id);
    this._nodeTouches.delete(id);
    this._transformPositionOnly.delete(id);
  }

  /**
   * Queue a WHOLE-SCENE resync.
   *
   * @param source who asked, for the profiler's wake attribution: the callers
   *   are not equivalent (a context restore has nothing narrower to ask for; an
   *   overlay change that already holds its affected ids does). Callers that
   *   name nothing land in `unattributed`, which is a missing literal rather
   *   than a category.
   */
  markAll(source: string = UNATTRIBUTED_RESYNC_SOURCE): void {
    this.reportFullResync?.(source);
    this._nodes.add(ALL_SENTINEL);
    this._viewport = true;
    this._selection = true;
    this._background = true;
    this._cursor = true;
    this._editing = true;
    this._tokens = true;
    this._presence = true;
  }

  dispose(): void {
    this.changeReader?.dispose();
    this.changeReader = null;
  }

  private snapshot(): void {
    const graph = this.state.getGraph();
    this.changeReader = graph.createChangeReader?.() ?? null;
    this.lastGraph = graph;
    this.lastSceneVersion = graph.getVersion();
    const vp = this.state.getViewport();
    this.lastViewportX = vp.x;
    this.lastViewportY = vp.y;
    this.lastViewportScale = vp.scale;
    const sel = this.state.getSelection();
    this.lastSelectedTargets = sel.targets;
    this.lastSelectedTargetKeys = new Set(sel.targets.keys());
    this.lastHoveredTargetKey = sel.hoveredTarget
      ? sceneTargetKey(sel.hoveredTarget)
      : null;
    this.lastDropTargetId = sel.dropTargetFrameId;
    const theme = this.state.getTheme();
    this.lastTheme = theme.theme;
    this.lastDotColor = theme.dotColor;
    this.lastBackground = theme.background;
    const tool = this.state.getActiveTool();
    this.lastTool = tool.activeTool;
    this.lastSubTool = tool.activeSubTool;
    const editing = this.state.getEditingState();
    this.lastEditingNodeId = editing.nodeId;
    this.lastEditingCursorPos = editing.cursorPos;
    this.lastEditingSelStart = editing.selectionStart;
    this.lastEditingSelEnd = editing.selectionEnd;
    const varStore = this.state.getTokenStore?.();
    if (varStore) {
      this.lastTokenVersion = varStore.getVersion();
    }
    if (this.presenceProvider) {
      this.lastLocalPresence = this.presenceProvider.getLocalPresence();
      const remote = this.presenceProvider.getRemotePresences();
      this.lastRemotePresences = remote;
      this.lastRemotePresenceSize = remote.size;
      this.lastBgOverride = readKeyedPresenceSlot(
        this.presenceProvider,
        CANVAS_BACKGROUND_GESTURE_SLOT,
      );
    }
  }
}
