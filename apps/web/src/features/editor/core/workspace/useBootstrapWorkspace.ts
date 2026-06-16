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
import { claimImportHandoff } from '@repo/workspace/operations';
import { useMountEffect } from '@repo/shared/react';
import { setCurrentDoc } from '../engine/currentDoc';
import { presenceProvider } from '../engine/presenceProvider';
import { attachSceneGraph } from '../stores/scene';
import { useActivePageStore } from '../stores/activePage';
import { attachSelectionPruning } from './selectionPruning';
import { installAi, type AiProviders, type InstallHandle, type LanguageModel } from '@repo/ai';
import { runExperiment, stopExperiment } from '@repo/ai/runtime';
import { ALT_LAYOUTS_EXPERIMENT_ID } from '@repo/ai/experiments/alt-layouts';
import { setStockPhotoSearch } from '@repo/ai/agent/render-agent';
import { picsumSearch } from './picsumSearch';
import { env } from '@/env';
import { createWorkspaceSurface } from '@/features/workspace-surface';
import { visiblePages } from '@/features/workspace-surface/savedSamples';
import { useAiAgentStore } from '../stores/aiAgent';
import {
  bootstrapBundledFonts,
  loadDocumentFonts,
  createDocObserverHandle,
  type DocObserverHandle,
} from '../fonts/bootstrapWebFonts';
import { seedManyNodes } from './devSeed';

type BootState =
  | { state: 'loading'; doc: null }
  | { state: 'ready'; doc: WorkspaceDoc }
  | { state: 'error'; doc: null; error: string };

interface BootContext {
  doc: WorkspaceDoc;
  /** AI agent entry from the install handle (null when AI isn't available).
   *  Owned by the winning bootstrap — see the StrictMode race note below.
   *  Retained as the legacy fallback; the product flow prefers the render-agent
   *  driven by `renderAgentModel` (below). */
  runAgent: InstallHandle['runAgent'] | null;
  /** The AI-SDK `LanguageModel` (`handle.getLanguageModel()`), or null when no
   *  provider key was supplied. The store's `start` drives the render-agent
   *  with this when present. */
  renderAgentModel: LanguageModel | null;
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

export function useBootstrapWorkspace(workspaceId: string): BootState {
  const [result, setResult] = useState<BootState>({ state: 'loading', doc: null });

  useMountEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | null = null;

    bootstrapWorkspace(workspaceId)
      .then((boot) => {
        if (cancelled) {
          // Loser: tear down OWNED resources only. Do NOT touch shared
          // module state (setActivePageId, setSdfDocExtractor — both already
          // overwritten by the winner). The handle's identity check + this
          // owned-only dispose are paired: every shared mutation needs ONE
          // guard. Identity for extractor (per-bootstrap object), absence
          // for activePageId (both bootstraps set same value, no identity).
          boot.disposeOwnedOnly();
          return;
        }
        // Winner: publish the doc + AI handle to the global singletons, and
        // remember to un-publish in our cleanup. (The loser's boot.dispose must
        // NOT touch these — see the race note in bootstrapWorkspace.)
        setCurrentDoc(boot.doc);
        useAiAgentStore.getState().setRunAgent(boot.runAgent);
        useAiAgentStore.getState().setRenderAgentModel(boot.renderAgentModel);
        // This editor now holds the pooled doc, so a pending IMPORT can release
        // its own held handle (refcount stays >= 1 → the warm imported doc is
        // never torn down between import and editor). No-op for a normal open.
        claimImportHandoff(workspaceId);
        // Publish the first page id ONLY from the winning bootstrap. See the
        // matching comment in `bootstrapWorkspace` for the StrictMode-race
        // rationale.
        const firstPageId = visiblePages(boot.doc)[0]?.id;
        if (firstPageId !== undefined) {
          useActivePageStore.getState().setActivePageId(firstPageId);
        }
        // Start the alt-layouts experiment ONCE from the winner (idempotent; it
        // idles awaiting the pill's `request-layouts` command). Gated on AI being
        // available (dev + installed) — `runAgent` is the existing availability proxy.
        if (boot.runAgent !== null) {
          void runExperiment(ALT_LAYOUTS_EXPERIMENT_ID);
        }
        dispose = () => {
          if (boot.runAgent !== null) stopExperiment(ALT_LAYOUTS_EXPERIMENT_ID);
          setCurrentDoc(null);
          useAiAgentStore.getState().setRunAgent(null);
          useAiAgentStore.getState().setRenderAgentModel(null);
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
async function bootstrapWorkspace(workspaceId: string): Promise<BootContext> {
  const doc = await WorkspaceDoc.open({ workspaceId });

  try {
    const workspaceController = new AbortController();
    const surface = createWorkspaceSurface(doc, presenceProvider, workspaceController.signal);
    const aiHandle = installAiFromEnv(surface);

    // Best-effort — the editor is still fully functional if this fails.
    await stampWorkspaceIndex(workspaceId);

    const firstPage = visiblePages(doc)[0];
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

    // Dev-only perf harness: `window.__seed(n)` drops n rects into the active
    // page so the renderer can be stress-tested from the console. Not a
    // product feature — tree-shaken out of production builds.
    if (import.meta.env.DEV) {
      installDevSeed(doc);
    }

    // Note: `setCurrentDoc` is intentionally NOT called here. Publication of
    // the doc to the global singleton is the hook caller's responsibility —
    // gated by its `cancelled` flag — so a StrictMode-double-mount race
    // can't have the loser's cleanup null out the winner's published doc.
    // The same race-protection applies to `setActivePageId` (set above to the
    // first page) — we deliberately leave per-doc state owned by whichever
    // bootstrap wins; only sceneSync/pruningSync/activePageGuard, which were
    // wired up in THIS bootstrap, are torn down here.
    const disposeOwnedOnly = (): void => {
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
      runAgent: aiHandle?.runAgent ?? null,
      renderAgentModel: aiHandle?.getLanguageModel() ?? null,
      disposeOwnedOnly,
      dispose: () => {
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
 * library's `AiProviders` shape. In production builds Vite collapses
 * `env.MODE` to `'production'` so the entire block tree-shakes out.
 *
 * The bridge surface is installed UNCONDITIONALLY (in dev) so local-only
 * experiments (e.g. the autocomplete numeric detector) can connect and read
 * the workspace without requiring any LLM provider keys. The numeric path
 * is the pattern-recognition detector and runs entirely client-side.
 */
function installAiFromEnv(surface: Parameters<typeof installAi>[0]): InstallHandle | null {
  // TEMP diagnostic — shows why AI may be unavailable (esp. in desktop/electron-vite).
  console.info('[ai:diag] MODE=%s, moonshotKey=%s', env.MODE, env.VITE_MOONSHOT_API_KEY ? 'present' : 'MISSING');
  if (env.MODE === 'production') return null;
  const providers: AiProviders = {};
  if (env.VITE_MOONSHOT_API_KEY)  providers.moonshot  = { apiKey: env.VITE_MOONSHOT_API_KEY };
  if (env.VITE_ANTHROPIC_API_KEY) providers.anthropic = { apiKey: env.VITE_ANTHROPIC_API_KEY };
  if (env.VITE_OPENAI_API_KEY)    providers.openai    = { apiKey: env.VITE_OPENAI_API_KEY };
  if (env.VITE_GOOGLE_API_KEY)    providers.google    = { apiKey: env.VITE_GOOGLE_API_KEY };
  // Vertex (preferred when set): project + region are NON-secret and only build
  // the request URL. The ADC OAuth Bearer is minted server-side by the dev proxy.
  if (env.VITE_GOOGLE_VERTEX_PROJECT && env.VITE_GOOGLE_VERTEX_LOCATION) {
    providers.vertex = {
      project: env.VITE_GOOGLE_VERTEX_PROJECT,
      location: env.VITE_GOOGLE_VERTEX_LOCATION,
    };
  }
  // Install UNCONDITIONALLY (in dev) — even with no provider keys, the bridge
  // surface must exist so local-only experiments (the autocomplete numeric
  // detector) can connect. Returns a handle whose `runAgent` falls back to the
  // null model (documented "no model" error) when no keys are present.
  // VITE_AI_PROVIDER (optional) forces the active adapter by vendor
  // ('moonshot' | 'google' | 'vertex'); unset → first available wins.
  const handle = installAi(surface, { providers, preferredProvider: env.VITE_AI_PROVIDER });

  // Wire the render-agent's `stock_photo` tool to a KEYLESS Lorem Picsum search.
  // Picsum serves real-but-RANDOM photos with no API key and CORS-clean headers,
  // so the tool's `fetchImageBytes` (default browser fetch) can download them →
  // `figma.createImage` → IMAGE fill. The proper path is the server BFF
  // (`searchStockPhotos`, Pexels/Unsplash keys server-side) — already built; it
  // takes over here the moment a provider key is configured. No oRPC client is
  // needed for picsum (plain public URLs). `picsumSearch` seeds stable photos per
  // query so the same prompt yields the same imagery run-to-run.
  setStockPhotoSearch(async (req) => picsumSearch(req));

  // NOTE (ai-scene-agent merge): main auto-started the 'autocomplete' experiment
  // here, but that experiment lives in the submodule's un-merged main. Disabled
  // until the submodule LLM-layer reconciliation lands (see App.tsx note).

  return handle;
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

declare global {
  interface Window {
    /** Dev-only: seed `n` rect nodes into the active page (perf testing). */
    __seed?: (n: number) => void;
  }
}

/**
 * Dev-only: expose `window.__seed(n)` that seeds rects into whatever page is
 * currently active (resolved lazily from the store at call time, so it follows
 * page switches). Guarded by `import.meta.env.DEV` at the call site.
 */
function installDevSeed(doc: WorkspaceDoc): void {
  window.__seed = (n: number) => {
    const activePageId = useActivePageStore.getState().activePageId;
    const page = activePageId ? doc.getPage(activePageId) : visiblePages(doc)[0];
    if (!page) {
      console.warn('[devSeed] no active page to seed into');
      return;
    }
    seedManyNodes(page.sceneGraph, n);
  };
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
  let sceneUnsub = attachSceneGraph(firstPage.sceneGraph);

  const activePageUnsub = useActivePageStore.subscribe((state, prev) => {
    if (state.activePageId === prev.activePageId) return;
    const id = state.activePageId;
    const nextPage = id ? doc.getPage(id) : undefined;
    if (!nextPage) {
      return;
    }
    sceneUnsub();
    sceneUnsub = attachSceneGraph(nextPage.sceneGraph);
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
    const pages = visiblePages(doc);
    const { activePageId, setActivePageId } = useActivePageStore.getState();
    const isValid = activePageId !== null && pages.some((p) => p.id === activePageId);
    if (isValid) return;
    const fallback = pages[0]?.id ?? null;
    if (fallback !== activePageId) setActivePageId(fallback);
  });
}
