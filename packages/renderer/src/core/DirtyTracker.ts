// packages/renderer/src/core/DirtyTracker.ts
import type { Application } from 'pixi.js';
import type { NodeComponents } from '@repo/engine/nodes';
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

function setsEqual<T>(a: Set<T>, b: Set<T>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export class DirtyTracker {
  private _nodes = new Set<string>();
  /**
   * Accumulates the engine's per-node touched component keys across polls,
   * unioned until the next `flush()`. Mirrors `_nodes` but only carries
   * precise incremental edits ('touched' op); structurally added/recreated
   * nodes are absent (= full update). Drained into `DirtyFlags.nodeTouches`.
   */
  private _nodeTouches = new Map<string, Set<keyof NodeComponents>>();
  private _viewport = false;
  private _selection = false;
  private _background = false;
  private _cursor = false;
  private _editing = false;
  private _variables = false;
  private _presence = false;

  private lastSceneVersion = 0;
  private lastGraph: unknown = null;
  private lastViewportX = 0;
  private lastViewportY = 0;
  private lastViewportScale = 1;
  private lastSelectedIds: Set<string> = new Set();
  private lastHoveredId: string | null = null;
  private lastDropTargetId: string | null = null;
  private lastTool = '';
  private lastSubTool = '';
  private lastTheme = '';
  private lastDotColor = 0;
  private lastBackground = 0;
  private lastBackgroundPattern = '';
  private lastCanvasColor = '';
  private lastScreenWidth = 0;
  private lastScreenHeight = 0;
  private lastEditingNodeId: string | null = null;
  private lastEditingCursorPos = 0;
  private lastEditingSelStart: number | null = null;
  private lastEditingSelEnd: number | null = null;
  private lastVariableVersion = 0;
  private lastLocalPresence: GesturePresence | null = null;
  private lastRemotePresences: ReadonlyMap<number, GesturePresence> | null = null;
  private lastRemotePresenceSize = 0;
  /**
   * Last value of the ephemeral canvas-background override keyed slot
   * (`gesture/canvasBackground`). A docState gesture (canvas-background color
   * scrub) writes it via keyed presence WITHOUT committing; the slot changing —
   * or clearing to `undefined` on release — flags `_background` so the
   * BackgroundRenderer redraws off the live override (or reverts to committed).
   * Fresh object per preview frame, so reference-compare detects every step.
   */
  private lastBgOverride: unknown = undefined;
  private readonly state: CanvasStateProvider;
  private readonly presenceProvider: PresenceProvider | null;
  private readonly app?: Application;

  constructor(state: CanvasStateProvider, app?: Application, presence?: PresenceProvider) {
    this.state = state;
    this.app = app;
    this.presenceProvider = presence ?? null;
    this.snapshot();
  }

  poll(): void {
    const graph = this.state.getGraph();

    // Detect graph instance change (page switch) → full re-render
    if (graph !== this.lastGraph) {
      this._nodes.add(ALL_SENTINEL);
      this.lastGraph = graph;
      this.lastSceneVersion = graph.getVersion();
      // Drain BOTH accumulators on the new graph so stale touched keys don't
      // leak into the next poll. (Draining ids alone clears the engine's
      // touched accumulator as a side effect, but call the touched getter too
      // for symmetry / future-proofing, and crucially DON'T merge it into
      // `_nodeTouches` — `__all__` is always a full resync.)
      graph.getRecentTouchedComponents(); // discard stale touched (not merged)
      graph.getRecentChangedNodeIds(); // drain stale changes
    } else {
      const v = graph.getVersion();
      if (v !== this.lastSceneVersion) {
        // ORDER MATTERS: `getRecentChangedNodeIds()` clears the engine's
        // touched accumulator as a side effect, so the touched getter MUST be
        // called FIRST or it returns empty (see SceneGraph JSDoc).
        const touched = graph.getRecentTouchedComponents();
        for (const [id, keys] of touched) {
          let acc = this._nodeTouches.get(id);
          if (!acc) {
            acc = new Set<keyof NodeComponents>();
            this._nodeTouches.set(id, acc);
          }
          for (const k of keys) acc.add(k);
        }
        const changed = graph.getRecentChangedNodeIds();
        for (const id of changed) {
          this._nodes.add(id);
        }
        this.lastSceneVersion = v;
      }
    }

    const vp = this.state.getViewport();
    if (vp.x !== this.lastViewportX || vp.y !== this.lastViewportY || vp.scale !== this.lastViewportScale) {
      this._viewport = true;
      this.lastViewportX = vp.x;
      this.lastViewportY = vp.y;
      this.lastViewportScale = vp.scale;
    }

    const sel = this.state.getSelection();
    if (!setsEqual(sel.selectedIds, this.lastSelectedIds) ||
        sel.hoveredId !== this.lastHoveredId ||
        sel.dropTargetFrameId !== this.lastDropTargetId) {
      this._selection = true;
      this.lastSelectedIds = new Set(sel.selectedIds);
      this.lastHoveredId = sel.hoveredId;
      this.lastDropTargetId = sel.dropTargetFrameId;
    }

    const theme = this.state.getTheme();
    if (theme.theme !== this.lastTheme ||
        theme.dotColor !== this.lastDotColor ||
        theme.background !== this.lastBackground ||
        theme.backgroundPattern !== this.lastBackgroundPattern ||
        theme.canvasColor !== this.lastCanvasColor) {
      this._background = true;
      this.lastTheme = theme.theme;
      this.lastDotColor = theme.dotColor;
      this.lastBackground = theme.background;
      this.lastBackgroundPattern = theme.backgroundPattern;
      this.lastCanvasColor = theme.canvasColor;
    }

    const tool = this.state.getActiveTool();
    if (tool.activeTool !== this.lastTool || tool.activeSubTool !== this.lastSubTool) {
      this._cursor = true;
      this.lastTool = tool.activeTool;
      this.lastSubTool = tool.activeSubTool;
    }

    if (this.app) {
      const sw = this.app.screen.width;
      const sh = this.app.screen.height;
      if (sw !== this.lastScreenWidth || sh !== this.lastScreenHeight) {
        this._viewport = true;
        this.lastScreenWidth = sw;
        this.lastScreenHeight = sh;
      }
    }

    const editing = this.state.getEditingState();
    if (
      editing.nodeId !== this.lastEditingNodeId ||
      editing.cursorPos !== this.lastEditingCursorPos ||
      editing.selectionStart !== this.lastEditingSelStart ||
      editing.selectionEnd !== this.lastEditingSelEnd
    ) {
      this._editing = true;
      if (editing.nodeId) this._nodes.add(editing.nodeId);
      if (this.lastEditingNodeId && this.lastEditingNodeId !== editing.nodeId) {
        this._nodes.add(this.lastEditingNodeId);
      }
      this.lastEditingNodeId = editing.nodeId;
      this.lastEditingCursorPos = editing.cursorPos;
      this.lastEditingSelStart = editing.selectionStart;
      this.lastEditingSelEnd = editing.selectionEnd;
    }

    const varStore = this.state.getVariableStore?.();
    if (varStore) {
      const vv = varStore.getVersion();
      if (vv !== this.lastVariableVersion) {
        this._variables = true;
        this.lastVariableVersion = vv;
      }
    }

    if (this.presenceProvider) {
      // Ephemeral canvas-background override — a docState gesture previews the
      // new background on a keyed presence slot without committing. Feed it into
      // the SAME `background` flag the committed theme uses, so BackgroundRenderer
      // redraws the live override (and reverts when the slot clears on release).
      const bgOverride = readKeyedPresenceSlot(this.presenceProvider, CANVAS_BACKGROUND_GESTURE_SLOT);
      if (bgOverride !== this.lastBgOverride) {
        this._background = true;
        this.lastBgOverride = bgOverride;
      }
      // Local presence — gestures write a fresh GesturePresence object on each
      // change, so reference equality is a reliable dirty signal.
      const local = this.presenceProvider.getLocalPresence();
      if (local !== this.lastLocalPresence) {
        this._presence = true;
        this.lastLocalPresence = local;
      }
      // Remote presences — compare map reference + size. A new map indicates
      // structural change; same reference with a new size indicates in-place
      // mutation (future-proofing for awareness adapters).
      const remote = this.presenceProvider.getRemotePresences();
      if (remote !== this.lastRemotePresences || remote.size !== this.lastRemotePresenceSize) {
        this._presence = true;
        this.lastRemotePresences = remote;
        this.lastRemotePresenceSize = remote.size;
      }
    }
  }

  flush(): DirtyFlags {
    const nodes = new Set(this._nodes);
    // `__all__` is always a full resync — never carry precise per-node touches
    // alongside it (the consumer would otherwise narrow a node that needs a
    // full rebuild). Copy the accumulator into a fresh map otherwise.
    const nodeTouches = nodes.has(ALL_SENTINEL)
      ? new Map<string, Set<keyof NodeComponents>>()
      : new Map(Array.from(this._nodeTouches, ([id, keys]) => [id, new Set(keys)]));
    const flags: DirtyFlags = {
      isEmpty: nodes.size === 0 && !this._viewport && !this._selection && !this._background && !this._cursor && !this._editing && !this._variables && !this._presence,
      nodes,
      nodeTouches,
      viewport: this._viewport,
      selection: this._selection,
      background: this._background,
      cursor: this._cursor,
      editing: this._editing,
      variables: this._variables,
      presence: this._presence,
    };
    this._nodes.clear();
    this._nodeTouches.clear();
    this._viewport = false;
    this._selection = false;
    this._background = false;
    this._cursor = false;
    this._editing = false;
    this._variables = false;
    this._presence = false;
    return flags;
  }

  /**
   * True if any internal flag/node set is non-empty — i.e. a `markAll()`,
   * `markNode()`, or a `poll()` has queued work that has not yet been
   * `flush()`ed. The render-on-demand loop reads this to decide whether to
   * stay awake one more frame: a `markAll()` fired DURING a frame (LOD step
   * change in `systems.update`, or the error-recovery catch) lands here
   * AFTER the frame's `flush()`, so the loop re-arms to render it next frame
   * rather than sleeping on stale-but-marked state.
   */
  hasPending(): boolean {
    return (
      this._nodes.size > 0 ||
      this._viewport ||
      this._selection ||
      this._background ||
      this._cursor ||
      this._editing ||
      this._variables ||
      this._presence
    );
  }

  markNode(id: string): void {
    this._nodes.add(id);
  }

  markAll(): void {
    this._nodes.add(ALL_SENTINEL);
    this._viewport = true;
    this._selection = true;
    this._background = true;
    this._cursor = true;
    this._editing = true;
    this._variables = true;
    this._presence = true;
  }

  private snapshot(): void {
    const graph = this.state.getGraph();
    this.lastGraph = graph;
    this.lastSceneVersion = graph.getVersion();
    const vp = this.state.getViewport();
    this.lastViewportX = vp.x;
    this.lastViewportY = vp.y;
    this.lastViewportScale = vp.scale;
    const sel = this.state.getSelection();
    this.lastSelectedIds = new Set(sel.selectedIds);
    this.lastHoveredId = sel.hoveredId;
    this.lastDropTargetId = sel.dropTargetFrameId;
    const theme = this.state.getTheme();
    this.lastTheme = theme.theme;
    this.lastDotColor = theme.dotColor;
    this.lastBackground = theme.background;
    const tool = this.state.getActiveTool();
    this.lastTool = tool.activeTool;
    this.lastSubTool = tool.activeSubTool;
    if (this.app) {
      this.lastScreenWidth = this.app.screen.width;
      this.lastScreenHeight = this.app.screen.height;
    }
    const editing = this.state.getEditingState();
    this.lastEditingNodeId = editing.nodeId;
    this.lastEditingCursorPos = editing.cursorPos;
    this.lastEditingSelStart = editing.selectionStart;
    this.lastEditingSelEnd = editing.selectionEnd;
    const varStore = this.state.getVariableStore?.();
    if (varStore) {
      this.lastVariableVersion = varStore.getVersion();
    }
    if (this.presenceProvider) {
      this.lastLocalPresence = this.presenceProvider.getLocalPresence();
      const remote = this.presenceProvider.getRemotePresences();
      this.lastRemotePresences = remote;
      this.lastRemotePresenceSize = remote.size;
      this.lastBgOverride = readKeyedPresenceSlot(this.presenceProvider, CANVAS_BACKGROUND_GESTURE_SLOT);
    }
  }
}
