/**
 * React context for the current workspace's `WorkspaceDoc`. Consumers read
 * it via `useWorkspaceDoc()` / `useTokenStore()`. Reactive node/children
 * subscriptions go through the scene-store shim (`useSceneNode`, etc.) —
 * the shim handles page switches automatically.
 *
 * The editor route publishes the authenticated realtime document. Primary
 * layout attaches renderer state to that exact instance; isolated layout tests
 * may still publish a standalone document through the same provider.
 */

import {
  createContext,
  use,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { TokenStore } from '@repo/engine/tokens';
import type { WorkspaceDoc, WorkspaceRef } from '@repo/workspace';
import type { WorkspaceStorageBinding } from '@repo/workspace/persistence';
import type {
  WorkspaceHeadSnapshotV1,
  WorkspaceHeadStore,
} from './workspaceHead';

export interface WorkspaceDocumentBinding {
  readonly ref: WorkspaceRef;
  readonly storage?: WorkspaceStorageBinding;
}
const WorkspaceDocumentBindingContext =
  createContext<WorkspaceDocumentBinding | null>(null);
export function WorkspaceDocumentBindingProvider({
  value,
  children,
}: {
  value: WorkspaceDocumentBinding;
  children: ReactNode;
}) {
  return (
    <WorkspaceDocumentBindingContext value={value}>
      {children}
    </WorkspaceDocumentBindingContext>
  );
}
export function useOptionalWorkspaceDocumentBinding() {
  return use(WorkspaceDocumentBindingContext);
}
export function useWorkspaceRef(): WorkspaceRef {
  const binding = useOptionalWorkspaceDocumentBinding();
  if (!binding) throw new Error('Workspace origin is missing');
  return binding.ref;
}
const WorkspaceDocCtx = createContext<WorkspaceDoc | null>(null);
const WorkspaceHeadCtx = createContext<WorkspaceHeadStore | null>(null);

/** User-invokable actions on the document's realtime connection. */
export type WorkspaceConnectionActions = Readonly<{
  /** Reconnects now; never throws, a failed attempt lands in `failed` again. */
  retry: () => void;
}>;

const WorkspaceConnectionCtx = createContext<WorkspaceConnectionActions | null>(
  null,
);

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

export function WorkspaceHeadProvider({
  value,
  children,
}: {
  value: WorkspaceHeadStore | null;
  children: ReactNode;
}) {
  return <WorkspaceHeadCtx value={value}>{children}</WorkspaceHeadCtx>;
}

export function useWorkspaceHeadStore(): WorkspaceHeadStore {
  const store = use(WorkspaceHeadCtx);
  if (!store) throw new Error('WorkspaceHeadProvider missing in the tree');
  return store;
}

/** The head store when a realtime document is open, otherwise `null`. */
export function useOptionalWorkspaceHeadStore(): WorkspaceHeadStore | null {
  return use(WorkspaceHeadCtx);
}

export function WorkspaceConnectionProvider({
  value,
  children,
}: {
  value: WorkspaceConnectionActions | null;
  children: ReactNode;
}) {
  return (
    <WorkspaceConnectionCtx value={value}>{children}</WorkspaceConnectionCtx>
  );
}

export function useOptionalWorkspaceConnection(): WorkspaceConnectionActions | null {
  return use(WorkspaceConnectionCtx);
}

export function useWorkspaceHeadSnapshot(): WorkspaceHeadSnapshotV1 {
  const store = useWorkspaceHeadStore();
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
