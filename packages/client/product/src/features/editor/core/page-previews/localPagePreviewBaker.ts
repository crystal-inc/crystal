import * as Y from 'yjs';
import { workspacePageFingerprint } from '@repo/crystal-format';
import {
  pagePreviewBackground,
  type PagePreviewReader,
  type PagePreviewWriter,
  type WorkspaceDoc,
  type WorkspaceId,
  type WorkspaceRef,
} from '@repo/workspace';
import type {
  PreviewRenderResult,
  WorkspacePreviewRenderInput,
} from '../../../workspace-preview/generation/types';
import { PAGE_PREVIEW_FRAMING } from './pagePreviewRendering';
import type {
  PagePreviewFontFace,
  PagePreviewFontTuple,
  PagePreviewWorkerLike,
  PagePreviewWorkerReply,
} from './worker/pagePreviewProtocol';

/** How long a page stays quiet before its picture is renewed. */
export const PAGE_PREVIEW_QUIET_MS = 2_500;
/** How long the start waits for the editor to fall idle. */
export const PAGE_PREVIEW_START_TIMEOUT_MS = 2_000;

/** What only the editor's thread has: the wasm, its fonts, the document's images. */
export interface PagePreviewMainResources {
  loadWasm(): Promise<ArrayBuffer>;
  bundledFonts(): Promise<readonly PagePreviewFontFace[]>;
  fonts(
    tuples: readonly PagePreviewFontTuple[],
  ): Promise<readonly PagePreviewFontFace[]>;
  image(key: string): Promise<Uint8Array | null>;
}

/** The main-thread renderer a host without a WebGL2 worker falls back to. */
export interface PagePreviewFallbackRenderer {
  render(input: WorkspacePreviewRenderInput): Promise<PreviewRenderResult>;
  destroy(): Promise<void>;
}

export interface LocalPagePreviewBakerOptions {
  doc: WorkspaceDoc;
  ref: WorkspaceRef;
  repository: PagePreviewReader & PagePreviewWriter;
  createWorker(): PagePreviewWorkerLike;
  resources: PagePreviewMainResources;
  createFallbackRenderer?: () => PagePreviewFallbackRenderer;
  /** Runs `task` once the editor is idle; answers a cancel. */
  scheduleIdle?: (task: () => void) => () => void;
  /** Runs `task` before the next frame; answers a cancel. */
  scheduleFrame?: (task: () => void) => () => void;
  now?: () => number;
}

export interface LocalPagePreviewBaker {
  stop(): Promise<void>;
}

interface StoredPreview {
  readonly fingerprint: string;
  readonly incomplete: boolean;
}

/**
 * Keeps the stored page previews of one open LOCAL document current.
 *
 * The editor's thread does no rendering and no fingerprinting: once the editor
 * is idle it captures one snapshot and hands it to the worker, then forwards the
 * document's updates (coalesced per frame) and says which pages to look at — all
 * of them on start, an edited page once it has been quiet for 2.5 s. The worker
 * answers each page as unchanged or with a new picture, which is committed
 * against the fingerprint the store held, so a late picture never replaces a
 * newer one. A page that is deleted loses its record.
 *
 * Where the worker cannot render (no WebGL2 `OffscreenCanvas`), the same pages
 * are fingerprinted and rendered on this thread instead, one page per idle slice.
 */
export function localPagePreviewBaker(
  options: LocalPagePreviewBakerOptions,
): LocalPagePreviewBaker {
  const { doc, repository, resources } = options;
  const workspaceId = options.ref.workspaceId as WorkspaceId;
  const scheduleIdle = options.scheduleIdle ?? scheduleWhenIdle;
  const scheduleFrame = options.scheduleFrame ?? scheduleBeforeFrame;
  const now = options.now ?? Date.now;

  const stored = new Map<string, StoredPreview>();
  const dirty = new Set<string>();
  const cleanups: (() => void)[] = [];
  let pendingUpdates: Uint8Array[] = [];
  let cancelFrame: (() => void) | null = null;
  let quietTimer: ReturnType<typeof setTimeout> | null = null;
  let worker: PagePreviewWorkerLike | null = null;
  let fallback: PagePreviewFallbackRenderer | null = null;
  let fallbackQueue: string[] = [];
  let cancelFallbackSlice: (() => void) | null = null;
  let livePages = new Set<string>();
  let stopped = false;
  /** Sends `init` once the worker has said it started (WebKit drops earlier posts). */
  let init = (): void => {};

  const known = (pageIds: readonly string[]): Record<string, string> => {
    const record: Record<string, string> = {};
    for (const pageId of pageIds) {
      const preview = stored.get(pageId);
      // A picture with something missing is rendered again.
      if (preview && !preview.incomplete) record[pageId] = preview.fingerprint;
    }
    return record;
  };

  const commit = async (
    pageId: string,
    fingerprint: string,
    incomplete: boolean,
    bytes: Uint8Array,
  ): Promise<void> => {
    const record = await repository.commit({
      workspaceId,
      pageId,
      expected: stored.get(pageId)?.fingerprint ?? null,
      fingerprint,
      incomplete,
      asset: { bytes, mimeType: 'image/jpeg' },
      at: now(),
    });
    if (record) {
      stored.set(pageId, { fingerprint, incomplete });
      return;
    }
    // Another writer got there first: read what it stored and carry on.
    await readStored();
  };

  const readStored = async (): Promise<void> => {
    stored.clear();
    for (const record of await repository.list(workspaceId))
      stored.set(record.pageId, {
        fingerprint: record.fingerprint,
        incomplete: record.incomplete,
      });
  };

  const flushUpdates = (): void => {
    cancelFrame?.();
    cancelFrame = null;
    if (!worker || pendingUpdates.length === 0) return;
    const update =
      pendingUpdates.length === 1
        ? pendingUpdates[0]!
        : Y.mergeUpdates(pendingUpdates);
    pendingUpdates = [];
    // Not transferred: Yjs hands every update listener the same bytes.
    worker.postMessage({ type: 'update', update });
  };

  const requestBake = (pageIds: readonly string[]): void => {
    if (stopped || pageIds.length === 0) return;
    if (fallback) {
      for (const pageId of pageIds)
        if (!fallbackQueue.includes(pageId)) fallbackQueue.push(pageId);
      scheduleFallbackSlice();
      return;
    }
    if (!worker) return;
    flushUpdates();
    worker.postMessage({ type: 'bake', pageIds, known: known(pageIds) });
  };

  const markDirty = (pageIds: Iterable<string>): void => {
    for (const pageId of pageIds) dirty.add(pageId);
    if (quietTimer !== null) clearTimeout(quietTimer);
    quietTimer = setTimeout(() => {
      quietTimer = null;
      const pageIds = [...dirty].filter((pageId) => livePages.has(pageId));
      dirty.clear();
      requestBake(pageIds);
    }, PAGE_PREVIEW_QUIET_MS);
  };

  const onReply = async (message: PagePreviewWorkerReply): Promise<void> => {
    switch (message.type) {
      case 'started':
        return init();
      case 'ready':
        if (!message.webgl2) startFallback();
        return;
      case 'needFonts': {
        let faces: readonly PagePreviewFontFace[] = [];
        try {
          faces = await resources.fonts(message.tuples);
        } catch (error) {
          console.warn('[page-previews] fonts unavailable', error);
        }
        worker?.postMessage({
          type: 'font',
          requestId: message.requestId,
          faces,
        });
        return;
      }
      case 'needImage': {
        let bytes: Uint8Array | null = null;
        try {
          bytes = await resources.image(message.key);
        } catch {
          // The worker renders the page without it, and marks it incomplete.
        }
        worker?.postMessage({
          type: 'image',
          requestId: message.requestId,
          bytes,
        });
        return;
      }
      case 'baked':
        return commit(
          message.pageId,
          message.fingerprint,
          message.incomplete,
          message.jpeg,
        );
      case 'unchanged':
        return;
      case 'failed':
        console.warn(
          `[page-previews] page ${message.pageId} was not rendered: ${message.message}`,
        );
        return;
    }
  };

  const startFallback = (): void => {
    worker?.terminate();
    worker = null;
    pendingUpdates = [];
    const create = options.createFallbackRenderer;
    if (!create) return;
    fallback = create();
    requestBake(doc.getPages().map((page) => page.id));
  };

  const scheduleFallbackSlice = (): void => {
    if (cancelFallbackSlice || fallbackQueue.length === 0) return;
    cancelFallbackSlice = scheduleIdle(() => {
      cancelFallbackSlice = null;
      void bakeOnThisThread().finally(scheduleFallbackSlice);
    });
  };

  /** One page, rendered here: the fallback does what the worker would. */
  const bakeOnThisThread = async (): Promise<void> => {
    const renderer = fallback;
    const pageId = fallbackQueue.shift();
    if (!renderer || pageId === undefined || stopped) return;
    const page = doc.getPage(pageId);
    const fingerprint = workspacePageFingerprint(doc, pageId);
    if (!page || fingerprint === null) return;
    if (known([pageId])[pageId] === fingerprint) return;
    try {
      const result = await renderer.render({
        snapshot: doc.captureSnapshot(),
        imageReader: (key) => resources.image(key),
        ...PAGE_PREVIEW_FRAMING,
        background: pagePreviewBackground(page),
        pageId,
      });
      if (!stopped)
        await commit(
          pageId,
          fingerprint,
          result.incomplete ?? false,
          result.bytes,
        );
    } catch (error) {
      console.warn(`[page-previews] page ${pageId} was not rendered`, error);
    }
  };

  /** Follows the page list: new pages are watched, removed ones lose their record. */
  const watchPages = (): void => {
    const graphs = new Map<string, () => void>();
    const sync = (): void => {
      const pages = doc.getPages();
      const next = new Set(pages.map((page) => page.id));
      const removed = [...livePages].some((pageId) => !next.has(pageId));
      const added: string[] = [];
      for (const page of pages) {
        if (graphs.has(page.id)) continue;
        if (livePages.size > 0) added.push(page.id);
        graphs.set(
          page.id,
          page.sceneGraph.subscribeAll(() => markDirty([page.id])),
        );
      }
      for (const [pageId, unsubscribe] of graphs) {
        if (next.has(pageId)) continue;
        unsubscribe();
        graphs.delete(pageId);
        stored.delete(pageId);
      }
      livePages = next;
      if (removed) void retain();
      if (added.length) markDirty(added);
    };
    sync();
    cleanups.push(doc.subscribePages(sync), () => {
      for (const unsubscribe of graphs.values()) unsubscribe();
      graphs.clear();
    });
    // A Token edit can change any page that binds one; the worker's
    // fingerprints tell which did.
    cleanups.push(doc.tokenStore.subscribe(() => markDirty(livePages)));
  };

  const retain = async (): Promise<void> => {
    try {
      await repository.retain(workspaceId, [...livePages]);
    } catch (error) {
      console.warn('[page-previews] could not drop removed pages', error);
    }
  };

  const start = async (): Promise<void> => {
    await readStored();
    if (stopped) return;
    const [wasm, bundledFonts] = await Promise.all([
      resources.loadWasm(),
      resources.bundledFonts(),
    ]);
    if (stopped) return;
    worker = options.createWorker();
    worker.onmessage = ({ data }) => {
      void onReply(data).catch((error: unknown) =>
        console.warn('[page-previews]', error),
      );
    };
    worker.onerror = (event) => {
      console.error('[page-previews] the worker failed', event.message);
    };
    init = () => {
      init = () => {};
      if (!stopped && worker) initialize(worker, wasm, bundledFonts);
    };
  };

  const initialize = (
    worker: PagePreviewWorkerLike,
    wasm: ArrayBuffer,
    bundledFonts: readonly PagePreviewFontFace[],
  ): void => {
    // The snapshot and the update listener start together, so the worker's
    // replica misses no change between them.
    const snapshot = doc.captureSnapshot();
    const onUpdate = (update: Uint8Array): void => {
      pendingUpdates.push(update);
      cancelFrame ??= scheduleFrame(flushUpdates);
    };
    doc.ydoc.on('update', onUpdate);
    cleanups.push(() => doc.ydoc.off('update', onUpdate));
    // `loadWasm` answers a buffer of this call's own, so it can move.
    worker.postMessage(
      { type: 'init', wasm, bundledFonts, snapshot },
      { transfer: [wasm] },
    );
    watchPages();
    void retain();
    requestBake([...livePages]);
  };

  const cancelStart = scheduleIdle(() => {
    void start().catch((error: unknown) =>
      console.warn('[page-previews] could not start', error),
    );
  });

  return {
    async stop() {
      if (stopped) return;
      stopped = true;
      cancelStart();
      cancelFrame?.();
      cancelFallbackSlice?.();
      if (quietTimer !== null) clearTimeout(quietTimer);
      for (const cleanup of cleanups.splice(0)) cleanup();
      if (worker) {
        worker.postMessage({ type: 'dispose' });
        worker.terminate();
        worker = null;
      }
      fallbackQueue = [];
      await fallback?.destroy();
      fallback = null;
    },
  };
}

function scheduleWhenIdle(task: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(task, {
      timeout: PAGE_PREVIEW_START_TIMEOUT_MS,
    });
    return () => cancelIdleCallback(handle);
  }
  // WebKit has no idle callback: wait as long as the idle wait would at most.
  const timer = setTimeout(task, PAGE_PREVIEW_START_TIMEOUT_MS);
  return () => clearTimeout(timer);
}

function scheduleBeforeFrame(task: () => void): () => void {
  if (typeof requestAnimationFrame === 'function') {
    const handle = requestAnimationFrame(task);
    return () => cancelAnimationFrame(handle);
  }
  const timer = setTimeout(task, 16);
  return () => clearTimeout(timer);
}
