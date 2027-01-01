import { expect, it, vi } from 'vitest';
import { createProductServices } from '@/createProductServices';
import {
  installClientHost,
  type ClientHost,
  type LocalAgentHost,
} from '@/platform';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { localLibraryFixture } from '../../../../packages/client/product/__tests__/features/workspace-runtime/_library';
import { fakeLocalAgentHost } from '../../../../packages/client/product/__tests__/features/agent/local/_fakeLocalAgentHost';
import { signedInProductAuth } from '../../../../packages/client/product/__tests__/features/auth/_testProductRuntime';
import { createNativeLocalAiHost } from '../../src/host/localAiHost';

it.each(['free', 'pro'] as const)(
  'bridges %s local tools only while their document and product services are active',
  async (edition) => {
    const serverFetch = vi.spyOn(globalThis, 'fetch');
    const library = localLibraryFixture();
    const raw = fakeLocalAgentHost(library.ref.workspaceId).host;
    let handler!: Parameters<LocalAgentHost['handleEditorRequests']>[0];
    const agent: LocalAgentHost = {
      ...raw,
      handleEditorRequests: (next) => {
        handler = next;
        return () => {};
      },
    };
    const ai = createNativeLocalAiHost(
      async () => null,
      (onmessage) => ({ onmessage }),
    );
    const file = {
      deviceId: 'this-mac',
      path: '/tmp/project/image.png',
      name: 'image.png',
      mediaType: 'image/png',
      modifiedAt: 1,
      byteLength: 8,
      previewUrl: 'asset://image',
    };
    ai.deviceId = vi.fn(async () => 'this-mac');
    ai.localFile = vi.fn(async () => file);
    const execute = vi.fn(async () => ({ result: { views: [] } }));
    const open = vi.fn();
    ai.registerBrowserWorkspace!(library.ref.workspaceId, 'test-user', execute);
    ai.registerCodeProjectWorkspace!(
      library.ref.workspaceId,
      'test-user',
      open,
    );
    const uninstall = installClientHost({
      localAgent: agent,
      localAi: ai,
    } as ClientHost);
    const auth = signedInProductAuth();
    const snapshot = auth.session.getSnapshot();
    if (snapshot.status !== 'authenticated')
      throw new Error('expected signed in fixture');
    let currentUser = 'test-user';
    const session = {
      ...auth.session,
      getSnapshot: () => ({
        ...snapshot,
        principal: { ...snapshot.principal, userId: currentUser },
      }),
    };
    const services = createProductServices({
      context: {
        kind: 'online',
        access: {
          schemaVersion: 1,
          userId: 'test-user',
          edition,
          revision: '1',
        },
      },
      session,
      localLibraryHost: library.host,
    });
    const canvas = new AbortController();
    const opened = await services.documents!.open(
      library.ref,
      new AbortController().signal,
    );
    const releaseEditor = localAgentDocuments.retainEditor(
      opened.doc,
      canvas.signal,
    );
    try {
      await localAgentDocuments.whenReady(opened.doc.id);
      const signal = new AbortController().signal;
      const browser = {
        op: 'browser' as const,
        libraryId: library.ref.origin.libraryId,
        documentId: opened.doc.id,
        input: { action: 'open' as const, url: 'https://example.com' },
        operationId: 'operation',
      };
      await expect(handler(browser, signal)).resolves.toEqual({
        op: 'browser',
        execution: { result: { views: [] } },
      });
      await expect(
        handler({ ...browser, documentId: 'unknown' }, signal),
      ).rejects.toMatchObject({ code: 'unavailable' });
      expect(execute).toHaveBeenCalledOnce();
      const project = {
        id: 'project',
        name: 'Preview',
        directory: '/tmp/project',
        workspaceId: opened.doc.id,
        status: 'ready' as const,
      };
      await expect(
        handler(
          {
            op: 'project-preview',
            libraryId: library.ref.origin.libraryId,
            documentId: opened.doc.id,
            project,
          },
          signal,
        ),
      ).resolves.toEqual({ op: 'project-preview', opened: true });
      expect(open).toHaveBeenCalledOnce();
      const reference = { path: file.path, deviceId: 'this-mac' };
      await expect(
        services.agent!.readLocalFile({ documentId: opened.doc.id, reference }),
      ).resolves.toEqual(file);
      await services.agent!.openLocalFile({
        documentId: opened.doc.id,
        reference,
      });
      expect(ai.localFile).toHaveBeenLastCalledWith({
        action: 'open',
        workspaceId: opened.doc.id,
        path: file.path,
      });
      vi.mocked(ai.localFile).mockImplementationOnce(async () => {
        currentUser = 'replacement';
        return file;
      });
      await expect(
        services.agent!.readLocalFile({ documentId: opened.doc.id, reference }),
      ).rejects.toThrow('Product account changed');
      currentUser = 'replacement';
      await expect(
        Promise.resolve().then(() => handler(browser, signal)),
      ).rejects.toThrow('Product account changed');
      expect(execute).toHaveBeenCalledOnce();
      currentUser = 'test-user';
      releaseEditor();
      await expect(handler(browser, signal)).rejects.toMatchObject({
        code: 'unavailable',
      });
      localAgentDocuments.retainEditor(opened.doc, canvas.signal);
      await localAgentDocuments.whenReady(opened.doc.id);
      let finish!: (value: { result: { views: never[] } }) => void;
      execute.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const pending = handler(browser, signal);
      const rejected = expect(pending).rejects.toBeInstanceOf(Error);
      await services.dispose?.();
      await rejected;
      finish({ result: { views: [] } });
      await expect(
        Promise.resolve().then(() => handler(browser, signal)),
      ).rejects.toBeInstanceOf(Error);
      expect(execute).toHaveBeenCalledTimes(2);
      await expect(
        services.agent!.readLocalFile({ documentId: opened.doc.id, reference }),
      ).rejects.toBeInstanceOf(Error);
      expect(serverFetch).not.toHaveBeenCalled();
    } finally {
      canvas.abort();
      await services.dispose?.();
      uninstall();
      serverFetch.mockRestore();
    }
  },
);

it('library replacement aborts original pending browser work while preserving raw native document identity', async () => {
  const original = localLibraryFixture('original');
  const restored = localLibraryFixture('restored');
  const raw = fakeLocalAgentHost(original.ref.workspaceId).host;
  let handler!: Parameters<LocalAgentHost['handleEditorRequests']>[0];
  const agent: LocalAgentHost = {
    ...raw,
    handleEditorRequests(next) {
      handler = next;
      return () => {};
    },
  };
  const ai = createNativeLocalAiHost(
    async () => null,
    (onmessage) => ({ onmessage }),
  );
  let finish!: () => void;
  const execute = vi.fn(
    async () =>
      new Promise<{ result: { views: never[] } }>((resolve) => {
        finish = () => resolve({ result: { views: [] } });
      }),
  );
  ai.registerBrowserWorkspace!(original.ref.workspaceId, 'test-user', execute);
  const uninstall = installClientHost({
    localAgent: agent,
    localAi: ai,
  } as ClientHost);
  const libraryHost = {
    ...original.host,
    open: (accountId: string, libraryId: string) =>
      (libraryId === 'restored' ? restored.host : original.host).open(
        accountId,
        libraryId,
      ),
  };
  const services = createProductServices({
    context: {
      kind: 'local-library',
      accountId: 'test-user',
      libraryId: 'original',
    },
    localLibraryHost: libraryHost,
  });
  const canvas = new AbortController();
  try {
    const first = await services.documents!.open(original.ref, canvas.signal);
    localAgentDocuments.retainEditor(first.doc, canvas.signal);
    await localAgentDocuments.whenReady(first.doc.id);
    const browser = {
      op: 'browser' as const,
      libraryId: 'original',
      documentId: first.doc.id,
      input: { action: 'open' as const, url: 'https://example.com' },
      operationId: 'before-restore',
    };
    const pending = handler(browser, canvas.signal);
    const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    const second = await services.documents!.open(restored.ref, canvas.signal);
    localAgentDocuments.retainEditor(second.doc, canvas.signal);
    await rejected;
    finish();
    await localAgentDocuments.whenReady(second.doc.id);
    await expect(handler(browser, canvas.signal)).rejects.toMatchObject({
      code: 'unavailable',
    });
    expect(raw.openDocument.mock.calls.at(-1)).toEqual([
      first.doc.id,
      expect.any(Uint8Array),
      'restored',
    ]);
    expect(first.doc.id).toBe(second.doc.id);
    expect(execute).toHaveBeenCalledOnce();
  } finally {
    canvas.abort();
    await services.dispose?.();
    uninstall();
  }
});
