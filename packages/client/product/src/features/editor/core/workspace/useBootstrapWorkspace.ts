import { observeMeaningfulWork } from '@/features/product-analytics/core/observeMeaningfulWork';
import { observeDocumentSize } from '@/features/product-analytics/core/observe';
import { observeOpenFile } from '@/features/observability/pageState';
import {
  trackProduct,
  bindProductTracker,
} from '@/features/product-analytics/core/productAnalytics';
import { useOptionalWorkspaceDocumentBinding } from './WorkspaceDocContext';
/**
 * Attach the editor runtime to a `WorkspaceDoc` for a given workspace id:
 *  1. Use the route-owned realtime document when provided, otherwise open the
 *     legacy standalone document used by isolated editor mounts.
 *  2. Wait for the IndexedDB-backed document to be ready.
 *  3. Publish the doc through `setCurrentDoc` so the `stateProvider` can
 *     route labeled transactions.
 *  4. Pick the first page as active, wire its SceneGraph into the scene
 *     store shim, and subscribe so page switches re-point the shim.
 *
 * Returns `{ state: 'loading' | 'ready' | 'error', doc, error }`. Caller
 * branches on `state`: rendering `<WorkspaceDocProvider value={doc}>`
 * under the `'ready'` branch.
 *
 * Lifecycle: the `workspaceId` is treated as immutable for the lifetime of
 * this hook; the consumer (`<PrimaryLayout key={workspaceId} />`) forces a
 * full remount when the user navigates to a different workspace, so the
 * mount-effect runs once per id without dependency-array choreography.
 *
 * What this hook does NOT own: the product-wide acquisitions an open workspace
 * feeds; the catalog it records a visit in, the preview runtime it bakes
 * through. Both are `null` on a cold deep link and arrive later, so they are
 * observed by components mounted under the ready document
 * (`WorkspaceVisitRecorder`, `WorkspacePreviewLifecycle`) rather than captured
 * by this mount effect, which would capture the `null`.
 */

import { useState } from 'react';
import { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { claimImportHandoff } from '@repo/workspace/operations';
import { claimDocumentHandoff } from '@/features/workspace-runtime/documentHandoff';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import { publishCurrentDoc, isCurrentDocScope } from '../engine/currentDoc';
import { getDocumentPresence } from '../engine/presenceProvider';
import { attachSceneGraph } from '../stores/scene';
import { useActivePageStore } from '../stores/activePage';
import { useSelectionStore } from '../stores/selection';
import { settlePageChoice } from '../operations/pages/showPage';
import { attachSelectionPruning } from './selectionPruning';
import { createWorkspaceSurface } from '@/features/workspace-surface';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import {
  startDocumentFontLoad,
  createDocObserverHandle,
  type DocObserverHandle,
} from '../fonts/bootstrapWebFonts';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';
import type { SceneGraphLike } from '@repo/engine/scene';
import { pageFontUsages } from '../fonts/pageFontUsages';
import { seedManyNodes } from './devSeed';
import { seedTokenLibrary } from './devTokenLibrary';
import { installDevDebug } from './devDebug';

type BootState =
  | { state: 'loading'; doc: null }
  | { state: 'ready'; doc: WorkspaceDoc; surface: WorkspaceSurface }
  | { state: 'error'; doc: null; error: string };

interface BootContext {
  doc: WorkspaceDoc;
  surface: WorkspaceSurface;
  /**
   * Tear down ONLY this bootstrap's own subscriptions + any doc it opened.
   * Does NOT mutate shared module state (no `setActivePageId(null)`,
   * no `setCurrentDoc(null)`). Used by the loser of a StrictMode-double-mount
   * race so it doesn't trample the winner's published state.
   */
  activate: () => void;
  disposeOwnedOnly: () => void;
  /**
   * Full teardown: own subscriptions + own doc + shared module-state reset
   * (`setActivePageId(null)`). Used by the WINNING bootstrap's React cleanup
   * when the workspace is actually being torn down.
   */
  dispose: (resetMainState: boolean) => void;
}

export function useBootstrapWorkspace(
  workspaceId: string,
  providedDocument?: WorkspaceDoc,
): BootState {
  const binding = useOptionalWorkspaceDocumentBinding();
  const [result, setResult] = useState<BootState>({
    state: 'loading',
    doc: null,
  });

  useMountEffect(() => {
    const bootAttemptId = devTraceId('bootstrap');
    trackProduct({
      type: 'document.open',
      documentId: workspaceId,
      status: 'started',
    });
    let cancelled = false;
    let dispose: (() => void) | null = null;
    const bootstrapController = new AbortController();

    devTrace('bootstrap.hook-start', () => ({ bootAttemptId, workspaceId }));
    bootstrapWorkspace(
      workspaceId,
      bootstrapController.signal,
      bootAttemptId,
      providedDocument,
    )
      .then((boot) => {
        devTrace('bootstrap.resolved', () => ({
          bootAttemptId,
          cancelled,
          doc: devTraceObjectId(boot.doc, 'doc'),
        }));
        if (cancelled) {
          // Loser: tear down OWNED resources only. Do NOT touch shared
          // module state already published by the winner. The handle's identity
          // check + this owned-only dispose are paired: every shared mutation
          // needs one ownership guard.
          devTrace('bootstrap.loser-dispose', () => ({ bootAttemptId }));
          boot.disposeOwnedOnly();
          return;
        }
        devTrace('bootstrap.publish.begin', () => ({ bootAttemptId }));
        const releaseDocument = publishCurrentDoc(
          boot.doc,
          boot.surface.signal,
        );
        const recordWork = bindProductTracker({
          storage: binding?.ref.origin.kind === 'local' ? 'local' : 'hosted',
        });
        const workObserver = observeMeaningfulWork(boot.doc, recordWork, {
          accountId: binding?.ref.origin.accountId,
        });
        trackProduct({
          type: 'document.open',
          documentId: workspaceId,
          status: 'succeeded',
        });
        observeDocumentSize(boot.doc);
        const releaseOpenFile = observeOpenFile(boot.doc);
        dispose = () => {
          workObserver.dispose();
          releaseOpenFile();
          devTrace('bootstrap.winner-dispose.begin', () => ({
            bootAttemptId,
            doc: devTraceObjectId(boot.doc, 'doc'),
          }));
          boot.dispose(releaseDocument());
          devTrace('bootstrap.winner-dispose.end', () => ({ bootAttemptId }));
        };
        boot.activate();
        // This editor now holds the pooled doc, so a pending IMPORT can release
        // its own held handle (refcount stays >= 1 → the warm imported doc is
        // never torn down between import and editor). No-op for a normal open.
        claimImportHandoff(workspaceId, boot.doc.cacheKey, binding?.storage);
        claimDocumentHandoff(boot.doc);
        // Publish the first page id ONLY from the winning bootstrap. See the
        // matching comment in `bootstrapWorkspace` for the StrictMode-race
        // rationale.
        const firstPageId = boot.doc.getUserPages()[0]?.id;
        if (firstPageId !== undefined) {
          useActivePageStore.getState().setActivePageId(firstPageId);
        }
        setResult({ state: 'ready', doc: boot.doc, surface: boot.surface });
        devTrace('bootstrap.ready', () => ({
          bootAttemptId,
          doc: devTraceObjectId(boot.doc, 'doc'),
          firstPageId,
        }));
      })
      .catch((err) => {
        const wasAlreadyAborted = bootstrapController.signal.aborted;
        bootstrapController.abort();
        dispose?.();
        if (wasAlreadyAborted) return;
        devTrace('bootstrap.failed', () => ({
          bootAttemptId,
          cancelled,
          error: err,
        }));
        console.error('[useBootstrapWorkspace] boot failed', err);
        if (!cancelled) {
          trackProduct({
            type: 'document.open',
            documentId: workspaceId,
            status: 'failed',
          });
          trackProduct({
            type: 'error',
            code: 'document-open',
            documentId: workspaceId,
          });
        }
        if (!cancelled) {
          setResult({
            state: 'error',
            doc: null,
            error: err instanceof Error ? err.message : 'Bootstrap failed',
          });
        }
      });

    return () => {
      devTrace('bootstrap.hook-cleanup', () => ({
        bootAttemptId,
        hadWinnerDispose: dispose !== null,
      }));
      cancelled = true;
      bootstrapController.abort();
      dispose?.();
    };
  });

  return result;
}

/**
 * Resolve the route-owned doc (or open a standalone one), wire scene + pruning
 * subscriptions, and return a `dispose` that tears down only owned resources.
 * A provided realtime document is never destroyed here; its route provider
 * drains the collaboration client before destroying it.
 */
async function bootstrapWorkspace(
  workspaceId: string,
  signal: AbortSignal,
  bootAttemptId: string,
  providedDocument?: WorkspaceDoc,
): Promise<BootContext> {
  devTrace('bootstrap.open.begin', () => ({ bootAttemptId, workspaceId }));
  const ownsDocument = providedDocument === undefined;
  const doc = providedDocument ?? (await WorkspaceDoc.open({ workspaceId }));
  devTrace('bootstrap.open.end', () => ({
    bootAttemptId,
    doc: devTraceObjectId(doc, 'doc'),
    pageIds: doc.getPages().map((page) => page.id),
  }));
  const setupCleanups: Array<() => void> = [];
  let setupCleaned = false;
  const cleanupSetup = () => {
    if (setupCleaned) return;
    setupCleaned = true;
    for (const cleanup of setupCleanups.reverse()) cleanup();
  };

  try {
    signal.throwIfAborted();
    const surface = createWorkspaceSurface(
      doc,
      getDocumentPresence(doc),
      signal,
    );
    devTrace('bootstrap.surface-created', () => ({
      bootAttemptId,
      surface: devTraceObjectId(surface, 'surface'),
    }));

    const firstPage = doc.getUserPages()[0];
    if (!firstPage) throw new Error('WorkspaceDoc bootstrap produced no pages');
    devTrace('bootstrap.first-page', () => ({
      bootAttemptId,
      pageId: firstPage.id,
      graph: devTraceObjectId(firstPage.sceneGraph, 'graph'),
    }));

    // NOTE: `setActivePageId(firstPage.id)` is intentionally deferred to the
    // hook's winner branch in `useBootstrapWorkspace`. Calling it here would
    // let a loser bootstrap that resolves AFTER the winner overwrite the
    // winner's already-published page id with its own firstPage.id. Both
    // bootstraps open the same workspaceId so the IDs match, but timing of
    // resolves creates a last-write-wins race we sidestep by only ever
    // publishing from the winning path.

    // Block the "Loading..." → "ready" transition until the bundled fonts
    // (Inter + variants) are renderable on the canvas and registered with
    // harfbuzzjs. Naturally adaptive:
    // resolves in <50ms on warm cache, ~100-300ms on cold start. See
    // `bootstrapBundledFonts` header for the trade-off rationale and the
    // one-line switch to progressive-load if we ever flip it.
    await bootstrapBundledFonts();
    devTrace('bootstrap.fonts-ready', () => ({ bootAttemptId }));

    // Attach the per-doc font observer to the first page's scene BEFORE the
    // document warm-cache fan-out. `loadDocumentFonts` may register cached
    // fonts, so the byte-push listener must already be wired when they land.
    //
    // The handle is scoped to this bootstrap: dispose tears down only its own
    // observer, and shared font-count writes are identity-guarded. Concurrent
    // StrictMode bootstraps cannot detach the winning scene's observer.
    //
    // One scan of the page's text serves both: reading every text document is
    // the expensive part of this step on a large page (~0.2-0.5 s on
    // modern-100k), and the observer's probe and the warm-up ask it the same
    // question of the same, unchanged scene. A reopen of an unchanged document
    // reads no text at all: `pageFontUsages` keeps the answer per revision.
    const fontUsages = pageFontUsages(doc, firstPage);
    const docObserverHandle = createDocObserverHandle(
      firstPage.sceneGraph,
      undefined,
      () => doc.getFonts(),
      fontUsages,
    );
    setupCleanups.push(() => docObserverHandle.dispose());

    // Document pre-scan: fan out parallel loads for every (family, weight,
    // italic) tuple the doc references. The faces the document carries or
    // this device cached are awaited: the canvas then measures its text once,
    // against them. Arriving after its first projection, each face sent every
    // text using it through measurement and layout again. Faces fetched from
    // the network stay fire-and-forget: bundled Inter paints until they land.
    //
    // Pass the handle so the prescan can gate its shared module writes
    // (`setCurrentDocFontCount`) on still being the current owner. A StrictMode
    // loser that resolves after the winner exits before changing that slot.
    const documentFonts = startDocumentFontLoad(
      firstPage,
      undefined,
      docObserverHandle,
      doc.getFonts(),
      fontUsages,
    );
    documentFonts.done.catch((err: unknown) => {
      console.warn('[useBootstrapWorkspace] document font prescan failed', err);
    });
    await documentFonts.local;
    signal.throwIfAborted();

    const activate = (): void => {
      signal.throwIfAborted();
      const sceneSync = attachActivePageScene(
        doc,
        firstPage,
        docObserverHandle,
        () => isCurrentDocScope(signal),
      );
      setupCleanups.push(sceneSync);
      const pruningSync = attachPagesPruning(doc, () =>
        isCurrentDocScope(signal),
      );
      setupCleanups.push(pruningSync);
      const activePageGuard = attachActivePageGuard(doc, () =>
        isCurrentDocScope(signal),
      );
      setupCleanups.push(activePageGuard);
      devTrace('bootstrap.runtime-attached', () => ({
        bootAttemptId,
        doc: devTraceObjectId(doc, 'doc'),
        graph: devTraceObjectId(firstPage.sceneGraph, 'graph'),
      }));

      // Dev-only perf harness: `window.__seed(n)` drops n rects into the active
      // page so the renderer can be stress-tested from the console. Not a
      // product feature: tree-shaken out of production builds.
      if (import.meta.env.DEV) {
        setupCleanups.push(installDevSeed(doc));
        // Dev-only Token vocabulary: `window.__seedTokens()` writes a realistic
        // library so the panel can be worked on without authoring one by hand.
        setupCleanups.push(installDevTokenLibrary(doc));
        // …and `?seed=tokens` on the URL does it on arrival, so the playground
        // is a link rather than a thing you have to remember to type.
        maybeSeedTokenPlaygroundFromUrl(doc, firstPage.sceneGraph);
        // Dev-only document-read hook for the headless gesture gate (Playwright).
        setupCleanups.push(installDevDebug(doc));
      }
    };

    signal.throwIfAborted();

    // Note: `setCurrentDoc` is intentionally NOT called here. Publication of
    // the doc to the global singleton is the hook caller's responsibility,
    // gated by its `cancelled` flag, so a StrictMode-double-mount race
    // can't have the loser's cleanup null out the winner's published doc.
    // The same race-protection applies to `setActivePageId`: it remains
    // unpublished here, and the hook's winner branch publishes the first page.
    // We deliberately leave per-doc state owned by whichever bootstrap wins;
    // only sceneSync/pruningSync/activePageGuard, which were wired up in THIS
    // bootstrap, are torn down here.
    const disposeOwnedOnly = (): void => {
      devTrace('bootstrap.owned-dispose.begin', () => ({
        bootAttemptId,
        doc: devTraceObjectId(doc, 'doc'),
      }));
      // All owned subscriptions and dev hooks are closure-captured to THIS bootstrap.
      // The handle's identity check additionally protects shared module state
      // (extractor + font-count) from loser-bootstrap teardowns.
      cleanupSetup();
      if (ownsDocument) {
        doc
          .destroy()
          .catch((err) =>
            console.warn('[useBootstrapWorkspace] doc destroy failed', err),
          );
      }
      devTrace('bootstrap.owned-dispose.scheduled-destroy', () => ({
        bootAttemptId,
      }));
    };
    return {
      doc,
      surface,
      activate,
      disposeOwnedOnly,
      dispose: (resetMainState) => {
        disposeOwnedOnly();
        // Only the released publication's generation may clear the main page port.
        if (resetMainState) useActivePageStore.getState().setActivePageId(null);
      },
    };
  } catch (err) {
    devTrace('bootstrap.setup-failed', () => ({
      bootAttemptId,
      doc: devTraceObjectId(doc, 'doc'),
      error: err,
    }));
    cleanupSetup();
    if (ownsDocument) await doc.destroy().catch(() => {});
    throw err;
  }
}

declare global {
  interface Window {
    /** Dev-only: seed `n` rect nodes into the active page (perf testing). */
    __seed?: (n: number) => void;
    /**
     * Dev-only: seed a realistic Token library into this workspace, plus a
     * scene of layers to apply it to. `{ scene: false }` keeps the page as it
     * is and writes only the Tokens.
     */
    __seedTokens?: (options?: { scene?: boolean }) => Promise<void>;
  }
}

/**
 * Dev-only: expose `window.__seed(n)` that seeds rects into whatever page is
 * currently active (resolved lazily from the store at call time, so it follows
 * page switches). Guarded by `import.meta.env.DEV` at the call site.
 */
function installDevSeed(doc: WorkspaceDoc): () => void {
  const seed = (n: number) => {
    const activePageId = useActivePageStore.getState().activePageId;
    const page = activePageId
      ? doc.getPage(activePageId)
      : doc.getUserPages()[0];
    if (!page) {
      console.warn('[devSeed] no active page to seed into');
      return;
    }
    seedManyNodes(page.sceneGraph, n);
  };
  window.__seed = seed;
  return () => {
    if (window.__seed === seed) delete window.__seed;
  };
}

/**
 * Dev-only: seed the Token playground on arrival, when the URL asks for it.
 *
 *     /editor/tokens-playground?seed=tokens
 *
 * A URL rather than only a console call, because the thing you want is to
 * BOOKMARK it, and reading a dev switch off the query string is already how
 * this file works (`?stream=` arms the profiler feed a few lines up).
 *
 * ONLY WHEN THE DOCUMENT HOLDS NO TOKENS YET. That is the whole of the rule,
 * and it is what makes the link safe to reload: the second visit finds a
 * library and leaves your experiments alone, rather than throwing away
 * whatever you were in the middle of. Re-seeding on purpose is
 * `window.__seedTokens()`, which says so at the call site.
 */
function maybeSeedTokenPlaygroundFromUrl(
  doc: WorkspaceDoc,
  scene: SceneGraphLike,
): void {
  const params = new URLSearchParams(window.location.search);
  if (params.get('seed') !== 'tokens') return;
  if (doc.tokenStore.getSets().size > 0) return;
  void seedTokenLibrary(doc, { scene })
    .then((report) => {
      console.info(
        `[devTokens] ?seed=tokens seeded ${report.tokens} Tokens and ${report.nodes} layers`,
      );
    })
    .catch((error: unknown) => {
      console.error('[devTokens] could not seed from the URL', error);
    });
}

/**
 * Dev-only: expose `window.__seedTokens()`, which writes a realistic Token
 * library into this workspace as ONE undo step. Guarded by
 * `import.meta.env.DEV` at the call site, like its neighbour above.
 *
 * It reports what it wrote rather than resolving silently, because the whole
 * point of calling it is to go and look at the panel, and a count is the
 * cheapest confirmation that there is now something there to look at.
 */
function installDevTokenLibrary(doc: WorkspaceDoc): () => void {
  const seedTokens: NonNullable<Window['__seedTokens']> = async (
    options = {},
  ) => {
    const withScene = options.scene ?? true;
    const activePageId = useActivePageStore.getState().activePageId;
    const page = activePageId
      ? doc.getPage(activePageId)
      : doc.getUserPages()[0];
    if (withScene && !page) {
      console.warn('[devTokens] no active page to seed a scene into');
    }
    try {
      const report = await seedTokenLibrary(doc, {
        scene: withScene ? (page?.sceneGraph ?? null) : null,
      });
      console.info(
        `[devTokens] seeded ${report.tokens} Tokens across ${report.sets} Sets and ${report.themes} Themes` +
          (report.nodes > 0
            ? `, plus ${report.nodes} layers to apply them to`
            : ''),
      );
    } catch (error: unknown) {
      console.error('[devTokens] could not seed the Token playground', error);
    }
  };
  window.__seedTokens = seedTokens;
  return () => {
    if (window.__seedTokens === seedTokens) delete window.__seedTokens;
  };
}

/**
 * Wire the active page's SceneGraph into the scene store shim and re-point it
 * whenever the user switches page. Returns a teardown that detaches both.
 *
 * Page switches also re-point the DocObserverHandle at the new page's scene
 * via `handle.rewireForScene`. Without this, font registration would remain
 * subscribed to the first page: new tuples on later pages would not reach
 * render-core, while the stale page kept receiving callbacks.
 */
function attachActivePageScene(
  doc: WorkspaceDoc,
  firstPage: WorkspacePage,
  docObserverHandle: DocObserverHandle,
  isCurrent: () => boolean,
): () => void {
  let sceneUnsub = attachSceneGraph(firstPage.sceneGraph);

  const activePageUnsub = useActivePageStore.subscribe((state, prev) => {
    if (!isCurrent() || state.activePageId === prev.activePageId) return;
    const id = state.activePageId;
    const nextPage = id ? doc.getPage(id) : undefined;
    if (!nextPage) {
      return;
    }
    // Publish the replacement before detaching the old owner, so scene
    // subscribers never observe a transient null graph on page switches.
    const nextSceneUnsub = attachSceneGraph(nextPage.sceneGraph);
    sceneUnsub();
    sceneUnsub = nextSceneUnsub;
    // Retire the previous page's selection after publishing the new graph so
    // scene subscribers can finish work scoped to the old attachment.
    if (prev.activePageId !== null) {
      useSelectionStore.getState().clearSelection('preview');
    }
    docObserverHandle.rewireForScene(nextPage.sceneGraph);
  });

  return () => {
    sceneUnsub();
    activePageUnsub();
  };
}

/**
 * Attach selection pruning to every page's SceneGraph and keep the set in
 * sync with doc-level page adds/removes. Removed nodes must also disappear
 * from per-user selection / hover / editing stores. Returns a teardown that
 * detaches every per-page pruner and the page-list subscription.
 */
function attachPagesPruning(
  doc: WorkspaceDoc,
  isCurrent: () => boolean,
): () => void {
  const pruningByPageId = new Map<string, () => void>();

  for (const page of doc.getPages()) {
    pruningByPageId.set(
      page.id,
      attachSelectionPruning({
        pageId: page.id,
        sceneGraph: page.sceneGraph,
        components: doc.componentIndex,
        isSelectionScope: () =>
          isCurrent() && useActivePageStore.getState().activePageId === page.id,
      }),
    );
  }

  const pagesUnsub = doc.subscribePages(() => {
    const liveIds = new Set(doc.getPages().map((p) => p.id));
    for (const [id, unsub] of pruningByPageId) {
      if (!liveIds.has(id)) {
        unsub();
        pruningByPageId.delete(id);
      }
    }
    for (const page of doc.getPages()) {
      if (!pruningByPageId.has(page.id)) {
        pruningByPageId.set(
          page.id,
          attachSelectionPruning({
            pageId: page.id,
            sceneGraph: page.sceneGraph,
            components: doc.componentIndex,
            isSelectionScope: () =>
              isCurrent() &&
              useActivePageStore.getState().activePageId === page.id,
          }),
        );
      }
    }
  });

  return () => {
    pagesUnsub();
    for (const unsub of pruningByPageId.values()) unsub();
    pruningByPageId.clear();
  };
}

/**
 * Keep `useActivePageStore.activePageId` valid against the doc's live page
 * list. Fires on any page add/remove: if the stored id no longer points at a
 * real page (multiplayer deletion, undo bringing back a removal, etc.), falls
 * back to the first available page. Centralizes the self-correcting logic
 * here so consumers can read the store directly without each one having to
 * defend against staleness via useEffect.
 */
function attachActivePageGuard(
  doc: WorkspaceDoc,
  isCurrent: () => boolean,
): () => void {
  return doc.subscribePages(() => {
    if (!isCurrent()) return;
    const pages = doc.getUserPages();
    const activePage = useActivePageStore.getState;
    const isValid = () => pages.some((p) => p.id === activePage().activePageId);
    if (isValid()) return;
    // The page being left went away, and the reader has already chosen the next one.
    settlePageChoice();
    if (isValid()) return;
    const fallback = pages[0]?.id ?? null;
    if (fallback !== activePage().activePageId)
      activePage().setActivePageId(fallback);
  });
}
