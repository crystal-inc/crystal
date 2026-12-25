import { isInputOwnedEvent } from '@repo/shared';
import { captureActiveTextCreationProperties } from '../text-creation-properties/captureCurrentTextCreationProperties';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import type { TextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
type LayoutResult = NonNullable<
  ReturnType<TextLayoutSource['getLayoutSnapshot']>
>;
import type { RasterExportChannel } from '../engine/editorExportCapability';
import type { WorkspaceDoc } from '@repo/workspace';
import type { LocalScene } from '@repo/engine/scene';
import type { BaseNode, NodeId } from '@repo/engine/nodes';
import {
  getEffectiveSceneNodeFrom,
  subscribeEffectiveSceneChangesFrom,
  subscribeEffectiveSceneNodeFrom,
  subscribeEffectiveSceneNodesFrom,
  type EffectiveSceneNodeSource,
  type EffectiveSceneChangeListener,
} from '../engine/currentLocalScene';
import type { PresenceProvider, RenderCoreHost } from '@repo/renderer';
import type { CanvasEngineResetPort } from '../engine/currentCanvasEngine';
import { createStateProvider } from '../engine/stateProvider';
import { createRenderCoreEngine } from '../engine/setupEngine';
import {
  mainCanvasViewState,
  ownCanvasViewState,
  type CanvasStateBinding,
  type CanvasViewStatePorts,
} from '../engine/canvasStateBinding';
import { findScenePage } from '../engine/scenePage';
import { isCurrentDocScope } from '../engine/currentDoc';
import { getDocumentPresence } from '../engine/presenceProvider';
import { isWorkspaceEditable } from './workspaceEditAuthority';
import { mainCanvasSession } from './currentMainCanvasSession';
import type {
  createEditorSpace,
  EditorContentAdapter,
  EditorViewDescriptor,
} from '../editor-space/editorSpace';
import { handleSelectionShortcut } from '../hooks/useSelectionShortcuts';
import { handleZoomShortcut } from '../hooks/useZoomKeyboard';
import { awaitWorkspaceActionsIdle } from './workspaceActions';
import { withCanvasHistoryOwner } from './useUndo';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';

export interface CanvasSessionOptions {
  readonly descriptor: EditorViewDescriptor;
  readonly document: WorkspaceDoc;
  readonly signal: AbortSignal;
  readonly state: CanvasViewStatePorts;
  readonly presence: PresenceProvider;
  readonly main?: boolean;
  readonly acceptsCommands?: () => boolean;
  readonly captureTextProperties?: () => void;
  readonly isResourceCurrent?: () => boolean;
}

/** Canonical document is borrowed; camera/selection/input/renderer ownership is supplied per view. */
export function createCanvasSession(options: CanvasSessionOptions) {
  const firstPage = options.document.getUserPages()[0];
  if (!firstPage) throw new Error('Canvas session requires a workspace page');
  localAgentDocuments.retainEditor(options.document, options.signal);
  let registeredMain = false;
  const isCurrent = () =>
    !options.signal.aborted &&
    options.isResourceCurrent?.() !== false &&
    (!options.main ||
      (isCurrentDocScope(options.signal) &&
        (!registeredMain || mainCanvasSession.read()?.session === session)));
  const state = options.main
    ? ownCanvasViewState(options.state, isCurrent)
    : options.state;
  const binding: CanvasStateBinding = {
    document: options.document,
    signal: options.signal,
    state,
    isCurrent,
    getGraph() {
      const graph = state.scene.getState().graph;
      if (!graph) throw new Error('Canvas session has no attached scene');
      return graph;
    },
    getPage() {
      // Page-qualified operations resolve the canonical attached graph, not a requested tab.
      const page = findScenePage(options.document, binding.getGraph());
      if (!page)
        throw new Error(
          'Attached canvas scene does not belong to its document',
        );
      return page;
    },
  };
  let engine: CanvasEngineResetPort | null = null;
  let localScene: LocalScene | null = null;
  const rendererListeners = new Set<() => void>();
  const effectiveSource: EffectiveSceneNodeSource = {
    getLocalScene: () => localScene,
    getGraph: () => state.scene.getState().graph,
    subscribeLocalScene(listener) {
      rendererListeners.add(listener);
      return () => rendererListeners.delete(listener);
    },
    subscribeGraph: (changed) =>
      state.scene.subscribe((next, previous) => {
        if (next.graph !== previous.graph) changed();
      }),
  };
  const publishRendererSource = () => {
    for (const listener of rendererListeners) listener();
  };
  let textSources: {
    snapshot(nodeId: string): LayoutResult | null;
    metrics(): TextLayoutMetricsProvider | null;
    exportChannel?(): RasterExportChannel | null;
    textLayoutSource?(): TextLayoutSource | null;
  } | null = null;
  let rendererOwner: object | null = null;
  let disposeMountedRenderer: (() => void) | null = null;
  const runHistory = async (action: () => Promise<void>): Promise<void> => {
    if (
      !isCurrent() ||
      !isWorkspaceEditable(options.document) ||
      session.state.acceptsCommands?.() === false
    )
      return;
    const target = engine;
    try {
      // The image read occupies the workspace queue until it can settle.
      target?.cancelPendingImagePastes?.();
      await awaitWorkspaceActionsIdle(options.document);
      if (options.signal.aborted) return;
      await target?.beginReset();
      if (options.signal.aborted) return;
      await withCanvasHistoryOwner(binding, action);
    } finally {
      target?.endReset();
    }
  };
  const content: EditorContentAdapter = {
    descriptor: options.descriptor,
    canvasSession: () => session,
    signal: options.signal,
    commands: {
      undo: () => runHistory(() => options.document.undo.undoAsync()),
      redo: () => runHistory(() => options.document.undo.redoAsync()),
    },
    release: () => disposeMountedRenderer?.(),
    deactivate() {
      state.editing.getState().exitEditing();
    },
    handleKeydown: (event) => {
      if (isInputOwnedEvent(event) || !isCurrent()) return;
      if (session.state.acceptsCommands?.() !== false)
        handleSelectionShortcut(event, binding);
      handleZoomShortcut(event, session);
    },
  };
  const session: CanvasSession = {
    markRegisteredMain: () => {
      registeredMain = true;
    },
    descriptor: options.descriptor,
    document: options.document,
    signal: options.signal,
    binding,
    main: options.main ?? false,
    content,
    state: createStateProvider(binding, {
      acceptsCommands: options.acceptsCommands,
    }),
    presence: options.presence,
    createRenderCoreEngine: (host: RenderCoreHost, canvas: HTMLCanvasElement) =>
      createRenderCoreEngine(
        host,
        canvas,
        options.document,
        options.main ?? false,
      ),
    subscribeRenderer: (listener) => {
      rendererListeners.add(listener);
      return () => {
        rendererListeners.delete(listener);
      };
    },
    getEngine: () => engine,
    getLocalScene: () => localScene,
    getEffectiveNode: (nodeId: NodeId) =>
      isCurrent()
        ? getEffectiveSceneNodeFrom(effectiveSource, nodeId)
        : undefined,
    subscribeEffectiveScene: (listener: EffectiveSceneChangeListener) =>
      options.signal.aborted
        ? () => {}
        : subscribeEffectiveSceneChangesFrom(effectiveSource, listener),
    subscribeEffectiveNode: (nodeId: NodeId, listener: () => void) =>
      options.signal.aborted
        ? () => {}
        : subscribeEffectiveSceneNodeFrom(effectiveSource, nodeId, listener),
    subscribeEffectiveNodes: (
      nodeIds: Iterable<NodeId>,
      listener: () => void,
    ) =>
      options.signal.aborted
        ? () => {}
        : subscribeEffectiveSceneNodesFrom(effectiveSource, nodeIds, listener),
    captureTextProperties:
      options.captureTextProperties ?? captureActiveTextCreationProperties,
    getExportChannel: () => textSources?.exportChannel?.() ?? null,
    getTextLayoutSource: () => textSources?.textLayoutSource?.() ?? null,
    getTextLayoutSnapshot: (nodeId: string) =>
      isCurrent() ? (textSources?.snapshot(nodeId) ?? null) : null,
    getTextLayoutMetricsProvider: () =>
      isCurrent() ? (textSources?.metrics() ?? null) : null,
    ownRenderer(dispose: () => void): () => void {
      disposeMountedRenderer?.();
      const owner = {};
      rendererOwner = owner;
      disposeMountedRenderer = dispose;
      return () => {
        if (rendererOwner !== owner) return;
        rendererOwner = null;
        disposeMountedRenderer = null;
      };
    },
    attachRenderer(
      port: CanvasEngineResetPort,
      scene: LocalScene | null,
      sources?: {
        snapshot(nodeId: string): LayoutResult | null;
        metrics(): TextLayoutMetricsProvider | null;
        exportChannel?(): RasterExportChannel | null;
        textLayoutSource?(): TextLayoutSource | null;
      },
    ): () => void {
      engine = port;
      localScene = scene;
      textSources = sources ?? null;
      publishRendererSource();
      return () => {
        if (engine !== port) return;
        engine = null;
        localScene = null;
        textSources = null;
        publishRendererSource();
      };
    },
  };
  return session;
}

export interface CanvasSession {
  readonly descriptor: EditorViewDescriptor;
  readonly document: WorkspaceDoc;
  readonly signal: AbortSignal;
  readonly binding: CanvasStateBinding;
  readonly main: boolean;
  readonly content: EditorContentAdapter;
  readonly state: ReturnType<typeof createStateProvider>;
  readonly presence: PresenceProvider;
  createRenderCoreEngine(
    host: RenderCoreHost,
    canvas: HTMLCanvasElement,
  ): ReturnType<typeof createRenderCoreEngine>;
  markRegisteredMain(): void;
  subscribeRenderer(listener: () => void): () => void;
  getEngine(): CanvasEngineResetPort | null;
  getLocalScene(): LocalScene | null;
  getEffectiveNode(nodeId: NodeId): BaseNode | undefined;
  subscribeEffectiveScene(listener: EffectiveSceneChangeListener): () => void;
  subscribeEffectiveNode(nodeId: NodeId, listener: () => void): () => void;
  subscribeEffectiveNodes(
    nodeIds: Iterable<NodeId>,
    listener: () => void,
  ): () => void;
  getExportChannel(): RasterExportChannel | null;
  getTextLayoutSource(): TextLayoutSource | null;
  getTextLayoutSnapshot(nodeId: string): LayoutResult | null;
  getTextLayoutMetricsProvider(): TextLayoutMetricsProvider | null;
  captureTextProperties(): void;
  ownRenderer(dispose: () => void): () => void;
  attachRenderer(
    port: CanvasEngineResetPort,
    scene: LocalScene | null,
    sources?: {
      snapshot(nodeId: string): LayoutResult | null;
      metrics(): TextLayoutMetricsProvider | null;
      exportChannel?(): RasterExportChannel | null;
      textLayoutSource?(): TextLayoutSource | null;
    },
  ): () => void;
}

/** Main compatibility stores are explicit ports, not whichever engine most recently mounted. */
export function createMainCanvasSession(
  document: WorkspaceDoc,
  signal: AbortSignal,
  acceptsCommands?: () => boolean,
  resourceKey = document.id,
): CanvasSession {
  return createCanvasSession({
    descriptor: {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: resourceKey },
    },
    document,
    signal,
    acceptsCommands,
    state: mainCanvasViewState,
    presence: getDocumentPresence(document),
    main: true,
  });
}

/** Compatibility publications are reserved for the registered main canvas. */
export function isMainCanvasSession(session: CanvasSession): boolean {
  return mainCanvasSession.read()?.session === session;
}

export function registerMainCanvasSession(
  space: ReturnType<typeof createEditorSpace>,
  session: CanvasSession,
): () => void {
  session.markRegisteredMain();
  const releaseContent = space.register(session.content);
  const releaseMain = mainCanvasSession.publish({ session, space });
  return () => {
    releaseMain();
    releaseContent();
  };
}
