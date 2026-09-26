import type { BrowserAuthSession } from '@/features/auth/authSession';
import { createDocumentProbe } from '../connectLocalDocument';
import { createDocumentSyncRuntime } from './documentSyncRuntime';
import {
  DocumentSyncCoordinator,
  createDocumentSyncHttp,
} from './documentSyncCoordinator';
import { DocumentSyncOutbox } from './outbox';
import { createTusTransport } from './tusTransport';

export function createLocalDocumentSync(input: {
  baseUrl: string;
  session: BrowserAuthSession;
}) {
  const principal = () => {
    const snapshot = input.session.getSnapshot();
    return snapshot.status === 'authenticated' ? snapshot.principal : null;
  };
  const authority = {
    baseUrl: input.baseUrl,
    session: input.session,
    getAccountId: () => principal()?.userId ?? null,
  };
  return createDocumentSyncRuntime({
    session: input.session,
    probe: createDocumentProbe(authority),
    createCoordinator: (onReceipt) =>
      new DocumentSyncCoordinator({
        ...createDocumentSyncHttp(authority),
        getAccountId: authority.getAccountId,
        outbox: new DocumentSyncOutbox(),
        transport: createTusTransport({
          ...authority,
          getSessionId: () => principal()?.sessionId ?? null,
        }),
        onReceipt,
      }),
  });
}
