import {
  createContext,
  use,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { DocumentSyncRuntime } from './documentSyncRuntime';

export type DocumentSyncFactory = (
  session: BrowserAuthSession,
) => DocumentSyncRuntime;
const DocumentSyncContext = createContext<DocumentSyncRuntime | null>(null);
/** A local document never inherits the surrounding full application's outbox. */
export function WithoutDocumentSync({ children }: { children: ReactNode }) {
  return <DocumentSyncContext value={null}>{children}</DocumentSyncContext>;
}
export function useDocumentSync() {
  return use(DocumentSyncContext);
}

function AuthenticatedDocumentSync({
  session,
  createDocumentSync,
  children,
}: {
  session: BrowserAuthSession;
  createDocumentSync: DocumentSyncFactory;
  children: ReactNode;
}) {
  const [runtime, setRuntime] = useState<DocumentSyncRuntime | null>(null);
  useMountEffect(() => {
    // Acquisition owns subscribed scopes; React may discard render initializers and
    // replay mount setup. Every setup therefore constructs and starts a fresh owner.
    const acquired = createDocumentSync(session);
    const stop = acquired.start();
    setRuntime(acquired);
    return () => {
      stop();
      setRuntime(null);
    };
  });
  // Start is synchronous and does not wait for catalog, storage or network success.
  return runtime ? (
    <DocumentSyncContext value={runtime}>{children}</DocumentSyncContext>
  ) : null;
}

export function DocumentSyncProvider({
  session,
  createDocumentSync,
  children,
}: {
  session: BrowserAuthSession;
  createDocumentSync?: DocumentSyncFactory;
  children: ReactNode;
}) {
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  if (!createDocumentSync) return children;
  if (snapshot.status !== 'authenticated') return null;
  return (
    <AuthenticatedDocumentSync
      key={`${snapshot.principal.userId}:${snapshot.principal.sessionId}`}
      session={session}
      createDocumentSync={createDocumentSync}
    >
      {children}
    </AuthenticatedDocumentSync>
  );
}
