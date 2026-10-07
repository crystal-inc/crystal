import type { WorkspaceDoc } from '@repo/workspace';
import type { LocalScene } from '@repo/engine/scene';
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
import { presenceProvider } from '../engine/presenceProvider';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';
import type {
  createEditorSpace,
  EditorContentAdapter,
  EditorViewDescriptor,
} from '../editor-space/editorSpace';
import { awaitWorkspaceActionsIdle } from './workspaceActions';

export interface CanvasSessionOptions {
  readonly descriptor: EditorViewDescriptor;
  readonly document: WorkspaceDoc;
  readonly signal: AbortSignal;
  readonly state: CanvasViewStatePorts;
  readonly presence: PresenceProvider;
  readonly main?: boolean;
}

/** Canonical document is borrowed; camera/selection/input/renderer ownership is supplied per view. */
export function createCanvasSession(options: CanvasSessionOptions) {
  const firstPage = options.document.getPages()[0];
  if (!firstPage) throw new Error('Canvas session requires a workspace page');
  let registeredMain = false;
  let session: CanvasSession;
  const isCurrent = () =>
    !options.signal.aborted &&
    (!options.main ||
      (isCurrentDocScope(options.signal) &&
        (!registeredMain || mainCanvasSession.read() === session)));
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
  let rendererOwner: object | null = null;
  let disposeMountedRenderer: (() => void) | null = null;
  const runHistory = async (action: () => Promise<void>): Promise<void> => {
    if (!isCurrent()) return;
    const target = engine;
    try {
      await awaitWorkspaceActionsIdle(options.document);
      if (options.signal.aborted) return;
      await target?.beginReset();
      if (options.signal.aborted) return;
      await action();
    } finally {
      target?.endReset();
    }
  };
  const content: EditorContentAdapter = {
    descriptor: options.descriptor,
    signal: options.signal,
    commands: {
      undo: () => runHistory(() => options.document.undo.undoAsync()),
      redo: () => runHistory(() => options.document.undo.redoAsync()),
    },
    release: () => disposeMountedRenderer?.(),
  };
  session = {
    markRegisteredMain: () => {
      registeredMain = true;
    },
    descriptor: options.descriptor,
    document: options.document,
    signal: options.signal,
    binding,
    main: options.main ?? false,
    content,
    state: createStateProvider(binding),
    presence: options.presence,
    createRenderCoreEngine: (host: RenderCoreHost, canvas: HTMLCanvasElement) =>
      createRenderCoreEngine(host, canvas, options.document),
    getEngine: () => engine,
    getLocalScene: () => localScene,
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
    ): () => void {
      engine = port;
      localScene = scene;
      return () => {
        if (engine !== port) return;
        engine = null;
        localScene = null;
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
  getEngine(): CanvasEngineResetPort | null;
  getLocalScene(): LocalScene | null;
  ownRenderer(dispose: () => void): () => void;
  attachRenderer(
    port: CanvasEngineResetPort,
    scene: LocalScene | null,
  ): () => void;
}

/** Main compatibility stores are explicit ports, not whichever engine most recently mounted. */
export function createMainCanvasSession(
  document: WorkspaceDoc,
  signal: AbortSignal,
): CanvasSession {
  return createCanvasSession({
    descriptor: {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: document.id },
    },
    document,
    signal,
    state: mainCanvasViewState,
    presence: presenceProvider,
    main: true,
  });
}

const mainCanvasSession = createPublishedCapability<CanvasSession>(
  'main-canvas-session',
);

/** Compatibility publications are reserved for the registered main canvas. */
export function isMainCanvasSession(session: CanvasSession): boolean {
  return mainCanvasSession.read() === session;
}

export function registerMainCanvasSession(
  space: ReturnType<typeof createEditorSpace>,
  session: CanvasSession,
): () => void {
  session.markRegisteredMain();
  const releaseContent = space.register(session.content);
  const releaseMain = mainCanvasSession.publish(session);
  return () => {
    releaseMain();
    releaseContent();
  };
}
