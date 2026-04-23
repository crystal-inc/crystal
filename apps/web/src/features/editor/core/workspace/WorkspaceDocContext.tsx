/**
 * React context for the current workspace's `WorkspaceDoc`. Hooks read it
 * via `useWorkspaceDoc()` / `useSceneGraph()` / `useVariableStore()` and
 * subscribe to subtree changes through the adapter's subscribe APIs.
 *
 * Bootstrap lives in `apps/web/src/app/main.tsx`: create the doc once,
 * attach persistence, then render `<WorkspaceDocProvider value={doc}>`.
 */

import { createContext, use, useSyncExternalStore, type ReactNode } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { VariableStore } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';

const WorkspaceDocCtx = createContext<WorkspaceDoc | null>(null);

export function WorkspaceDocProvider({
  value,
  children,
}: {
  value: WorkspaceDoc;
  children: ReactNode;
}) {
  return <WorkspaceDocCtx value={value}>{children}</WorkspaceDocCtx>;
}

export function useWorkspaceDoc(): WorkspaceDoc {
  const doc = use(WorkspaceDocCtx);
  if (!doc) throw new Error('WorkspaceDocProvider missing in the tree');
  return doc;
}

/**
 * Active page's SceneGraph. Re-renders when the active page changes.
 *
 * Active page id comes from Zustand (per-user — §3.1). The doc exposes
 * pages as an array; we look up the matching one.
 */
export function useSceneGraph(activePageId: string): SceneGraph {
  const doc = useWorkspaceDoc();
  const page = doc.getPage(activePageId);
  if (!page) {
    throw new Error(`useSceneGraph: no page with id "${activePageId}" in workspace`);
  }
  return page.sceneGraph;
}

export function useVariableStore(): VariableStore {
  return useWorkspaceDoc().variableStore;
}

/**
 * Subscribe to a specific node via `useSyncExternalStore`. Returns the
 * current shadow POJO (or undefined when the node doesn't exist).
 * Reference-stable until the node changes — structural sharing on
 * untouched components (§4.3.1).
 */
export function useNode(graph: SceneGraph, nodeId: string): BaseNode | undefined {
  return useSyncExternalStore(
    (cb) => graph.subscribeNode(nodeId, cb),
    () => graph.getNode(nodeId),
  );
}

/** Reference-stable array of children ids under `parentId`. */
export function useChildren(graph: SceneGraph, parentId: string | null): readonly string[] {
  return useSyncExternalStore(
    (cb) => graph.subscribeChildren(parentId, cb),
    () => graph.getChildIds(parentId),
  );
}
