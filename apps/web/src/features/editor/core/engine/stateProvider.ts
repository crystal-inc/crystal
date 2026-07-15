import type { CanvasStateProvider } from '@repo/renderer';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useAppThemeStore } from '@/shared/stores/theme';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { tryReleaseFrameLock } from '@/features/editor/core/operations/locks';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { createInstanceSync } from '@/features/editor/core/operations/component-nodes/createInstance';
import { getCurrentDoc } from './currentDoc';
import { toggleAutoLayoutFromSelection } from '@/features/editor/core/operations/interactive/toggleAutoLayoutFromSelection';
import { AtomicError, WorkspaceActionRunner, type WorkspaceDoc } from '@repo/workspace';

import { cssToPixi, cssToRgba32 } from '@repo/paint';

let cachedTheme: string | null = null;
let cachedThemeResult: ReturnType<CanvasStateProvider['getTheme']> | null = null;
const actionRunners = new WeakMap<WorkspaceDoc, WorkspaceActionRunner>();

function actionRunnerFor(doc: WorkspaceDoc): WorkspaceActionRunner {
  const existing = actionRunners.get(doc);
  if (existing) return existing;
  const runner = new WorkspaceActionRunner(doc, { ownerId: 'canvas-state-provider' });
  actionRunners.set(doc, runner);
  return runner;
}

export function createStateProvider(): CanvasStateProvider {
  return {
    // Scene reads
    getScene: () => {
      const graph = requireGraph();
      return { nodes: graph.getAllNodes(), rootIds: graph.getRootIds() };
    },
    getGraph: () => requireGraph(),

    // Selection reads
    getSelection: () => {
      const s = useSelectionStore.getState();
      return {
        selectedIds: s.selectedIds,
        hoveredId: s.hoveredId,
        dropTargetFrameId: s.dropTargetFrameId,
      };
    },

    // Other reads
    getViewport: () => {
      const { x, y, scale } = useViewportStore.getState();
      return { x, y, scale };
    },

    getActiveTool: () => {
      const t = useToolStore.getState();
      const activeSubTool = t.activeSubTools[t.activeTool] ?? '';
      return {
        activeTool: t.activeTool,
        activeSubTool,
      };
    },

    getTheme: () => {
      const { theme } = useAppThemeStore.getState();
      const doc = getCurrentDoc();
      const canvasBg = doc?.getCanvasBackground() ?? { pattern: 'dots' as const, color: '#f6f7f8' };
      const cacheKey = `${theme}|${canvasBg.pattern}|${canvasBg.color}`;
      if (cachedTheme === cacheKey && cachedThemeResult) return cachedThemeResult;

      const style = getComputedStyle(document.documentElement);
      const dotColorRaw = style.getPropertyValue('--canvas-dot').trim() || '#e0e0e0';
      const dotColor = cssToPixi(dotColorRaw);
      const primaryRaw = style.getPropertyValue('--primary').trim() || '#4f6ef7';
      const selectionRaw = style.getPropertyValue('--selection').trim() || '#2196F3';
      const background = cssToPixi(canvasBg.color);
      // Accent colors ride the render-core chrome wire, which is 0xRRGGBBAA
      // straight — so they carry alpha (a translucent `--selection` is honored);
      // `background` / `dotColor` feed the opaque background pass and stay 0xRRGGBB.
      const primaryColor = cssToRgba32(primaryRaw);
      const selectionColor = cssToRgba32(selectionRaw);

      cachedTheme = cacheKey;
      cachedThemeResult = {
        theme, dotColor, background, primaryColor, selectionColor,
        backgroundPattern: canvasBg.pattern,
        canvasColor: canvasBg.color,
      };
      return cachedThemeResult;
    },

    getEditingPathId: () => useSelectionStore.getState().editingPathId,

    getLocks: () => ({
      isEscapeLocked: (nodeId, frameId) =>
        useFrameLockStore.getState().isEscapeLocked(nodeId, frameId),
      isEnterLocked: (nodeId, frameId) =>
        useFrameLockStore.getState().isEnterLocked(nodeId, frameId),
    }),

    // Page reads — sourced from the live doc + the per-user active-page store.
    getPages: () => {
      const doc = getCurrentDoc();
      if (!doc) return [];
      return doc.getPages().map((p) => ({ id: p.id, name: p.name }));
    },
    getActivePageId: () => useActivePageStore.getState().activePageId ?? '',

    // Scene mutations
    addNode: (node, parentId, index) =>
      useSceneStore.getState().addNode(node, parentId, index),
    removeNode: (id) => useSceneStore.getState().removeNode(id),
    moveNode: (id, newParentId, index) =>
      useSceneStore.getState().moveNode(id, newParentId, index),
    reorderChildren: (parentId, newOrder) =>
      useSceneStore.getState().reorderChildren(parentId, newOrder),
    updateNode: (id, partial) => useSceneStore.getState().updateNode(id, partial),
    updateComponent: (id, key, partial) =>
      useSceneStore.getState().updateComponent(id, key, partial as any),
    updateCollectionItem: (nodeId, collection, index, partial) =>
      requireGraph().updateCollectionItem(nodeId, collection, index, partial),
    insertCollectionItem: (nodeId, collection, item, index) =>
      requireGraph().insertCollectionItem(nodeId, collection, item, index),
    removeCollectionItem: (nodeId, collection, index) =>
      requireGraph().removeCollectionItem(nodeId, collection, index),

    // Labeled interaction commit. The callback receives the scene capability
    // owned by the active workspace action, so the full edit becomes one undo
    // entry carrying `label`.
    commit: async (label, fn) => {
      const doc = getCurrentDoc();
      if (!doc) throw new Error('Cannot commit without an active workspace document');
      const graph = requireGraph();
      const page = doc.getPages().find((candidate) => candidate.sceneGraph === graph);
      if (!page) throw new Error('Active scene graph does not belong to the current workspace document');
      const result = await actionRunnerFor(doc).run(label, (mutation) => fn(mutation.scene(page.id)));
      if (!result.ok) throw new AtomicError(label, result.error.cause, result.error.rolledBack);
    },

    // Ephemeral document writes used by operations that deliberately opt into
    // the document's non-undoable live channel.
    commitEphemeral: (fn) => {
      const doc = getCurrentDoc();
      if (doc) doc.ephemeralLive(fn);
      else fn();
    },

    // Selection mutations
    select: (ids) => useSelectionStore.getState().setSelection(ids),
    deselect: (id) => useSelectionStore.getState().deselect(id),
    toggleSelect: (id) => useSelectionStore.getState().toggleSelect(id),
    clearSelection: () => useSelectionStore.getState().clearSelection(),
    setHovered: (id) => useSelectionStore.getState().setHovered(id),
    setDropTargetFrame: (id) => useSelectionStore.getState().setDropTargetFrame(id),

    // Other mutations
    setViewport: (v) => useViewportStore.getState().setViewport(v),
    setActiveTool: (tool) => useToolStore.getState().setTool(tool as any),
    setActiveSubTool: (tool, subTool) =>
      useToolStore.getState().setSubTool(tool as any, subTool),
    setCursor: () => {
      // Canvas manages cursor directly via CSS on the canvas element.
    },
    setLock: (nodeId, frameId, kind) =>
      useFrameLockStore.getState().setLock(nodeId, frameId, kind),
    clearLock: (nodeId) => useFrameLockStore.getState().clearLock(nodeId),
    tryReleaseLock: (nodeId) => tryReleaseFrameLock(nodeId),
    setEditingPathId: (id) => useSelectionStore.getState().setEditingPathId(id),

    // Page mutations
    setActivePage: (pageId: string) =>
      useActivePageStore.getState().setActivePageId(pageId),

    // Canvas background (shared doc state). No atomic wrapper here — this is only
    // ever called from a gesture's `commit(...)` docState write-back, which
    // already opened the labeled workspace action; the nested doc write
    // coalesces into it, so a background drag stays ONE undo entry.
    setCanvasBackground: (bg) => getCurrentDoc()?.setCanvasBackground(bg),

    // Editing
    getEditingState: () => {
      const s = useEditingStore.getState();
      return {
        nodeId: s.nodeId,
        cursorPos: s.cursorPos,
        selectionStart: s.selectionStart,
        selectionEnd: s.selectionEnd,
      };
    },
    enterEditing: (nodeId: string) => useEditingStore.getState().enterEditing(nodeId),
    exitEditing: () => useEditingStore.getState().exitEditing(),
    updateEditingCursor: (pos: number, selStart: number | null, selEnd: number | null) =>
      useEditingStore.getState().updateCursor(pos, selStart, selEnd),

    // Component operations
    createComponentFromSelection: () => createComponentFromSelection(),
    createInstance: (componentSetId, position, variantId) => {
      const result = createInstanceSync({ componentSetId, position, variantId });
      return result.ok ? result.data!.instanceId : null;
    },
    removeComponent: (nodeId, key) =>
      useSceneStore.getState().removeComponent(nodeId, key),

    // Variables
    getVariableStore: () => {
      const doc = getCurrentDoc();
      return doc?.variableStore ?? null;
    },

    // Auto-layout
    toggleAutoLayoutOnSelection: () => toggleAutoLayoutFromSelection(),

    // Observation — re-run whenever any contributing store mutates.
    //
    // Coverage note (render-on-demand wake sources): this aggregate covers the
    // 8 Zustand stores + canvas background + scene (scene reaches it via
    // useSceneStore, bumped by attachSceneGraph's subscribeAll). It deliberately
    // does NOT cover the VariableStore or the PresenceProvider — CanvasEngine
    // subscribes to those two SEPARATELY (via getVariableStore().subscribe and
    // presence.subscribe) so the wake wiring stays in the renderer and we avoid
    // double-firing the same notification through two channels.
    subscribe: (listener) => {
      const doc = getCurrentDoc();
      const unsubs = [
        useSceneStore.subscribe(listener),
        useSelectionStore.subscribe(listener),
        useViewportStore.subscribe(listener),
        useToolStore.subscribe(listener),
        useAppThemeStore.subscribe(listener),
        useFrameLockStore.subscribe(listener),
        useActivePageStore.subscribe(listener),
        useEditingStore.subscribe(listener),
        doc ? doc.subscribeCanvasBackground(listener) : () => {},
      ];
      return () => unsubs.forEach((u) => u());
    },
  };
}
