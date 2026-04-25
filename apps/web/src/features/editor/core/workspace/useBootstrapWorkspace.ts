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
  createWorkspaceIndex,
  type WorkspaceIndex,
} from '@repo/workspace';
import { useMountEffect } from '@/shared/hooks/useMountEffect';
import { setCurrentDoc } from '../engine/currentDoc';
import { attachSceneGraph } from '../stores/scene';
import { useActivePageStore } from '../stores/activePage';
import { attachSelectionPruning } from './selectionPruning';

type BootState =
  | { state: 'loading'; doc: null }
  | { state: 'ready'; doc: WorkspaceDoc }
  | { state: 'error'; doc: null; error: string };

export function useBootstrapWorkspace(workspaceId: string): BootState {
  const [result, setResult] = useState<BootState>({ state: 'loading', doc: null });

  useMountEffect(() => {
    let cancelled = false;
    let doc: WorkspaceDoc | null = null;
    let sceneUnsubscribe: (() => void) | null = null;
    let activePageUnsubscribe: (() => void) | null = null;
    /**
     * Pruning subscriptions per page — removed nodes must also disappear
     * from per-user selection / hover / editing stores. Map kept so we can
     * detach cleanly when a page is removed and re-attach when one is added.
     */
    const pruningByPageId = new Map<string, () => void>();
    let pagesUnsubscribe: (() => void) | null = null;

    (async () => {
      try {
        doc = await WorkspaceDoc.open({ workspaceId });
        if (cancelled) {
          await doc?.destroy();
          return;
        }

        // Register the active doc before anything else — labeled writes
        // from the canvas engine rely on `getCurrentDoc()`.
        setCurrentDoc(doc);

        // Stamp the workspace index (best-effort). Doesn't block boot if it
        // fails — the editor is still fully functional without the index.
        try {
          const index: WorkspaceIndex = await createWorkspaceIndex();
          const existing = index.listWorkspaces().find((e) => e.id === workspaceId);
          if (!existing) {
            index.addWorkspace({ id: workspaceId, name: 'Untitled' });
          } else {
            index.updateWorkspace(workspaceId, { lastOpened: Date.now() });
          }
        } catch (err) {
          console.warn('[useBootstrapWorkspace] index update failed', err);
        }

        // Wire the first page into the scene store shim.
        const firstPage = doc.getPages()[0];
        if (!firstPage) {
          throw new Error('WorkspaceDoc bootstrap produced no pages');
        }
        useActivePageStore.getState().setActivePageId(firstPage.id);
        sceneUnsubscribe = attachSceneGraph(firstPage.sceneGraph);

        // Attach selection pruning to every existing page's scene graph and
        // keep the set in sync with doc-level page adds/removes.
        for (const page of doc.getPages()) {
          pruningByPageId.set(page.id, attachSelectionPruning(page.sceneGraph));
        }
        pagesUnsubscribe = doc.subscribePages(() => {
          if (!doc) return;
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

        // When the user switches page, re-point the shim. The active page
        // id lives in Zustand; we subscribe to it and re-attach.
        activePageUnsubscribe = useActivePageStore.subscribe((state, prev) => {
          if (state.activePageId === prev.activePageId) return;
          const id = state.activePageId;
          const nextPage = id ? doc?.getPage(id) : undefined;
          if (!nextPage) return;
          sceneUnsubscribe?.();
          sceneUnsubscribe = attachSceneGraph(nextPage.sceneGraph);
        });

        setResult({ state: 'ready', doc });
      } catch (err) {
        console.error('[useBootstrapWorkspace] boot failed', err);
        if (!cancelled) {
          setResult({
            state: 'error',
            doc: null,
            error: err instanceof Error ? err.message : 'Bootstrap failed',
          });
        }
        if (doc) await doc.destroy();
      }
    })();

    return () => {
      cancelled = true;
      sceneUnsubscribe?.();
      activePageUnsubscribe?.();
      pagesUnsubscribe?.();
      for (const unsub of pruningByPageId.values()) unsub();
      pruningByPageId.clear();
      setCurrentDoc(null);
      useActivePageStore.getState().setActivePageId(null);
      if (doc) {
        // Fire-and-forget: IndexedDB teardown is async but we don't need
        // to block the effect cleanup on it.
        doc.destroy().catch((err) =>
          console.warn('[useBootstrapWorkspace] doc destroy failed', err),
        );
      }
    };
  });

  return result;
}
