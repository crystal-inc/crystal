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
  const [runtime] = useState(() => createDocumentSync(session));
  useMountEffect(() => runtime.start());
  return <DocumentSyncContext value={runtime}>{children}</DocumentSyncContext>;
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
      key={snapshot.principal.userId}
      session={session}
      createDocumentSync={createDocumentSync}
    >
      {children}
    </AuthenticatedDocumentSync>
  );
}
