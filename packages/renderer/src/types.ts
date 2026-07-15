// packages/renderer/src/types.ts
import type { BaseNode, NodeComponents, OptionalComponentKey } from '@repo/engine/nodes';
import type { ViewportState } from '@repo/engine/geometry';
import type { SceneGraphLike, CollectionKey, CollectionItem } from '@repo/engine/scene';

export type InteractionMode = 'select' | 'draw' | 'pan' | 'hand' | 'eyedropper' | 'pathEdit';

export interface EditingState {
  nodeId: string | null;
  cursorPos: number;
  selectionStart: number | null;
  selectionEnd: number | null;
}

/**
 * Structural mirror of the document's canvas-background state. The renderer
 * NEVER imports `@repo/workspace`, so the shape crosses the provider boundary
 * structurally — the SAME fields already cross via `getTheme()`
 * (`backgroundPattern` + `canvasColor`). apps/web's provider widens its own
 * `@repo/workspace` `CanvasBackground` (structurally identical) into this on the
 * way in. Kept separate from the theme read because a WRITE takes both fields at
 * once (`setCanvasBackground`), whereas `getTheme()` splits them across
 * pre-derived pixi/CSS forms.
 */
export interface CanvasBackgroundState {
  pattern: 'dots' | 'plain';
  color: string;
}

export interface CanvasStateProvider {
  // Scene reads
  getScene(): { nodes: ReadonlyMap<string, BaseNode>; rootIds: readonly string[] };
  getGraph(): SceneGraphLike;

  // Selection reads
  getSelection(): {
    selectedIds: Set<string>;
    hoveredId: string | null;
    dropTargetFrameId: string | null;
  };

  // Other reads
  getViewport(): ViewportState;
  getActiveTool(): { activeTool: string; activeSubTool: string };
  getTheme(): {
    theme: 'light' | 'dark';
    /** Dot-grid color, 0xRRGGBB (the background pass is opaque). */
    dotColor: number;
    /** Canvas background fill, 0xRRGGBB. */
    background: number;
    /** Primary accent, 0xRRGGBBAA straight — the chrome-wire format (carries alpha). */
    primaryColor: number;
    /** Selection accent, 0xRRGGBBAA straight — the chrome-wire format (carries alpha). */
    selectionColor: number;
    backgroundPattern: 'dots' | 'plain';
    canvasColor: string;
  };
  getEditingPathId(): string | null;
  // Page reads
  getPages(): readonly { id: string; name: string }[];
  getActivePageId(): string;

  getLocks(): {
    isEscapeLocked(nodeId: string, frameId: string): boolean;
    isEnterLocked(nodeId: string, frameId: string): boolean;
  };

  // Scene mutations
  addNode(node: BaseNode, parentId?: string | null, index?: number): void;
  removeNode(nodeId: string): void;
  moveNode(nodeId: string, newParentId: string | null, index?: number): void;
  reorderChildren(parentId: string, newOrder: readonly string[]): void;
  updateNode(nodeId: string, partial: Partial<Pick<BaseNode, 'name'>>): void;
  updateComponent<K extends keyof NodeComponents>(
    nodeId: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void;

  /**
   * Patch a single item in an array-backed component (`fills`/`strokes`/
   * `effects`) by its sort-order index. Preserves CRDT semantics: only
   * the touched fields are mutated, concurrent peer edits to other items
   * or other fields merge cleanly.
   *
   * `updateComponent(nodeId, 'fills'|'strokes'|'effects', ...)` is a NO-OP
   * in the Yjs-backed SceneGraph — callers must use these collection
   * methods instead.
   */
  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    partial: Partial<CollectionItem<K>>,
  ): void;
  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): void;
  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): void;

  /**
   * Run `fn` as a single labeled write batch. All mutations inside appear as
   * one entry in the undo stack with the given label. Used by gestures on
   * pointerup to commit the accumulated drag/resize state atomically.
   */
  commit(label: string, fn: (scene: SceneGraphLike) => void | Promise<void>): Promise<void>;

  /**
   * Run `fn` as an ephemeral (non-undoable) write batch. Used by gestures
   * during pointermove to mutate the scene graph every frame without
   * polluting history. The gesture pairs this with a single `commit(label, …)`
   * on pointerup (revert-then-reapply) so the whole gesture lands as one
   * undo entry.
   */
  commitEphemeral(fn: () => void): void;

  // Selection mutations
  select(ids: string[]): void;
  deselect(id: string): void;
  toggleSelect(id: string): void;
  clearSelection(): void;
  setHovered(id: string | null): void;
  setDropTargetFrame(id: string | null): void;

  // Other mutations
  setViewport(viewport: Partial<ViewportState>): void;
  setActiveTool(tool: string): void;
  setActiveSubTool(tool: string, subTool: string): void;
  setCursor(cursor: string | null): void;
  // Page mutations
  setActivePage(pageId: string): void;

  /**
   * Write the document's shared canvas background (grid pattern + fill color).
   * Routed through the consumer's committed-doc write path. Called only from a
   * gesture's `commit(...)` (docState write-back), so it always runs INSIDE the
   * consumer's single labeled `commit(...)` atomic — one undo entry per drag.
   */
  setCanvasBackground(bg: CanvasBackgroundState): void;

  setLock(nodeId: string, frameId: string, kind: 'escape' | 'enter'): void;
  clearLock(nodeId: string): void;
  tryReleaseLock(nodeId: string): void;
  setEditingPathId(id: string | null): void;

  // Component operations
  createComponentFromSelection(): void;
  createInstance(componentSetId: string, position: { x: number; y: number }, variantId?: string): string | null;
  removeComponent<K extends OptionalComponentKey>(nodeId: string, key: K): void;

  // Auto-layout
  toggleAutoLayoutOnSelection(): void;

  // Editing
  getEditingState(): EditingState;
  enterEditing(nodeId: string): void;
  exitEditing(): void;
  updateEditingCursor(cursorPos: number, selectionStart: number | null, selectionEnd: number | null): void;

  // Observation
  subscribe(listener: () => void): () => void;

  // Variables
  getVariableStore?(): {
    getVersion(): number;
    /**
     * Subscribe to any variable-store mutation. Used by the render-on-demand
     * loop to wake on variable edits (mode switch, token value change) — the
     * DirtyTracker only POLLS the store version, so without a push the canvas
     * would stay asleep through a variable change. Optional so test mocks can
     * omit it; CanvasEngine guards on its presence.
     */
    subscribe?(cb: () => void): () => void;
  } | null;
}

export interface DirtyFlags {
  readonly isEmpty: boolean;
  readonly nodes: Set<string>;
  /**
   * Per-node precise component changes for the dirty ids, drained from the
   * engine's `getRecentTouchedComponents()`. Semantics:
   *   - `nodeTouches.get(id)` present + non-empty → EXACTLY these components
   *     changed (incremental edit) — consumers can skip work for untouched
   *     phases (e.g. a `{'transform'}`-only move skips geometry re-tessellation).
   *   - ABSENT for a dirty id → FULL update (the node was structurally added /
   *     recreated, or the change is a synthetic dirty that bypasses the graph,
   *     e.g. a viewport-scale-dependent or editing-driven id).
   * Never populated for the `'__all__'` sentinel — `__all__` is always a full
   * resync.
   */
  readonly nodeTouches: Map<string, Set<keyof NodeComponents>>;
  readonly viewport: boolean;
  readonly selection: boolean;
  readonly background: boolean;
  readonly cursor: boolean;
  readonly editing: boolean;
  readonly variables: boolean;
  readonly presence: boolean;
}
