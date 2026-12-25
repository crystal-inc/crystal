import { readCanvasSelectionToken } from './canvasStyles';
import { captureCanvasCommandSelection } from './captureCanvasCommandSelection';
import {
  isWorkspaceEditable,
  getWorkspaceEditAuthority,
} from '../workspace/workspaceEditAuthority';
import {
  settleComponentSourceScope,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import type { SceneGraphsByPage } from '@repo/engine/scene';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';
import type { PresenceProvider } from '@repo/renderer';
import { getCurrentLocalScene } from './currentLocalScene';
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
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useDrawingStrokeStore } from '@/features/editor/core/stores/drawingStrokes';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useAppThemeStore } from '@/shared/stores/theme';
import {
  tryReleaseFrameLock,
  tryReleaseFrameLocks,
} from '@/features/editor/core/operations/locks';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { nudgeFromSelection } from '@/features/editor/core/operations/interactive/nudgeFromSelection';
import { createInstanceSync } from '@/features/editor/core/operations/component-nodes/createInstance';
import { getCurrentDoc } from './currentDoc';
import { effectivePageCanvasBackground } from '../pages/pageCanvasBackground';
import {
  mainCanvasViewState,
  ownCanvasViewState,
  type CanvasStateBinding,
} from './canvasStateBinding';
import { createCreationPropertyCaptureContext } from '../creation-property-memory/currentCreationPropertyContext';

import { canCommitAutomaticGeometry } from './automaticGeometryPolicy';
import { toggleAutoLayoutFromSelection } from '@/features/editor/core/operations/interactive/toggleAutoLayoutFromSelection';
import {
  runWorkspaceAction,
  runWorkspaceActionWithReceipt,
  submitWorkspaceCommand,
} from '@/features/editor/core/workspace/workspaceActions';
import { findScenePage } from './scenePage';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import {
  captureCreationProperties,
  createCurrentCreationPropertyCapture,
} from '@/features/editor/core/creation-property-memory/captureCurrentCreationProperties';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { rememberDuplicate } from '@/features/editor/core/operations/duplicateRepeat';
import { getClientHost } from '@/platform';
import { captureSelectionSnapshot } from '../workspace/captureSelection';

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

export function createStateProvider(
  owner?:
    | CanvasStateBinding
    | {
        readonly document: WorkspaceDoc | null;
        readonly getGraph?: () => ReturnType<typeof requireGraph>;
      },
  options: {
    readonly acceptsCommands?: () => boolean;
  } = {},
): AppCanvasStateProvider {
  const binding: CanvasStateBinding | undefined =
    owner && 'state' in owner
      ? owner
      : owner?.document
        ? (() => {
            const document = owner.document!;
            let graph = owner.getGraph
              ? undefined
              : (mainCanvasViewState.scene.getState().graph ??
                document.getUserPages()[0]?.sceneGraph);
            const getGraph = () => {
              if (owner.getGraph) graph = owner.getGraph();
              else {
                const current = mainCanvasViewState.scene.getState().graph;
                if (current && findScenePage(document, current))
                  graph = current;
              }
              if (!graph || !findScenePage(document, graph))
                throw new Error(
                  'Captured workspace scene is no longer available',
                );
              return graph;
            };
            return {
              document,
              state: mainCanvasViewState,
              signal: new AbortController().signal,
              getGraph,
              getPage: () => findScenePage(document, getGraph())!,
              isCurrent: () =>
                getCurrentDoc() === document &&
                mainCanvasViewState.scene.getState().graph === getGraph(),
            };
          })()
        : undefined;
  const state = binding?.state ?? mainCanvasViewState;
  const getDocument = () =>
    binding?.document ??
    (owner && !('state' in owner) ? owner.document : getCurrentDoc());
  const getGraph = () =>
    binding
      ? binding.getGraph()
      : owner && !('state' in owner) && owner.getGraph
        ? owner.getGraph()
        : requireGraph();
  const ownsView = () => !binding || binding.isCurrent();
  const updateView = (action: () => void): void => {
    if (ownsView()) action();
  };
  /** This canvas's page, or `undefined` while there is none to read. */
  const currentPage = () => {
    if (binding) return binding.signal.aborted ? undefined : binding.getPage();
    const doc = getCurrentDoc();
    const graph = state.scene.getState().graph;
    return doc && graph ? findScenePage(doc, graph) : undefined;
  };
  const captureScene = () => {
    if (!binding) {
      if (owner && !('state' in owner) && !owner.document)
        throw new Error('Cannot commit without an active workspace document');
      return requireActiveWorkspaceScene();
    }
    binding.signal.throwIfAborted();
    const page = binding.getPage();
    return { doc: binding.document, page, graph: page.sceneGraph };
  };
  const assertLegacyEditorScene = () => {
    if (owner && !('state' in owner) && binding && !binding.isCurrent())
      throw new Error(
        'Legacy editor operation does not own the captured workspace scene',
      );
  };
  const captureHistorySelection = () =>
    captureSelectionSnapshot(state.selection.getState());
  const providerId = devTraceId('state-provider');
  devTrace('state-provider.created', () => ({ providerId }));
  const provider: AppCanvasStateProvider = {
    isEditable: () => isWorkspaceEditable(getDocument()),
    // The one gate every editing key, clipboard event, drop and history step
    // asks: a played canvas takes none of them.
    acceptsCommands: () =>
      !useToolStore.getState().presenting &&
      (options.acceptsCommands?.() ?? true),
    captureOperationState: (options) => {
      if (binding && !binding.isCurrent()) return null;
      if (!binding && !options?.snapshotSelection) return provider;
      const { doc, page } = captureScene();
      const ownsPage = () => ownsView() && currentPage() === page;
      const ownedState = ownCanvasViewState(state, ownsPage);

      return createStateProvider({
        document: doc,
        signal: binding?.signal ?? new AbortController().signal,
        getGraph: () => page.sceneGraph,
        getPage: () => page,
        isCurrent: ownsPage,
        state: {
          ...ownedState,
          selection: options?.snapshotSelection
            ? captureCanvasCommandSelection(state.selection, ownsPage)
            : ownedState.selection,
          viewport: state.viewport,
          viewportSize: state.viewportSize,
        },
      });
    },
    submitCommand: (command) =>
      submitWorkspaceCommand(captureScene().doc, command),

    // Scene reads
    getScene: () => {
      const graph = getGraph();
      return { nodes: graph.getAllNodes(), rootIds: graph.getRootIds() };
    },
    getGraph: () => getGraph(),
    canCommitDerivedGeometry: () => {
      const doc = getDocument();
      return (
        isWorkspaceEditable(doc) &&
        (doc === null || canCommitAutomaticGeometry(doc.id))
      );
    },
    canProjectDerivedGeometry: () => {
      const doc = getDocument();
      return doc !== null && canCommitAutomaticGeometry(doc.id);
    },
    getGeometryPublicationPermit: (source) => {
      const doc = getDocument();
      if (!doc || !isWorkspaceEditable(doc)) return null;
      const sourcePermit = doc.captureAuthoredGeometrySource(source);
      if (!sourcePermit) return null;
      const authority = getWorkspaceEditAuthority(doc);
      const snapshot = authority?.getSnapshot();
      return () =>
        sourcePermit() &&
        getWorkspaceEditAuthority(doc) === authority &&
        authority?.getSnapshot() === snapshot &&
        isWorkspaceEditable(doc) &&
        canCommitAutomaticGeometry(doc.id);
    },
    getComponentIndex: () =>
      getDocument()?.componentIndex ?? EMPTY_COMPONENT_INDEX,
    // The open document's program registry: the definitions program fills
    // and effects on the canvas are encoded against. A document still waiting
    // for the server's state has no registry (and no page to draw) yet.
    getProgramDefinitions: () => {
      const doc = getDocument();
      return doc && !doc.isAwaitingAuthority() ? doc.programs : null;
    },

    // Selection reads
    getSelection: () => {
      const s = state.selection.getState();
      return {
        targets: s.selection.targets,
        hoveredTarget: s.hoveredTarget,
        dropTargetFrameId: s.dropTargetFrameId,
      };
    },

    // Other reads
    getViewport: () => {
      const { x, y, scale } = state.viewport.getState();
      return { x, y, scale };
    },

    isPresenting: () => useToolStore.getState().presenting,
    getActiveTool: () => {
      const t = useToolStore.getState();
      const activeSubTool = t.activeSubTools[t.activeTool] ?? '';
      return {
        activeTool: t.activeTool,
        activeSubTool,
      };
    },
    drawingStroke: {
      get: (tool) => useDrawingStrokeStore.getState().strokes[tool],
      subscribe: (tool, listener) =>
        useDrawingStrokeStore.subscribe((next, previous) => {
          if (next.strokes[tool] !== previous.strokes[tool]) listener();
        }),
    },
    getCreationProperties,
    createCreationPropertyCapture: () => {
      if (!binding) return createCurrentCreationPropertyCapture();
      const target = captureScene();
      const context = createCreationPropertyCaptureContext(
        target.doc,
        target.page,
        target.graph,
      );
      return (targets) => captureCreationProperties(targets, context);
    },

    getTheme: () => {
      const { theme } = useAppThemeStore.getState();
      const canvasBg = effectivePageCanvasBackground(
        currentPage(),
        useCanvasPreferencesStore.getState().background,
        theme,
      );
      const cacheKey = `${theme}|${canvasBg.pattern}|${canvasBg.color}`;
      if (cachedTheme.current === cacheKey && cachedThemeResult.current)
        return cachedThemeResult.current;

      const style = getComputedStyle(document.documentElement);
      const dotColorRaw =
        style.getPropertyValue('--canvas-dot').trim() || '#e0e0e0';
      const dotColor = cssToRgb24(dotColorRaw);
      const selectionRaw = readCanvasSelectionToken(style);
      const canvasColor = canvasBg.color;
      const background = cssToRgb24(canvasColor);
      // Accent colors ride the render-core chrome wire, which is 0xRRGGBBAA
      // straight, so they carry alpha (a translucent `--selection` is honored);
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

    getEditingPathId: () => state.selection.getState().editingPathId,

    getLocks: () => ({
      isEscapeLocked: (nodeId, frameId) =>
        state.locks.getState().isEscapeLocked(nodeId, frameId),
      isEnterLocked: (nodeId, frameId) =>
        state.locks.getState().isEnterLocked(nodeId, frameId),
    }),

    // Page reads: sourced from the live doc + the per-user active-page store.
    getPages: () => {
      const doc = getDocument();
      if (!doc) return [];
      return doc.getUserPages().map((p) => ({ id: p.id, name: p.name }));
    },
    getActivePageId: () => {
      const selected = state.page.getState().activePageId;
      const doc = getDocument();
      if (!doc) return selected ?? '';
      return findScenePage(doc, getGraph())?.id ?? selected ?? '';
    },

    // Scene mutations
    addNode: (node, parentId, index) =>
      getGraph().addNode(node, parentId ?? undefined, index),
    removeNode: (id) => getGraph().removeNode(id),
    moveNode: (id, newParentId, index) =>
      getGraph().moveNode(id, newParentId, index),
    reorderChildren: (parentId, newOrder) =>
      getGraph().reorderChildren(parentId, newOrder),
    updateNode: (id, partial) => getGraph().updateNode(id, partial),
    // Written explicitly generic rather than letting `CanvasStateProvider` type it
    // contextually: contextual typing instantiates `K` at its constraint, so `partial`
    // widens to a union over every component and stops correlating with `key`.
    updateComponent: <K extends keyof NodeComponents>(
      id: string,
      key: K,
      partial: Partial<NonNullable<NodeComponents[K]>>,
    ) => getGraph().updateComponent(id, key, partial),
    updateCollectionItem: (nodeId, collection, itemId, partial) =>
      getGraph().updateCollectionItem(nodeId, collection, itemId, partial),
    insertCollectionItem: (nodeId, collection, item, index) => {
      getGraph().insertCollectionItem(nodeId, collection, item, index);
    },
    removeCollectionItem: (nodeId, collection, itemId) =>
      getGraph().removeCollectionItem(nodeId, collection, itemId),

    // Labeled interaction commit. The callback receives the scene capability
    // owned by the active workspace action, so the full edit becomes one undo
    // entry carrying `label`.
    commit: async (label, fn) => {
      const { doc, graph, page } = captureScene();
      devTrace('state-provider.commit.requested', () => ({
        providerId,
        label,
        doc: devTraceObjectId(doc, 'doc'),
        graph: devTraceObjectId(graph, 'graph'),
        activePageId: state.page.getState().activePageId,
      }));
      try {
        await runWorkspaceAction(
          doc,
          label,
          (mutation) => {
            const mutationScene = mutation.scene(page.id);
            devTrace('state-provider.commit.callback', () => ({
              providerId,
              label,
              pageId: page.id,
              graph: devTraceObjectId(graph, 'graph'),
              mutationScene: devTraceObjectId(
                mutationScene,
                'graph-capability',
              ),
            }));
            return withCommitDocument(doc, mutation, () =>
              fn(mutationScene, mutation),
            );
          },
          captureHistorySelection,
        );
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
      const { doc, page } = captureScene();
      const { receipt } = await runWorkspaceActionWithReceipt(
        doc,
        label,
        (mutation) =>
          withCommitDocument(doc, mutation, () =>
            fn(mutation.scene(page.id), mutation),
          ),
        captureHistorySelection,
      );
      return receipt;
    },

    settleRemovedComponentSources: (scenes, nodes) => {
      const doc = commitDocuments.get(scenes);
      if (!doc) {
        throw new Error(
          'Removed component sources settle only inside their own commit',
        );
      }
      // A repair can leave a layer unwritable: the settle diagnoses it.
      settleComponentSourceScope(
        doc,
        scenes as WorkspaceMutationContext,
        nodes,
        TOKEN_GEOMETRY_PROPAGATION,
      );
    },

    commitEditIntents: (label, intents) => {
      const { doc, graph } = captureScene();
      return commitEditIntents(
        label,
        intents,
        graph,
        doc,
        captureHistorySelection,
      );
    },

    // Ephemeral document writes used by operations that deliberately opt into
    // the document's non-undoable live channel.
    commitEphemeral: (fn) => {
      const doc = getDocument();
      if (doc) doc.ephemeralLive(fn);
      else fn();
    },

    // Selection mutations
    beginSelectionInteraction: () => {
      if (!ownsView())
        return Object.assign(() => {}, { isCurrent: () => false });
      const finish = state.selection.getState().beginSelectionInteraction();
      return Object.assign(
        (committed: boolean) => finish(committed && ownsView()),
        {
          isCurrent: () => ownsView() && (finish.isCurrent?.() ?? true),
        },
      );
    },
    followCreationProperties: () =>
      updateView(() => state.selection.getState().followCreationProperties()),
    // An Alt-drag duplicate: Cmd/Ctrl+D on its copies repeats its offset.
    rememberDuplicate: (pairs) => rememberDuplicate(getGraph(), pairs),
    select: (targets, presentation) =>
      updateView(() =>
        state.selection.getState().setSelection(targets, presentation),
      ),
    deselect: (target, presentation) =>
      updateView(() =>
        state.selection.getState().deselect(target, presentation),
      ),
    toggleSelect: (target, presentation) =>
      updateView(() =>
        state.selection.getState().toggleSelect(target, presentation),
      ),
    clearSelection: (presentation) =>
      updateView(() => state.selection.getState().clearSelection(presentation)),
    setHovered: (target) =>
      updateView(() => state.selection.getState().setHovered(target)),

    setDropTargetFrame: (id) =>
      updateView(() => state.selection.getState().setDropTargetFrame(id)),

    // Other mutations
    setViewport: (v) =>
      updateView(() => state.viewport.getState().setViewport(v)),
    // `CanvasStateProvider` types a tool as an opaque `string` on purpose: the
    // renderer must not know this app's tool union. Narrowing back to `ToolId` here
    // is the app re-asserting what it alone knows: every id the renderer echoes
    // came from this store in the first place.
    setActiveTool: (tool) =>
      updateView(() => useToolStore.getState().setTool(tool as ToolId)),
    setActiveSubTool: (tool, subTool) =>
      updateView(() =>
        useToolStore.getState().setSubTool(tool as ToolId, subTool),
      ),
    setCursor: (cursor) => {
      const renderer = getClientHost().renderer;
      if (renderer.kind === 'native' && cursor) {
        renderer.setCanvasCursor?.(cursor);
      }
    },
    setLock: (nodeId, frameId, kind) =>
      updateView(() => state.locks.getState().setLock(nodeId, frameId, kind)),
    clearLock: (nodeId) =>
      updateView(() => state.locks.getState().clearLock(nodeId)),
    tryReleaseLock: (nodeId, pointerWorld) =>
      updateView(() =>
        tryReleaseFrameLock(
          nodeId,
          state.locks.getState(),
          getGraph(),
          pointerWorld,
        ),
      ),
    tryReleaseLocks: (nodeIds, pointerWorld) =>
      updateView(() =>
        tryReleaseFrameLocks(
          nodeIds,
          state.locks.getState(),
          getGraph(),
          pointerWorld,
        ),
      ),
    setEditingPathId: (id) =>
      updateView(() => state.selection.getState().setEditingPathId(id)),

    // Page mutations
    setActivePage: (pageId: string) =>
      updateView(() => state.page.getState().setActivePageId(pageId)),

    // Editing
    getEditingState: () => {
      const s = state.editing.getState();
      return {
        nodeId: s.nodeId,
        cursorPos: s.cursorPos,
        selectionStart: s.selectionStart,
        selectionEnd: s.selectionEnd,
      };
    },
    enterEditing: (nodeId, initialTextCreationProperties, entrySelection) =>
      updateView(
        () =>
          isWorkspaceEditable(getDocument()) &&
          // A text box whose drag a play cut short still asks for its editor.
          !useToolStore.getState().presenting &&
          state.editing
            .getState()
            .enterEditing(
              nodeId,
              initialTextCreationProperties,
              entrySelection,
            ),
      ),
    exitEditing: () => updateView(() => state.editing.getState().exitEditing()),
    updateEditingCursor: (
      pos: number,
      selStart: number | null,
      selEnd: number | null,
    ) =>
      updateView(() =>
        state.editing.getState().updateCursor(pos, selStart, selEnd),
      ),

    // Component operations
    createComponentFromSelection: () => {
      assertLegacyEditorScene();
      return createComponentFromSelection(
        captureScene(),
        state.selection.getState().selection,
        (targets) =>
          updateView(() => state.selection.getState().setSelection(targets)),
      );
    },
    createInstance: (componentSetId, position, variantId, reservedName) => {
      assertLegacyEditorScene();
      const result = createInstanceSync(
        {
          componentSetId,
          position,
          variantId,
        },
        {
          graph: getGraph(),
          selection: {
            setSelection: (targets) =>
              updateView(() =>
                state.selection.getState().setSelection(targets),
              ),
          },
        },
        reservedName,
      );
      return result.ok ? result.data!.instanceId : null;
    },
    removeComponent: (nodeId, key) => getGraph().removeComponent(nodeId, key),

    // Tokens
    getTokenStore: () => {
      const doc = getDocument();
      return doc?.tokenStore ?? null;
    },

    // Auto-layout
    toggleAutoLayoutOnSelection: () => {
      assertLegacyEditorScene();
      return toggleAutoLayoutFromSelection(
        captureScene(),
        state.selection.getState(),
        binding?.signal,
        ownsView,
      );
    },
    nudgeSelection: (direction, step) =>
      nudgeFromSelection(
        direction,
        step,
        captureScene(),
        state.selection.getState().selection,
      ),

    // Observation: re-run whenever any contributing store mutates.
    //
    // Coverage note (render-on-demand wake sources): this aggregate covers the
    // Zustand stores + scene (scene reaches it via
    // useSceneStore, bumped by attachSceneGraph's subscribeAll). It deliberately
    // does NOT cover the TokenStore or the PresenceProvider: the engine
    // subscribes to those two SEPARATELY (via getTokenStore().subscribe and
    // presence.subscribe) so the wake wiring stays in the renderer and we avoid
    // double-firing the same notification through two channels.
    subscribe: (listener) => {
      // Parent bootstrap cleanup detaches the graph before React cleans up
      // the canvas children. Renderer listeners require a live graph, so
      // teardown store writes must not wake them during that window.
      const notify = () => {
        if (!binding?.signal.aborted && state.scene.getState().graph !== null)
          listener();
      };
      const authority = getDocument()
        ? getWorkspaceEditAuthority(getDocument()!)
        : undefined;
      const unsubs = [
        ...(authority ? [authority.subscribe(notify)] : []),
        state.scene.subscribe(notify),
        state.selection.subscribe((state, previous) => {
          // Layers-only completion is not a canvas selection/hover mutation.
          if (
            state.selection !== previous.selection ||
            state.hoveredTarget !== previous.hoveredTarget ||
            state.dropTargetFrameId !== previous.dropTargetFrameId ||
            state.editingPathId !== previous.editingPathId
          )
            notify();
        }),
        state.viewport.subscribe(notify),

        useToolStore.subscribe(notify),
        useAppThemeStore.subscribe(notify),
        state.locks.subscribe(notify),
        state.page.subscribe(notify),
        state.editing.subscribe(notify),
        useCanvasPreferencesStore.subscribe(notify),
        // A page's own background is document state; a change to it (or an
        // undo of one, or a collaborator's) arrives as a page-list change.
        ...(getDocument() ? [getDocument()!.subscribePages(notify)] : []),
      ];
      return () => unsubs.forEach((u) => u());
    },
  };
  registerCanonicalSelectionProvider(provider);

  return provider;
}

/** Legacy non-session edits still capture their document and exact registered scene. */
export function createViewStateProvider(
  document: WorkspaceDoc | null,
  presence: PresenceProvider,
): AppCanvasStateProvider {
  return createStateProvider({
    document,
    getGraph: () => {
      const scene = getCurrentLocalScene(presence);
      const page = document
        ?.getPages()
        .find((page) => scene?.isBasedOn(page.sceneGraph));
      if (!page)
        throw new Error('Property edit requires its captured workspace scene');
      return page.sceneGraph;
    },
  });
}

/** The document each open commit's scene capability writes, while it runs. */
const commitDocuments = new WeakMap<SceneGraphsByPage, WorkspaceDoc>();

/** Run a commit callback with its document known; a synchronous one stays synchronous. */
function withCommitDocument<T>(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  run: () => T,
): T {
  commitDocuments.set(mutation, doc);
  let result: T;
  try {
    result = run();
  } catch (error) {
    commitDocuments.delete(mutation);
    throw error;
  }
  if (result instanceof Promise) {
    return result.finally(() => commitDocuments.delete(mutation)) as T;
  }
  commitDocuments.delete(mutation);
  return result;
}
