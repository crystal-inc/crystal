import type { CanvasStateProvider } from '@repo/renderer';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useAppThemeStore } from '@/shared/stores/theme';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';
import { tryReleaseFrameLock } from '@/features/editor/core/operations/locks';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { createInstanceSync } from '@/features/editor/core/operations/component-nodes/createInstance';
import { getCurrentDoc } from './currentDoc';
import { toggleAutoLayoutFromSelection } from '@/features/editor/core/operations/interactive/toggleAutoLayoutFromSelection';

import { cssToPixi } from '@repo/paint';

/**
 * Selection highlight color while AI mode is on — the AI icon orchid (#DC8FE8,
 * the `--ai` token), matching the renderer's AI "generation theatre" accent
 * (`AI_PINK`) + the AI icon in the input. Signals the current selection is what
 * you're talking to the AI about, and keeps every AI colour unified.
 */
export const AI_SELECTION_COLOR = cssToPixi('#DC8FE8');

let cachedTheme: string | null = null;
let cachedThemeResult: ReturnType<CanvasStateProvider['getTheme']> | null = null;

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
      const { aiMode } = useAiAgentStore.getState();
      const doc = getCurrentDoc();
      const canvasBg = doc?.getCanvasBackground() ?? { pattern: 'dots' as const, color: '#f6f7f8' };
      // `aiMode` participates in the cache key so toggling it busts the cache —
      // otherwise the renderer keeps painting the old selection color.
      const cacheKey = `${theme}|${canvasBg.pattern}|${canvasBg.color}|${aiMode}`;
      if (cachedTheme === cacheKey && cachedThemeResult) return cachedThemeResult;

      const style = getComputedStyle(document.documentElement);
      const dotColorRaw = style.getPropertyValue('--canvas-dot').trim() || '#e0e0e0';
      const dotColor = cssToPixi(dotColorRaw);
      const primaryRaw = style.getPropertyValue('--primary').trim() || '#4f6ef7';
      const selectionRaw = style.getPropertyValue('--selection').trim() || '#2196F3';
      const background = cssToPixi(canvasBg.color);
      const primaryColor = cssToPixi(primaryRaw);
      // In AI mode the selection turns pink to signal the agent context.
      const selectionColor = aiMode ? AI_SELECTION_COLOR : cssToPixi(selectionRaw);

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

    // Labeled gesture commit — routes through the active WorkspaceDoc so
    // the whole `fn()` body lands in a single undo stack entry carrying
    // `label`. Falls back to running `fn` directly if the doc hasn't been
    // mounted yet (shouldn't happen at runtime; guards against initialization
    // races in tests).
    commit: async (label, fn) => {
      const doc = getCurrentDoc();
      if (doc) await doc.atomic(label, fn);
      else fn();
    },

    // Live-preview writes from a gesture (pointermove). Not tracked by
    // undo; the gesture's pointerup pairs this with a single `commit(label)`
    // so the whole gesture is one undo entry. Falls back to running `fn`
    // directly in test setups where the doc hasn't mounted yet.
    commitEphemeral: (fn) => {
      const doc = getCurrentDoc();
      if (doc) doc.ephemeralTransact(fn);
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

    // Image registry — resolve an ImagePaint's content hash to its bytes so the
    // renderer can bake the texture. Backed by the active WorkspaceDoc.
    getImage: (hash) => getCurrentDoc()?.getImage(hash) ?? null,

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
        useAiAgentStore.subscribe(listener),
        doc ? doc.subscribeCanvasBackground(listener) : () => {},
      ];
      return () => unsubs.forEach((u) => u());
    },
  };
}
