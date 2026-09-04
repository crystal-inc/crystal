/**
 * React context for the current workspace's `WorkspaceDoc`. Consumers read
 * it via `useWorkspaceDoc()` / `useTokenStore()`. Reactive node/children
 * subscriptions go through the scene-store shim (`useSceneNode`, etc.) —
 * the shim handles page switches automatically.
 *
 * Bootstrap lives in `PrimaryLayout` via `useBootstrapWorkspace`: open the
 * doc, await IDB sync, then render `<WorkspaceDocProvider value={doc}>`
 * around the editor tree.
 */

import { createContext, use, type ReactNode } from 'react';
import type { TokenStore } from '@repo/engine/tokens';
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

/** The doc when one is open, otherwise `null` — for chrome that can mount
 *  before (or without) a document and must degrade rather than throw. */
export function useOptionalWorkspaceDoc(): WorkspaceDoc | null {
  return use(WorkspaceDocCtx);
}

export function useTokenStore(): TokenStore {
  return useWorkspaceDoc().tokenStore;
}
