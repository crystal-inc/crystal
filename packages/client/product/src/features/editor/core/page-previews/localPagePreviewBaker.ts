import { canReplicateForPreview } from '@/features/workspace-preview/automaticPreviewBudget';
import { workspacePageFingerprint } from '@repo/crystal-format';
import { getPrimaryContent } from '@repo/engine/scene';
import {
  pagePreviewBackground,
  type PagePreviewReader,
  type PagePreviewWriter,
  type WorkspaceDoc,
  type WorkspaceId,
  type WorkspaceRef,
} from '@repo/workspace';
import type {
  PagePreviewFallbackDocument,
  PagePreviewFallbackRenderer,
} from './pagePreviewFallbackRenderer';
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
/**
 * Renders one picture with something missing gets per fingerprint in a
 * session, as the server's attempt budget; a new fingerprint starts again.
 */
export const PAGE_PREVIEW_INCOMPLETE_ATTEMPTS = 8;

/** What only the editor's thread has: the wasm, its fonts, the document's images. */
export interface PagePreviewMainResources {
  loadWasm(): Promise<ArrayBuffer>;
  bundledFonts(): Promise<readonly PagePreviewFontFace[]>;
  fonts(
    tuples: readonly PagePreviewFontTuple[],
    knownFonts?: readonly string[],
  ): Promise<readonly PagePreviewFontFace[]>;
  image(key: string): Promise<Uint8Array | null>;
}

/**
 * Whether the editor is off screen. Rendering on the editor's own thread is
 * allowed only then: it blocks the thread for as long as it takes.
 */
export interface PagePreviewVisibility {
  hidden(): boolean;
  /** Called on every change; answers an unsubscribe. */
  subscribe(listener: () => void): () => void;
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
  /** The page's visibility by default; with no page, always hidden. */
  visibility?: PagePreviewVisibility;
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
 * document's updates (coalesced per frame) and says which pages to look at; all
 * of them on start, an edited page once it has been quiet for 2.5 s. The worker
 * answers each page as unchanged or with a new picture, which is committed
 * against the fingerprint the store held, in the order the pictures arrive, so
 * a late picture never replaces a newer one. A page that is deleted loses its
 * record.
 *
 * Every page is looked at after an edit, not only the edited one: a page that
 * instances a component set on another page changes with it, and the worker's
 * fingerprints say which pages did. Where the worker cannot render (no WebGL2
 * `OffscreenCanvas`), or cannot follow the document (a compact one), the same
 * pages are fingerprinted and rendered on this thread instead, but only while
 * the editor is hidden, as a file card is: one copy of a 12k-node document
 * takes a second to rebuild, in one block no idle slice can bound. Pages
 * queued while the editor is on screen wait for it to be hidden. An empty page
 * is never rendered: its picture, if any, is dropped, so the picker shows
 * "Empty page".
 */
export function localPagePreviewBaker(
  options: LocalPagePreviewBakerOptions,
): LocalPagePreviewBaker {
  const { doc, repository, resources } = options;
  const workspaceId = options.ref.workspaceId as WorkspaceId;
  const scheduleIdle = options.scheduleIdle ?? scheduleWhenIdle;
  const scheduleFrame = options.scheduleFrame ?? scheduleBeforeFrame;
  const now = options.now ?? Date.now;
  const visibility = options.visibility ?? pageVisibility();

  const stored = new Map<string, StoredPreview>();
  const cleanups: (() => void)[] = [];
  /** Commits run one at a time, in the order their pictures arrived. */
  let commits: Promise<void> = Promise.resolve();
  /** Pages asked for again after a refused commit; asked at most once in a row. */
  const refused = new Set<string>();
  /** Incomplete renders of each page's current fingerprint, this session. */
  const incompleteAttempts = new Map<
    string,
    { fingerprint: string; count: number }
  >();
  let pendingUpdates: Uint8Array[] = [];
  let cancelFrame: (() => void) | null = null;
  let quietTimer: ReturnType<typeof setTimeout> | null = null;
  let worker: PagePreviewWorkerLike | null = null;
  let fallback: PagePreviewFallbackRenderer | null = null;
  let fallbackQueue: string[] = [];
  let cancelFallbackSlice: (() => void) | null = null;
  let fallbackRunning = false;
  let livePages = new Set<string>();
  let stopped = false;

  const known = (pageIds: readonly string[]): Record<string, string> => {
    const record: Record<string, string> = {};
    for (const pageId of pageIds) {
      const preview = stored.get(pageId);
      // A picture with something missing is rendered again, a bounded
      // number of times per fingerprint.
      if (
        preview &&
        (!preview.incomplete ||
          (incompleteAttempts.get(pageId)?.fingerprint ===
            preview.fingerprint &&
            incompleteAttempts.get(pageId)!.count >=
              PAGE_PREVIEW_INCOMPLETE_ATTEMPTS))
      )
        record[pageId] = preview.fingerprint;
    }
    return record;
  };

  /** Runs `task` after every commit before it, in arrival order. */
  const serialize = (
    pageId: string,
    task: () => Promise<void>,
  ): Promise<void> => {
    const run = commits.then(task);
    commits = run.catch((error: unknown) =>
      console.warn(`[page-previews] page ${pageId} was not stored`, error),
    );
    return commits;
  };

  const commit = (
    pageId: string,
    fingerprint: string,
    incomplete: boolean,
    bytes: Uint8Array,
  ): Promise<void> => {
    if (stopped || !livePages.has(pageId)) return Promise.resolve();
    countIncomplete(pageId, fingerprint, incomplete);
    return serialize(pageId, () =>
      commitNow(pageId, fingerprint, incomplete, bytes),
    );
  };

  const countIncomplete = (
    pageId: string,
    fingerprint: string,
    incomplete: boolean,
  ): void => {
    if (!incomplete) {
      incompleteAttempts.delete(pageId);
      return;
    }
    const previous = incompleteAttempts.get(pageId);
    incompleteAttempts.set(pageId, {
      fingerprint,
      count: previous?.fingerprint === fingerprint ? previous.count + 1 : 1,
    });
  };

  /** An empty page shows "Empty page": the picture it had, if any, goes. */
  const pageEmpty = (pageId: string): Promise<void> => {
    refused.delete(pageId);
    incompleteAttempts.delete(pageId);
    return serialize(pageId, async () => {
      if (stopped || !stored.has(pageId)) return;
      await repository.remove(workspaceId, pageId);
      stored.delete(pageId);
    });
  };

  const commitNow = async (
    pageId: string,
    fingerprint: string,
    incomplete: boolean,
    bytes: Uint8Array,
  ): Promise<void> => {
    if (stopped || !livePages.has(pageId)) return;
    const write = () =>
      repository.commit({
        workspaceId,
        pageId,
        expected: stored.get(pageId)?.fingerprint ?? null,
        fingerprint,
        incomplete,
        asset: { bytes, mimeType: 'image/jpeg' },
        at: now(),
      });
    let record = await write();
    if (!record) {
      // Another writer got there first. The picture is of this document as it
      // is now, so it is written again over what that writer stored.
      await readStored();
      if (stopped || !livePages.has(pageId)) return;
      record = await write();
    }
    if (stopped || !livePages.has(pageId)) return;
    if (record) {
      stored.set(pageId, { fingerprint, incomplete });
      refused.delete(pageId);
    } else if (!refused.has(pageId)) {
      // Still refused: ask for the page once more rather than guess.
      refused.add(pageId);
      requestBake([pageId]);
    }
  };

  const readStored = async (): Promise<void> => {
    const records = await repository.list(workspaceId);
    if (stopped) return;
    // Pages may disappear while the store is read. Publish only records of
    // pages still present, including during the initial read before watching.
    const currentPages = new Set(doc.getUserPages().map((page) => page.id));
    stored.clear();
    for (const record of records) {
      if (!currentPages.has(record.pageId)) continue;
      stored.set(record.pageId, {
        fingerprint: record.fingerprint,
        incomplete: record.incomplete,
      });
    }
  };

  const flushUpdates = (): void => {
    cancelFrame?.();
    cancelFrame = null;
    if (!worker || pendingUpdates.length === 0) return;
    const updates = pendingUpdates;
    pendingUpdates = [];
    // Not transferred: Yjs hands every update listener the same bytes. The
    // worker applies them in one transaction.
    worker.postMessage({ type: 'update', updates });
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

  /** After 2.5 s of quiet, every live page is looked at again. */
  const documentChanged = (): void => {
    if (quietTimer !== null) clearTimeout(quietTimer);
    quietTimer = setTimeout(() => {
      quietTimer = null;
      requestBake([...livePages]);
    }, PAGE_PREVIEW_QUIET_MS);
  };

  const onReply = async (message: PagePreviewWorkerReply): Promise<void> => {
    switch (message.type) {
      case 'ready': {
        const target = worker;
        if (!target || stopped) return;
        if (!message.webgl2) {
          target.terminate();
          worker = null;
          return startOnThisThread();
        }
        const [wasm, bundledFonts] = await Promise.all([
          resources.loadWasm(),
          resources.bundledFonts(),
        ]);
        if (stopped || worker !== target) return;
        // A large import can land while the fonts and WASM are loading.
        if (!canReplicateForPreview(doc)) {
          target.terminate();
          worker = null;
          return;
        }
        initialize(target, wasm, bundledFonts);
        return;
      }
      case 'needFonts': {
        let faces: readonly PagePreviewFontFace[] = [];
        try {
          faces = await resources.fonts(message.tuples, message.knownFonts);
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
        refused.delete(message.pageId);
        return;
      case 'empty':
        return pageEmpty(message.pageId);
      case 'failed':
        console.warn(
          `[page-previews] page ${message.pageId} was not rendered: ${message.message}`,
        );
        return;
    }
  };

  const scheduleFallbackSlice = (): void => {
    if (
      cancelFallbackSlice ||
      fallbackRunning ||
      fallbackQueue.length === 0 ||
      !visibility.hidden()
    )
      return;
    cancelFallbackSlice = scheduleIdle(() => {
      cancelFallbackSlice = null;
      fallbackRunning = true;
      void bakeOnThisThread().finally(() => {
        fallbackRunning = false;
        scheduleFallbackSlice();
      });
    });
  };

  /** Back on screen: what is queued waits; a page being rendered finishes. */
  const visibilityChanged = (): void => {
    if (visibility.hidden()) return scheduleFallbackSlice();
    cancelFallbackSlice?.();
    cancelFallbackSlice = null;
  };

  /**
   * The queued pages, rendered here from ONE copy of the document, while the
   * editor stays hidden and the document holds still. A page that moved since
   * is left queued for a copy of its own.
   */
  const bakeOnThisThread = async (): Promise<void> => {
    const renderer = fallback;
    if (!renderer) return;
    const revision = doc.getRevision();
    let copy: PagePreviewFallbackDocument | null = null;
    try {
      while (
        fallbackQueue.length > 0 &&
        !stopped &&
        visibility.hidden() &&
        doc.getRevision() === revision
      ) {
        if (!canReplicateForPreview(doc)) {
          fallbackQueue = [];
          return;
        }
        const pageId = fallbackQueue.shift()!;
        const page = doc.getPage(pageId);
        const fingerprint = workspacePageFingerprint(doc, pageId);
        if (!page || fingerprint === null) continue;
        if (getPrimaryContent(page.sceneGraph) === null) {
          await pageEmpty(pageId);
          continue;
        }
        if (known([pageId])[pageId] === fingerprint) {
          refused.delete(pageId);
          continue;
        }
        try {
          // Captured in the same task as the revision check above.
          copy ??= await renderer.open(doc.captureSnapshot(), (key) =>
            resources.image(key),
          );
          const result = await copy.render({
            pageId,
            background: pagePreviewBackground(page),
          });
          if (!stopped)
            await commit(
              pageId,
              fingerprint,
              result.incomplete ?? false,
              result.bytes,
            );
        } catch (error) {
          console.warn(
            `[page-previews] page ${pageId} was not rendered`,
            error,
          );
        }
      }
    } finally {
      await copy?.close();
    }
  };

  /** Follows the page list: new pages are watched, removed ones lose their record. */
  const watchPages = (): void => {
    const graphs = new Map<string, () => void>();
    const sync = (): void => {
      // Every page is watched (a component kept on the library page draws on
      // user pages); only user pages get pictures.
      const pages = doc.getPages();
      const watched = new Set(pages.map((page) => page.id));
      const next = new Set(doc.getUserPages().map((page) => page.id));
      const removed = [...livePages].some((pageId) => !next.has(pageId));
      for (const page of pages) {
        if (graphs.has(page.id)) continue;
        graphs.set(page.id, page.sceneGraph.subscribeAll(documentChanged));
      }
      for (const [pageId, unsubscribe] of graphs) {
        if (watched.has(pageId)) continue;
        unsubscribe();
        graphs.delete(pageId);
      }
      for (const pageId of livePages) {
        if (next.has(pageId)) continue;
        stored.delete(pageId);
        refused.delete(pageId);
        incompleteAttempts.delete(pageId);
      }
      livePages = next;
      if (removed) void retain();
    };
    sync();
    // Every later change to the page list (a page added, a page's canvas
    // background) can change what a picture shows.
    const onPages = (): void => {
      sync();
      documentChanged();
    };
    cleanups.push(doc.subscribePages(onPages), () => {
      for (const unsubscribe of graphs.values()) unsubscribe();
      graphs.clear();
    });
    // A Token edit can change any page that binds one.
    cleanups.push(doc.tokenStore.subscribe(documentChanged));
  };

  // Removal waits for earlier writes, including one already inside the store.
  // Later replies for deleted pages are rejected before entering this queue.
  const retain = (): Promise<void> =>
    serialize('<removed-pages>', async () => {
      await repository.retain(workspaceId, [...livePages]);
    });

  /**
   * Bakes on this thread from the start. A compact document's changes are
   * batches, not the Yjs updates a worker replica applies (its `ydoc` holds
   * only resources), so its pages are fingerprinted and rendered here.
   */
  const startOnThisThread = (): void => {
    if (!canReplicateForPreview(doc)) return;
    fallback = options.createFallbackRenderer?.() ?? null;
    if (fallback) cleanups.push(visibility.subscribe(visibilityChanged));
    watchPages();
    void retain();
    if (fallback) requestBake([...livePages]);
  };

  const start = async (): Promise<void> => {
    await readStored();
    if (stopped || !canReplicateForPreview(doc)) return;
    if (doc.backend === 'compact') return startOnThisThread();
    worker = options.createWorker();
    worker.onmessage = ({ data }) => {
      void onReply(data).catch((error: unknown) =>
        console.warn('[page-previews]', error),
      );
    };
    worker.onerror = (event) => {
      console.error('[page-previews] the worker failed', event.message);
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
    // Both buffers are private to this message. The editor keeps its live Y.Doc.
    worker.postMessage(
      { type: 'init', wasm, bundledFonts, snapshot },
      { transfer: [wasm, snapshot.update.buffer as ArrayBuffer] },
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
      await commits;
      await fallback?.destroy();
      fallback = null;
    },
  };
}

function pageVisibility(): PagePreviewVisibility {
  const page = globalThis.document as Document | undefined;
  if (!page) return { hidden: () => true, subscribe: () => () => {} };
  return {
    hidden: () => page.visibilityState === 'hidden',
    subscribe(listener) {
      page.addEventListener('visibilitychange', listener);
      return () => page.removeEventListener('visibilitychange', listener);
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
