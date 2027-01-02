import { transferableAbortController } from 'node:util';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceRef } from '@repo/workspace';
import * as platform from '@/platform';
import { createProductServices } from '@/createProductServices';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import { useAgentQueryCache } from '@/features/agent/queries/useAgentQueryCache';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { WorkspaceDocumentBindingProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { bindLocalAgentTestDocument } from './_localAgentDocument';
import {
  answerFromHelper,
  fakeLocalAgentHost,
  DEVICE_MODEL,
} from './_fakeLocalAgentHost';

beforeEach(() => {
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
});
const releases: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  cleanup();
  for (const release of releases.splice(0).reverse()) await release();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('same-ID library replacement never displays cached sessions, opened model or composer attachments from the original', async () => {
  const doc = bindLocalAgentTestDocument(
    await WorkspaceTesting.open({ workspaceId: 'same-id' }),
    'test-user',
    'original',
  );
  const fake = fakeLocalAgentHost(doc.id);
  const native = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...native,
    localAgent: fake.host,
  });
  const editor = new AbortController();
  localAgentDocuments.retainEditor(doc, editor.signal);
  releases.push(
    () => editor.abort(),
    localAgentDocuments.register(doc, fake.host),
  );
  const services = createProductServices({
    context: {
      kind: 'local-library',
      accountId: 'test-user',
      libraryId: 'original',
    },
  });
  releases.push(() => services.dispose?.());
  const agent = services.agent!;
  const summary = {
    sessionId: 'original-session',
    documentId: doc.id,
    model: { id: DEVICE_MODEL.id, executionLocation: 'device' },
    title: 'Original chat',
    lastTurn: null,
    createdAt: '2026-10-01T00:00:00Z',
  };
  let completeRestored!: () => void;
  fake.host.fetch.mockImplementation(async (request) => {
    if (request.headers.get('x-crystal-local-library') === 'original')
      return answerFromHelper(request, { sessions: [summary] });
    return new Promise<Response>((resolve) => {
      completeRestored = () =>
        resolve(answerFromHelper(request, { sessions: [] }));
    });
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  releases.push(() => client.clear());
  let ref: WorkspaceRef = {
    workspaceId: doc.id,
    origin: { kind: 'local', accountId: 'test-user', libraryId: 'original' },
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={agent}>
        <WorkspaceDocumentBindingProvider value={{ ref }}>
          {children}
        </WorkspaceDocumentBindingProvider>
      </AgentSessionProvider>
    </QueryClientProvider>
  );
  const view = renderHook(
    () => {
      const key = useAgentDocumentKey(doc.id);
      return {
        sessions: useAgentSessions(doc.id),
        cache: useAgentQueryCache(),
        draft: agent.drafts.get(key, null),
      };
    },
    { wrapper },
  );
  await waitFor(() =>
    expect(view.result.current.sessions.data?.[0]?.title).toBe('Original chat'),
  );
  act(() => {
    view.result.current.cache.rememberOpenedSessionModel(
      doc.id,
      'original-session',
      DEVICE_MODEL.id,
    );
    view.result.current.draft.setText('Original unsent draft');
    view.result.current.draft.setAttachments([
      {
        id: 'original-link',
        name: 'Original reference',
        kind: 'link',
        url: 'https://example.com/original',
      },
    ]);
  });
  const restored = bindLocalAgentTestDocument(
    await WorkspaceTesting.open({ workspaceId: doc.id }),
    'test-user',
    'restored',
  );
  const restoredEditor = new AbortController();
  localAgentDocuments.retainEditor(restored, restoredEditor.signal);
  releases.push(
    () => restoredEditor.abort(),
    localAgentDocuments.register(restored, fake.host),
  );
  ref = {
    workspaceId: doc.id,
    origin: { kind: 'local', accountId: 'test-user', libraryId: 'restored' },
  };
  view.rerender();
  expect(view.result.current.sessions.data).toBeUndefined();
  expect(
    view.result.current.cache.openedSessionModel(doc.id, 'original-session'),
  ).toBeUndefined();
  expect(view.result.current.draft.store.getState()).toEqual({
    text: '',
    attachments: [],
  });
  await waitFor(() => expect(completeRestored).toBeDefined());
  await act(async () => completeRestored());
  await waitFor(() => expect(view.result.current.sessions.data).toEqual([]));
});
