/**
 * Boot a `WorkspaceDoc` for a given workspace id:
 *  1. Construct the doc (starts empty, seeded synchronously).
 *  2. Attach y-indexeddb persistence — resolves when the persisted state has
 *     hydrated into the doc.
 *  3. Publish the doc through `setCurrentDoc` so the `stateProvider` can
 *     route labeled transactions.
 *  4. Pick the first page as active, wire its SceneGraph into the scene
 *     store shim, and subscribe so page switches re-point the shim.
 *
 * Returns `{ state: 'loading' | 'ready' | 'error', doc, error }`. Caller
 * branches on `state` — rendering `<WorkspaceDocProvider value={doc}>`
 * under the `'ready'` branch.
 *
 * Lifecycle: the `workspaceId` is treated as immutable for the lifetime of
 * this hook — the consumer (`<PrimaryLayout key={workspaceId} />`) forces a
 * full remount when the user navigates to a different workspace, so the
 * mount-effect runs once per id without dependency-array choreography.
 *
 * Workspace Index integration: stamps `lastOpened` on the index entry.
 * Creates an entry if none exists (matches the picker's "new workspace"
 * flow but works via URL deep-link too).
 */

import { useState } from 'react';
import {
  WorkspaceDoc,
  WorkspacePage,
  createWorkspaceIndex,
} from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import { setCurrentDoc } from '../engine/currentDoc';
import { presenceProvider } from '../engine/presenceProvider';
import { attachSceneGraph } from '../stores/scene';
import { useActivePageStore } from '../stores/activePage';
import { attachSelectionPruning } from './selectionPruning';
import { installAi, type AiProviders } from '@repo/ai';
import { env } from '@/env';
import { createWorkspaceSurface } from '@/features/workspace-surface';
import {
  bootstrapBundledFonts,
  loadDocumentFonts,
  createDocObserverHandle,
  type DocObserverHandle,
} from '../fonts/bootstrapWebFonts';

type BootState =
  | { state: 'loading'; doc: null }
  | { state: 'ready'; doc: WorkspaceDoc }
  | { state: 'error'; doc: null; error: string };

interface BootContext {
  doc: WorkspaceDoc;
  /**
   * Tear down ONLY this bootstrap's own subscriptions + destroy its own doc.
   * Does NOT mutate shared module state (no `setActivePageId(null)`,
   * no `setCurrentDoc(null)`). Used by the loser of a StrictMode-double-mount
   * race so it doesn't trample the winner's published state.
   */
  disposeOwnedOnly: () => void;
  /**
   * Full teardown — own subscriptions + own doc + shared module-state reset
   * (`setActivePageId(null)`). Used by the WINNING bootstrap's React cleanup
   * when the workspace is actually being torn down.
   */
  dispose: () => void;
}

let bootCounter = 0;

export function useBootstrapWorkspace(workspaceId: string): BootState {
  const [result, setResult] = useState<BootState>({ state: 'loading', doc: null });

  useMountEffect(() => {
    const bootId = ++bootCounter;
    console.log(`[sdf-debug] useBoot.mount bootId=${bootId} workspaceId=${workspaceId}`);
    let cancelled = false;
    let dispose: (() => void) | null = null;

    bootstrapWorkspace(workspaceId, bootId)
      .then((boot) => {
        console.log(`[sdf-debug] useBoot.then bootId=${bootId} cancelled=${cancelled}`);
        if (cancelled) {
          console.log(`[sdf-debug] useBoot.cancelled.disposeOwnedOnly bootId=${bootId}`);
          // Loser: tear down OWNED resources only. Do NOT touch shared
          // module state (setActivePageId, setSdfDocExtractor — both already
          // overwritten by the winner). The handle's identity check + this
          // owned-only dispose are paired: every shared mutation needs ONE
          // guard. Identity for extractor (per-bootstrap object), absence
          // for activePageId (both bootstraps set same value, no identity).
          boot.disposeOwnedOnly();
          return;
        }
        console.log(`[sdf-debug] useBoot.winner bootId=${bootId}`);
        setCurrentDoc(boot.doc);
        // Publish the first page id ONLY from the winning bootstrap. See the
        // matching comment in `bootstrapWorkspace` for the StrictMode-race
        // rationale.
        const firstPageId = boot.doc.getPages()[0]?.id;
        if (firstPageId !== undefined) {
          useActivePageStore.getState().setActivePageId(firstPageId);
        }
        dispose = () => {
          console.log(`[sdf-debug] useBoot.dispose.call bootId=${bootId}`);
          setCurrentDoc(null);
          boot.dispose();
        };
        setResult({ state: 'ready', doc: boot.doc });
      })
      .catch((err) => {
        console.error('[useBootstrapWorkspace] boot failed', err);
        if (!cancelled) {
          setResult({
            state: 'error',
            doc: null,
            error: err instanceof Error ? err.message : 'Bootstrap failed',
          });
        }
      });

    return () => {
      console.log(`[sdf-debug] useBoot.cleanup bootId=${bootId} cancelledWas=${cancelled} hasDispose=${dispose !== null}`);
      cancelled = true;
      dispose?.();
    };
  });

  return result;
}

/**
 * Open the doc, register it as current, wire scene + pruning subscriptions,
 * and return a `dispose` that tears everything down. If any sync setup step
 * after `WorkspaceDoc.open()` fails, the doc is destroyed before re-throwing
 * so we don't leak a half-bootstrapped workspace.
 */
async function bootstrapWorkspace(workspaceId: string, bootId = 0): Promise<BootContext> {
  console.log(`[sdf-debug] bootstrapWorkspace.start bootId=${bootId} workspaceId=${workspaceId}`);
  const doc = await WorkspaceDoc.open({ workspaceId });
  console.log(`[sdf-debug] bootstrapWorkspace.docOpened bootId=${bootId} pages=${doc.getPages().length}`);

  try {
    const workspaceController = new AbortController();
    const surface = createWorkspaceSurface(doc, presenceProvider, workspaceController.signal);
    installAiFromEnv(surface);

    // Best-effort — the editor is still fully functional if this fails.
    await stampWorkspaceIndex(workspaceId);

    const firstPage = doc.getPages()[0];
    if (!firstPage) throw new Error('WorkspaceDoc bootstrap produced no pages');

    // NOTE: `setActivePageId(firstPage.id)` is intentionally deferred to the
    // hook's winner branch in `useBootstrapWorkspace`. Calling it here would
    // let a loser bootstrap that resolves AFTER the winner overwrite the
    // winner's already-published page id with its own firstPage.id. Both
    // bootstraps open the same workspaceId so the IDs match, but timing of
    // resolves creates a last-write-wins race we sidestep by only ever
    // publishing from the winning path.

    // Block the "Loading..." → "ready" transition until the bundled fonts
    // (Inter + variants) are renderable on the canvas: harfbuzzjs ready,
    // msdfgen WASM loaded, MSDF atlases baked. Naturally adaptive —
    // resolves in <50ms on warm cache, ~100-300ms on cold start. See
    // `bootstrapBundledFonts` header for the trade-off rationale and the
    // one-line switch to progressive-load if we ever flip it.
    await bootstrapBundledFonts();
    console.log(`[sdf-debug] bootstrapWorkspace.bundledFontsDone bootId=${bootId}`);

    // Attach the per-doc font observers (SDF re-bake, subset load, font
    // load) to the first page's scene BEFORE the document warm-cache fan-
    // out — `loadDocumentFonts` may register fonts via warm cache, and the
    // observers' subscribeAll listeners must already be wired so the SDF
    // re-bake fires on the resulting registrations.
    //
    // The handle is scoped to THIS bootstrap — its dispose only tears down
    // its own observers, and only nulls the shared SDF doc extractor when
    // identity matches. Concurrent StrictMode bootstraps no longer race
    // each other into ripping observers off the winning scene.
    console.log(`[sdf-debug] bootstrapWorkspace.attaching bootId=${bootId} firstPageId=${firstPage.id}`);
    const docObserverHandle = createDocObserverHandle(firstPage.sceneGraph);

    // Document pre-scan: fan out parallel fetches for every (family,
    // weight, italic) tuple the doc references. Fire-and-forget — bundled
    // Inter is already painting, and the loader's `onFontLoaded` callback
    // triggers a re-render once each doc-specific binary lands.
    //
    // Pass the handle so the prescan can gate its shared module writes
    // (`setCurrentDocFontCount` / `setSdfDocStrategy`) on still-being-the-
    // current-owner — a StrictMode loser that resolves after the winner
    // bails before trampling those slots. Same identity guard the handle's
    // dispose uses for the extractor.
    loadDocumentFonts(firstPage, undefined, docObserverHandle).catch((err: unknown) => {
      console.warn('[useBootstrapWorkspace] document font prescan failed', err);
    });

    const sceneSync = attachActivePageScene(doc, firstPage, docObserverHandle);
    const pruningSync = attachPagesPruning(doc);
    const activePageGuard = attachActivePageGuard(doc);
    console.log(`[sdf-debug] bootstrapWorkspace.allAttached bootId=${bootId} returningBootCtx`);

    // Note: `setCurrentDoc` is intentionally NOT called here. Publication of
    // the doc to the global singleton is the hook caller's responsibility —
    // gated by its `cancelled` flag — so a StrictMode-double-mount race
    // can't have the loser's cleanup null out the winner's published doc.
    // The same race-protection applies to `setActivePageId` (set above to the
    // first page) — we deliberately leave per-doc state owned by whichever
    // bootstrap wins; only sceneSync/pruningSync/activePageGuard, which were
    // wired up in THIS bootstrap, are torn down here.
    const disposeOwnedOnly = (): void => {
      console.log(`[sdf-debug] bootContext.disposeOwnedOnly.body bootId=${bootId}`);
      // All four owned subscriptions are closure-captured to THIS bootstrap.
      // The handle's identity check additionally protects shared module state
      // (extractor + font-count) from loser-bootstrap teardowns.
      sceneSync();
      pruningSync();
      activePageGuard();
      docObserverHandle.dispose();
      doc.destroy().catch((err) =>
        console.warn('[useBootstrapWorkspace] doc destroy failed', err),
      );
    };
    return {
      doc,
      disposeOwnedOnly,
      dispose: () => {
        console.log(`[sdf-debug] bootContext.dispose.body bootId=${bootId}`);
        disposeOwnedOnly();
        // Shared module state reset — only the WINNER ever reaches here,
        // gated by `useBootstrapWorkspace`'s cancelled branch. `setActivePageId`
        // has no per-bootstrap identity (both bootstraps set the same
        // `firstPage.id`), so we can't identity-check it; instead we never
        // call it from the loser path.
        useActivePageStore.getState().setActivePageId(null);
      },
    };
  } catch (err) {
    await doc.destroy().catch(() => {});
    throw err;
  }
}

/**
 * Wire AI providers from apps/web's env. Library doesn't know what env vars
 * exist or how they're sourced — apps/web maps `VITE_*_API_KEY` to the
 * library's `AiProviders` shape and installs only when at least one key is
 * present. In production builds Vite collapses `env.MODE` to `'production'`
 * so the entire block tree-shakes out.
 */
function installAiFromEnv(surface: Parameters<typeof installAi>[0]): void {
  if (env.MODE === 'production') return;
  const providers: AiProviders = {};
  if (env.VITE_MOONSHOT_API_KEY)  providers.moonshot  = { apiKey: env.VITE_MOONSHOT_API_KEY };
  if (env.VITE_ANTHROPIC_API_KEY) providers.anthropic = { apiKey: env.VITE_ANTHROPIC_API_KEY };
  if (env.VITE_OPENAI_API_KEY)    providers.openai    = { apiKey: env.VITE_OPENAI_API_KEY };
  if (env.VITE_GOOGLE_API_KEY)    providers.google    = { apiKey: env.VITE_GOOGLE_API_KEY };
  if (Object.keys(providers).length === 0) return;
  installAi(surface, { providers });
}

/** Stamp the workspace index entry (created if missing). Best-effort. */
async function stampWorkspaceIndex(workspaceId: string): Promise<void> {
  try {
    const index = await createWorkspaceIndex();
    const existing = index.listWorkspaces().find((e) => e.id === workspaceId);
    if (existing) {
      index.updateWorkspace(workspaceId, { lastOpened: Date.now() });
    } else {
      index.addWorkspace({ id: workspaceId, name: 'Untitled' });
    }
  } catch (err) {
    console.warn('[useBootstrapWorkspace] index update failed', err);
  }
}

/**
 * Wire the active page's SceneGraph into the scene store shim and re-point it
 * whenever the user switches page. Returns a teardown that detaches both.
 *
 * Page switches ALSO re-point the DocObserverHandle at the new page's scene
 * via `handle.rewireForScene`. Without this, the SDF re-bake + subset-load +
 * font-load observers stay subscribed to the FIRST page's SceneGraph
 * forever — typing into page 2+ would silently fail to trigger SDF bakes
 * when a new tuple lands, and page 1's stale scene would keep receiving
 * callbacks the user can no longer observe.
 */
function attachActivePageScene(
  doc: WorkspaceDoc,
  firstPage: WorkspacePage,
  docObserverHandle: DocObserverHandle,
): () => void {
  console.log(`[sdf-debug] attachActivePageScene.init firstPageId=${firstPage.id}`);
  let sceneUnsub = attachSceneGraph(firstPage.sceneGraph);

  const activePageUnsub = useActivePageStore.subscribe((state, prev) => {
    console.log(`[sdf-debug] activePage.subscribe.fired prev=${prev.activePageId} next=${state.activePageId}`);
    if (state.activePageId === prev.activePageId) return;
    const id = state.activePageId;
    const nextPage = id ? doc.getPage(id) : undefined;
    if (!nextPage) {
      console.log(`[sdf-debug] activePage.subscribe.noNextPage id=${id}`);
      return;
    }
    console.log(`[sdf-debug] activePage.subscribe.rewiring nextPageId=${nextPage.id}`);
    sceneUnsub();
    sceneUnsub = attachSceneGraph(nextPage.sceneGraph);
    docObserverHandle.rewireForScene(nextPage.sceneGraph);
  });

  return () => {
    console.log(`[sdf-debug] attachActivePageScene.teardown`);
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
function attachPagesPruning(doc: WorkspaceDoc): () => void {
  const pruningByPageId = new Map<string, () => void>();

  for (const page of doc.getPages()) {
    pruningByPageId.set(page.id, attachSelectionPruning(page.sceneGraph));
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
        pruningByPageId.set(page.id, attachSelectionPruning(page.sceneGraph));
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
function attachActivePageGuard(doc: WorkspaceDoc): () => void {
  return doc.subscribePages(() => {
    const pages = doc.getPages();
    const { activePageId, setActivePageId } = useActivePageStore.getState();
    const isValid = activePageId !== null && pages.some((p) => p.id === activePageId);
    if (isValid) return;
    const fallback = pages[0]?.id ?? null;
    if (fallback !== activePageId) setActivePageId(fallback);
  });
}
