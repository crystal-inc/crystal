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
import { installAi, type AiProviders, type InstallHandle } from '@repo/ai';
import { env } from '@/env';
import { createWorkspaceSurface } from '@/features/workspace-surface';
import { useAiAgentStore } from '../stores/aiAgent';
import { seedManyNodes } from './devSeed';

type BootState =
  | { state: 'loading'; doc: null }
  | { state: 'ready'; doc: WorkspaceDoc }
  | { state: 'error'; doc: null; error: string };

interface BootContext {
  doc: WorkspaceDoc;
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
          // This bootstrap lost the StrictMode-double-mount race. Tear down
          // its scene/page wiring and destroy its doc — but do NOT touch
          // `setCurrentDoc`; the winning bootstrap may have already published.
          boot.dispose();
          return;
        }
        // Winner: publish the doc to the global singleton, and remember to
        // un-publish in our cleanup.
        setCurrentDoc(boot.doc);
        dispose = () => {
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
    useAiAgentStore.getState().setRunAgent(aiHandle?.runAgent ?? null);

    // Best-effort — the editor is still fully functional if this fails.
    await stampWorkspaceIndex(workspaceId);

    const firstPage = doc.getPages()[0];
    if (!firstPage) throw new Error('WorkspaceDoc bootstrap produced no pages');

    useActivePageStore.getState().setActivePageId(firstPage.id);

    const sceneSync = attachActivePageScene(doc, firstPage);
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
    return {
      doc,
      dispose: () => {
        sceneSync();
        pruningSync();
        activePageGuard();
        useAiAgentStore.getState().setRunAgent(null);
        useActivePageStore.getState().setActivePageId(null);
        // Fire-and-forget: IDB teardown is async but we don't need to block
        // the effect cleanup on it.
        doc.destroy().catch((err) =>
          console.warn('[useBootstrapWorkspace] doc destroy failed', err),
        );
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
function installAiFromEnv(surface: Parameters<typeof installAi>[0]): InstallHandle | null {
  if (env.MODE === 'production') return null;
  const providers: AiProviders = {};
  if (env.VITE_MOONSHOT_API_KEY)  providers.moonshot  = { apiKey: env.VITE_MOONSHOT_API_KEY };
  if (env.VITE_ANTHROPIC_API_KEY) providers.anthropic = { apiKey: env.VITE_ANTHROPIC_API_KEY };
  if (env.VITE_OPENAI_API_KEY)    providers.openai    = { apiKey: env.VITE_OPENAI_API_KEY };
  if (env.VITE_GOOGLE_API_KEY)    providers.google    = { apiKey: env.VITE_GOOGLE_API_KEY };
  if (Object.keys(providers).length === 0) return null;
  return installAi(surface, { providers });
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
    const page = activePageId ? doc.getPage(activePageId) : doc.getPages()[0];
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
 */
function attachActivePageScene(doc: WorkspaceDoc, firstPage: WorkspacePage): () => void {
  let sceneUnsub = attachSceneGraph(firstPage.sceneGraph);

  const activePageUnsub = useActivePageStore.subscribe((state, prev) => {
    if (state.activePageId === prev.activePageId) return;
    const id = state.activePageId;
    const nextPage = id ? doc.getPage(id) : undefined;
    if (!nextPage) return;
    sceneUnsub();
    sceneUnsub = attachSceneGraph(nextPage.sceneGraph);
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
    const pages = doc.getPages();
    const { activePageId, setActivePageId } = useActivePageStore.getState();
    const isValid = activePageId !== null && pages.some((p) => p.id === activePageId);
    if (isValid) return;
    const fallback = pages[0]?.id ?? null;
    if (fallback !== activePageId) setActivePageId(fallback);
  });
}
