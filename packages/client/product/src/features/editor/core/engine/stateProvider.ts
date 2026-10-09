import { registerCanonicalSelectionProvider } from '@repo/renderer/core/CanonicalSelectionSpatialFold';
import type { CanvasStateProvider } from '@repo/renderer';
import type { ComponentIndexReader } from '@repo/engine/scene';
import type { NodeComponents } from '@repo/engine/nodes';
import type { ToolId } from '@/features/editor/core/types/tools';
import {
  createCacheScope,
  devTrace,
  devTraceId,
  devTraceObjectId,
} from '@repo/shared';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useAppThemeStore } from '@/shared/stores/theme';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { tryReleaseFrameLock } from '@/features/editor/core/operations/locks';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { createInstanceSync } from '@/features/editor/core/operations/component-nodes/createInstance';
import { getCurrentDoc } from './currentDoc';
import { canCommitAutomaticGeometry } from './automaticGeometryPolicy';
import { toggleAutoLayoutFromSelection } from '@/features/editor/core/operations/interactive/toggleAutoLayoutFromSelection';
import {
  runWorkspaceAction,
  runWorkspaceActionWithReceipt,
} from '@/features/editor/core/workspace/workspaceActions';
import { findScenePage } from './scenePage';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { createCurrentCreationPropertyCapture } from '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { getClientHost } from '@/platform';

import { cssToRgb24, cssToRgba32 } from '@repo/paint';

const themeCacheScope = createCacheScope();
const cachedTheme = themeCacheScope.slot<string | null>(null);
const cachedThemeResult = themeCacheScope.slot<ReturnType<
  CanvasStateProvider['getTheme']
> | null>(null);

// Vite replaces the text of a <style> element on CSS HMR. The theme memo must
// be dropped then, rather than reading computed CSS on every canvas frame.
// `?.`: the headless perf CLI imports this under plain tsx, where Vite's env is absent.
if (
  import.meta.env?.DEV &&
  typeof document !== 'undefined' &&
  typeof MutationObserver !== 'undefined'
) {
  const stylesheetObserver = new MutationObserver((mutations) => {
    if (
      mutations.some(
        (mutation) =>
          mutation.target instanceof HTMLStyleElement ||
          [...mutation.addedNodes, ...mutation.removedNodes].some(
            (node) => node instanceof HTMLStyleElement,
          ),
      )
    ) {
      themeCacheScope.clear();
    }
  });
  stylesheetObserver.observe(document.head, { childList: true, subtree: true });
  import.meta.hot?.dispose(() => stylesheetObserver.disconnect());
}

/**
 * Drop the memo above. Module-scoped, so it outlives any provider instance.
 *
 * Its cache key is `theme|pattern|color`, but the value also comes from
 * `getComputedStyle(document.documentElement)`. CSS HMR invalidates the memo
 * above; a measurement harness that tears down one document and creates the
 * next still needs to reset it explicitly.
 *
 * Measurement-only, and internal to this package: reached through
 * `__resetForMeasurement` in the `./testing` subpath, never by product code.
 */
export function __resetThemeCacheForMeasurement(): void {
  themeCacheScope.clear();
}

const getCreationProperties: CanvasStateProvider['getCreationProperties'] = (
  type,
) => creationPropertyMemory.get(type);

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

/**
 * The application owns an observable workspace SceneGraph even though the
 * renderer only requires the narrower SceneGraphLike contract. Keep that
 * stronger fact at the composition boundary so read-only product services such
 * as the canvas accessibility mirror can subscribe without a type assertion.
 */
export type AppCanvasStateProvider = Omit<CanvasStateProvider, 'getGraph'> & {
  getGraph(): ReturnType<typeof requireGraph>;
};

function requireActiveWorkspaceScene() {
  const graph = requireGraph();
  const doc = getCurrentDoc();
  if (!doc) {
    throw new Error('Cannot commit without an active workspace document');
  }
  const page = findScenePage(doc, graph);
  if (!page) {
    throw new Error(
      'Active scene graph does not belong to the current workspace document',
    );
  }
  return { doc, graph, page };
}

export function createStateProvider(): AppCanvasStateProvider {
  const providerId = devTraceId('state-provider');
  devTrace('state-provider.created', () => ({ providerId }));
  const provider: AppCanvasStateProvider = {
    // Scene reads
    getScene: () => {
      const graph = requireGraph();
      return { nodes: graph.getAllNodes(), rootIds: graph.getRootIds() };
    },
    getGraph: () => requireGraph(),
    canCommitDerivedGeometry: () => {
      const doc = getCurrentDoc();
      return doc === null || canCommitAutomaticGeometry(doc.id);
    },
    getComponentIndex: () =>
      getCurrentDoc()?.componentIndex ?? EMPTY_COMPONENT_INDEX,

    // Selection reads
    getSelection: () => {
      const s = useSelectionStore.getState();
      return {
        targets: s.selection.targets,
        hoveredTarget: s.hoveredTarget,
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
    getCreationProperties,
    createCreationPropertyCapture: createCurrentCreationPropertyCapture,

    getTheme: () => {
      const { theme } = useAppThemeStore.getState();
      const canvasBg = useCanvasPreferencesStore.getState().background;
      const cacheKey = `${theme}|${canvasBg.pattern}|${canvasBg.color}`;
      if (cachedTheme.current === cacheKey && cachedThemeResult.current)
        return cachedThemeResult.current;

      const style = getComputedStyle(document.documentElement);
      const dotColorRaw =
        style.getPropertyValue('--canvas-dot').trim() || '#e0e0e0';
      const dotColor = cssToRgb24(dotColorRaw);
      const selectionRaw = style.getPropertyValue('--selection').trim();
      if (!selectionRaw) {
        throw new Error('Missing required --selection canvas color token');
      }
      const canvasColor = resolveWorkSurfaceColor(canvasBg.color, theme);
      const background = cssToRgb24(canvasColor);
      // Accent colors ride the render-core chrome wire, which is 0xRRGGBBAA
      // straight — so they carry alpha (a translucent `--selection` is honored);
      // `background` / `dotColor` feed the opaque background pass and stay 0xRRGGBB.
      const selectionColor = cssToRgba32(selectionRaw);

      cachedTheme.current = cacheKey;
      cachedThemeResult.current = {
        theme,
        dotColor,
        background,
        selectionColor,
        backgroundPattern: canvasBg.pattern,
        canvasColor,
      };
      return cachedThemeResult.current;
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
    getActivePageId: () => {
      const selected = useActivePageStore.getState().activePageId;
      const doc = getCurrentDoc();
      if (!doc) return selected ?? '';
      return findScenePage(doc, requireGraph())?.id ?? selected ?? '';
    },

    // Scene mutations
    addNode: (node, parentId, index) =>
      useSceneStore.getState().addNode(node, parentId, index),
    removeNode: (id) => useSceneStore.getState().removeNode(id),
    moveNode: (id, newParentId, index) =>
      useSceneStore.getState().moveNode(id, newParentId, index),
    reorderChildren: (parentId, newOrder) =>
      useSceneStore.getState().reorderChildren(parentId, newOrder),
    updateNode: (id, partial) =>
      useSceneStore.getState().updateNode(id, partial),
    // Written explicitly generic rather than letting `CanvasStateProvider` type it
    // contextually: contextual typing instantiates `K` at its constraint, so `partial`
    // widens to a union over every component and stops correlating with `key`.
    updateComponent: <K extends keyof NodeComponents>(
      id: string,
      key: K,
      partial: Partial<NonNullable<NodeComponents[K]>>,
    ) => useSceneStore.getState().updateComponent(id, key, partial),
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
      const { doc, graph, page } = requireActiveWorkspaceScene();
      devTrace('state-provider.commit.requested', () => ({
        providerId,
        label,
        doc: devTraceObjectId(doc, 'doc'),
        graph: devTraceObjectId(graph, 'graph'),
        activePageId: useActivePageStore.getState().activePageId,
      }));
      try {
        await runWorkspaceAction(doc, label, (mutation) => {
          const mutationScene = mutation.scene(page.id);
          devTrace('state-provider.commit.callback', () => ({
            providerId,
            label,
            pageId: page.id,
            graph: devTraceObjectId(graph, 'graph'),
            mutationScene: devTraceObjectId(mutationScene, 'graph-capability'),
          }));
          return fn(mutationScene, mutation);
        });
        devTrace('state-provider.commit.resolved', () => ({
          providerId,
          label,
          pageId: page.id,
        }));
      } catch (error) {
        devTrace('state-provider.commit.rejected', () => ({
          providerId,
          label,
          pageId: page.id,
          error,
        }));
        throw error;
      }
    },

    commitWithHistoryReceipt: async (label, fn) => {
      const { doc, page } = requireActiveWorkspaceScene();
      const { receipt } = await runWorkspaceActionWithReceipt(
        doc,
        label,
        (mutation) => fn(mutation.scene(page.id), mutation),
      );
      return receipt;
    },

    commitEditIntents: (label, intents) =>
      commitEditIntents(label, intents, requireGraph()),

    // Ephemeral document writes used by operations that deliberately opt into
    // the document's non-undoable live channel.
    commitEphemeral: (fn) => {
      const doc = getCurrentDoc();
      if (doc) doc.ephemeralLive(fn);
      else fn();
    },

    // Selection mutations
    beginSelectionInteraction: () =>
      useSelectionStore.getState().beginSelectionInteraction(),
    select: (targets, presentation) =>
      useSelectionStore.getState().setSelection(targets, presentation),
    deselect: (target, presentation) =>
      useSelectionStore.getState().deselect(target, presentation),
    toggleSelect: (target, presentation) =>
      useSelectionStore.getState().toggleSelect(target, presentation),
    clearSelection: (presentation) =>
      useSelectionStore.getState().clearSelection(presentation),
    setHovered: (target) => useSelectionStore.getState().setHovered(target),
    setDropTargetFrame: (id) =>
      useSelectionStore.getState().setDropTargetFrame(id),

    // Other mutations
    setViewport: (v) => useViewportStore.getState().setViewport(v),
    // `CanvasStateProvider` types a tool as an opaque `string` on purpose — the
    // renderer must not know this app's tool union. Narrowing back to `ToolId` here
    // is the app re-asserting what it alone knows: every id the renderer echoes
    // came from this store in the first place.
    setActiveTool: (tool) => useToolStore.getState().setTool(tool as ToolId),
    setActiveSubTool: (tool, subTool) =>
      useToolStore.getState().setSubTool(tool as ToolId, subTool),
    setCursor: (cursor) => {
      const renderer = getClientHost().renderer;
      if (renderer.kind === 'native' && cursor) {
        renderer.setCanvasCursor?.(cursor);
      }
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
    enterEditing: (nodeId, initialTextCreationProperties, entrySelection) =>
      useEditingStore
        .getState()
        .enterEditing(nodeId, initialTextCreationProperties, entrySelection),
    exitEditing: () => useEditingStore.getState().exitEditing(),
    updateEditingCursor: (
      pos: number,
      selStart: number | null,
      selEnd: number | null,
    ) => useEditingStore.getState().updateCursor(pos, selStart, selEnd),

    // Component operations
    createComponentFromSelection: () => createComponentFromSelection(),
    createInstance: (componentSetId, position, variantId, reservedName) => {
      const result = createInstanceSync(
        {
          componentSetId,
          position,
          variantId,
        },
        reservedName,
      );
      return result.ok ? result.data!.instanceId : null;
    },
    removeComponent: (nodeId, key) =>
      useSceneStore.getState().removeComponent(nodeId, key),

    // Tokens
    getTokenStore: () => {
      const doc = getCurrentDoc();
      return doc?.tokenStore ?? null;
    },

    // Auto-layout
    toggleAutoLayoutOnSelection: () => toggleAutoLayoutFromSelection(),

    // Observation — re-run whenever any contributing store mutates.
    //
    // Coverage note (render-on-demand wake sources): this aggregate covers the
    // Zustand stores + scene (scene reaches it via
    // useSceneStore, bumped by attachSceneGraph's subscribeAll). It deliberately
    // does NOT cover the TokenStore or the PresenceProvider — the engine
    // subscribes to those two SEPARATELY (via getTokenStore().subscribe and
    // presence.subscribe) so the wake wiring stays in the renderer and we avoid
    // double-firing the same notification through two channels.
    subscribe: (listener) => {
      // Parent bootstrap cleanup detaches the graph before React cleans up
      // the canvas children. Renderer listeners require a live graph, so
      // teardown store writes must not wake them during that window.
      const notify = () => {
        if (useSceneStore.getState().graph !== null) listener();
      };
      const unsubs = [
        useSceneStore.subscribe(notify),
        useSelectionStore.subscribe((state, previous) => {
          // Layers-only completion is not a canvas selection/hover mutation.
          if (
            state.selection !== previous.selection ||
            state.hoveredTarget !== previous.hoveredTarget ||
            state.dropTargetFrameId !== previous.dropTargetFrameId ||
            state.editingPathId !== previous.editingPathId
          )
            notify();
        }),
        useViewportStore.subscribe(notify),
        useToolStore.subscribe(notify),
        useAppThemeStore.subscribe(notify),
        useFrameLockStore.subscribe(notify),
        useActivePageStore.subscribe(notify),
        useEditingStore.subscribe(notify),
        useCanvasPreferencesStore.subscribe(notify),
      ];
      return () => unsubs.forEach((u) => u());
    },
  };
  registerCanonicalSelectionProvider(provider);
  return provider;
}
