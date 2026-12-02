import {
  LOCAL_AGENT_EDITOR_TIMEOUTS,
  type LocalAgentEditorWorkObserver,
  type LocalAgentEditorRequest,
  type LocalAgentEditorResult,
} from '@repo/api-contracts/local-ai/helper';
import {
  createSceneRasterizer,
  type SceneRasterizerHostFactoryV1,
  type SceneRasterizerV1,
} from '@repo/renderer';
import {
  getActiveTextLayoutMetricsProvider,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/text-metrics';
import type { WorkspaceDoc } from '@repo/workspace';
import { getClientHost, LocalAgentEditorRequestError } from '@/platform';
import { getWorkspaceDocumentImageReader } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  collectUsedSceneFonts,
  editorFontResourceSource,
  type FontResourceSource,
} from './localEditorFonts';
import { measureLocalGeometry, measureRevisionGeometry } from './measureLocalGeometry';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { localAgentEditorWork } from './localAgentEditorWork';
import { renderLocalLook } from './renderLocalLook';
import { captureLocalPage } from './captureLocalPage';
import { compileLocalPrograms } from './compileLocalPrograms';
import type { BrowserHost, ClientHost } from '@/platform';

export type LocalAgentEditorRequestHandler = (
  request: LocalAgentEditorRequest,
  signal: AbortSignal,
  observer?: LocalAgentEditorWorkObserver,
  options?: SnapshotRequestOptions,
) => Promise<LocalAgentEditorResult>;

interface SnapshotRequestOptions {
  readonly requestSnapshotOnly: true;
  readonly pendingAssets?: Promise<void>;
}

export interface LocalAgentEditorRequestDeps {
  /** The open local document with this id, if any. */
  findDocument(documentId: string): WorkspaceDoc | undefined;
  /** The canvas's canonical text metrics, read per request; `null` until it is ready. */
  provider(): TextLayoutMetricsProvider | null;
  measureAgentGeometry?: ClientHost['measureAgentGeometry'];
  rasterizer(): SceneRasterizerV1;
  /** The host's program compile check, if it has one. */
  compilePrograms?: SceneRasterizerHostFactoryV1['compilePrograms'];
  canvas?(doc: WorkspaceDoc): CanvasSession | undefined;
  readonly fonts: FontResourceSource;
  readonly browser?: BrowserHost;
}

/**
 * Answers one thing the on-device agent asks of the editor. The request names an open local
 * document (an unknown one is `unavailable`). What is measured or drawn is the design text the
 * request carries, or the open canvas when its document is at the request's `revision`.
 *
 * The work stops when `signal` aborts (the subscription ended) or once the helper's own budget
 * for the op has passed: the helper answers the agent `timeout` then and ignores a late answer,
 * so going on would only hold the shared renderer. Past the budget this rejects `timeout`.
 */
export async function handleLocalAgentEditorRequest(
  request: LocalAgentEditorRequest,
  signal: AbortSignal,
  deps: LocalAgentEditorRequestDeps,
  observer?: LocalAgentEditorWorkObserver,
  options?: SnapshotRequestOptions,
): Promise<LocalAgentEditorResult> {
  const budgetMs =
    request.op === 'geometry'
      ? LOCAL_AGENT_EDITOR_TIMEOUTS.geometryMs
      : request.op === 'capture-page'
        ? LOCAL_AGENT_EDITOR_TIMEOUTS.captureMs
        : request.op === 'compile-programs'
          ? LOCAL_AGENT_EDITOR_TIMEOUTS.compileProgramsMs
          : LOCAL_AGENT_EDITOR_TIMEOUTS.renderMs;
  const deadline = new AbortController();
  const timer = setTimeout(
    () =>
      deadline.abort(
        new LocalAgentEditorRequestError(
          'timeout',
          `the editor did not answer within ${budgetMs} ms`,
        ),
      ),
    budgetMs,
  );
  const bounded = AbortSignal.any([signal, deadline.signal]);
  try {
    return await untilAborted(
      answer(request, bounded, deps, observer, options),
      bounded,
    );
  } finally {
    clearTimeout(timer);
  }
}

/** `work`, or the signal's reason once it aborts, whichever comes first. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void work.catch(() => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

async function answer(
  request: LocalAgentEditorRequest,
  signal: AbortSignal,
  deps: LocalAgentEditorRequestDeps,
  observer: LocalAgentEditorWorkObserver | undefined,
  options: SnapshotRequestOptions | undefined,
): Promise<LocalAgentEditorResult> {
  if (
    request.op === 'browser' ||
    request.op === 'project-preview' ||
    request.op === 'image-search'
  )
    throw new LocalAgentEditorRequestError(
      'unavailable',
      'Native workspace tools are unavailable.',
    );
  const doc = deps.findDocument(request.documentId);
  if (!doc)
    throw new LocalAgentEditorRequestError(
      'unavailable',
      'the document is not open in the editor',
    );
  signal.throwIfAborted();
  const requestSnapshotOnly = options?.requestSnapshotOnly ?? false;
  if (request.op === 'capture-page') {
    if (!deps.browser)
      throw new LocalAgentEditorRequestError(
        'unavailable',
        'Native page capture is unavailable.',
      );
    return captureLocalPage(request, {
      browser: deps.browser,
      signal,
    });
  }
  if (
    request.op === 'hosted-snapshot' ||
    request.op === 'hosted-document' ||
    request.op === 'hosted-image' ||
    request.op === 'hosted-access'
  )
    throw new LocalAgentEditorRequestError(
      'unavailable',
      'Hosted document requests require a hosted origin.',
    );
  if (request.op === 'compile-programs') {
    const work = localAgentEditorWork(observer, signal);
    work.start('session', 'async', { itemCount: request.programs.length });
    try {
      const result = await compileLocalPrograms(request, {
        compile: deps.compilePrograms,
        signal,
      });
      work.end();
      return result;
    } catch (error) {
      work.fail();
      throw error;
    }
  }
  if (request.op === 'geometry') {
    const provider = deps.provider();
    const geometryDeps = { provider, fonts: deps.fonts, signal, observer };
    // At the helper's revision the open canvas holds the request; no text is read.
    if (!requestSnapshotOnly && request.revision !== undefined) {
      const live = await measureRevisionGeometry(request, { ...geometryDeps, liveCanvas: deps.canvas?.(doc) });
      if (live) return live;
      signal.throwIfAborted();
    }
    if (provider && deps.measureAgentGeometry) {
      // The worker only moves the work off this thread: when it cannot answer,
      // this thread measures, as it always could.
      const measured = await deps
        .measureAgentGeometry(
          request, provider,
          (usages, signal) => collectUsedSceneFonts(usages, deps.fonts, signal),
          signal, observer,
        )
        .catch((error: unknown) => {
          if (signal.aborted || error instanceof LocalAgentEditorRequestError)
            throw error;
          console.warn('[local-agent] off-thread geometry failed; measuring here', error);
          return null;
        });
      signal.throwIfAborted();
      if (measured) return measured;
    }
    return measureLocalGeometry(request, {
      ...geometryDeps,
      liveCanvas: requestSnapshotOnly ? undefined : deps.canvas?.(doc),
    });
  }
  const reader = getWorkspaceDocumentImageReader(doc);
  const loadImage = (key: string) => reader ? reader(key) : doc.loadImage(key);
  return renderLocalLook(request, {
    provider: deps.provider(),
    rasterizer: deps.rasterizer(),
    liveCanvas: requestSnapshotOnly ? undefined : deps.canvas?.(doc),
    observer,
    fonts: deps.fonts,
    signal,
    images: async (key) => {
      const current = await loadImage(key);
      if (current || !options?.pendingAssets) return current ?? undefined;
      // Some producers omit inline bytes. That image may land in a later part
      // of the current write even though the request already has its reference.
      await untilAborted(options.pendingAssets, signal);
      signal.throwIfAborted();
      return (await loadImage(key)) ?? undefined;
    },
  });
}

/** Keep the host's off-thread geometry warm while the editor answers agent requests. */
export function retainLocalAgentEditorWork(): () => void {
  return (
    getClientHost().retainAgentGeometry?.(getActiveTextLayoutMetricsProvider()) ??
    (() => {})
  );
}

/** The editor's handler over its open local documents: canvas metrics, fonts and renderer. */
export function createLocalAgentEditorRequestHandler(
  findDocument: (documentId: string) => WorkspaceDoc | undefined,
): LocalAgentEditorRequestHandler {
  let rasterizer: SceneRasterizerV1 | undefined;
  const deps: LocalAgentEditorRequestDeps = {
    findDocument,
    provider: getActiveTextLayoutMetricsProvider,
    measureAgentGeometry: getClientHost().measureAgentGeometry,
    canvas: (doc) => {
      const canvas = mainCanvasSession.read()?.session;
      return canvas?.document === doc ? canvas : undefined;
    },
    rasterizer: () =>
      (rasterizer ??= createSceneRasterizer(getClientHost().detachedRenderer)),
    compilePrograms: (registrations, signal) => {
      const detached = getClientHost().detachedRenderer;
      if (!detached.compilePrograms)
        return Promise.reject(
          new LocalAgentEditorRequestError(
            'unavailable',
            'this editor cannot compile programs',
          ),
        );
      return detached.compilePrograms(registrations, signal);
    },
    fonts: editorFontResourceSource,
    browser: getClientHost().browser,
  };
  return (request, signal, observer, options) =>
    handleLocalAgentEditorRequest(request, signal, deps, observer, options);
}
