import { expect, it, vi } from 'vitest';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { markOpening } from '@/features/editor/core/opening/openingProgress';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import type { LocalAgentHost } from '@/platform';
import { localLibraryFixture } from './_library';

it('can close and reopen a file while an unused local agent is unavailable', async () => {
  const lib = localLibraryFixture();
  let unblock!: () => void;
  const stalled = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let syncing!: () => void;
  const started = new Promise<void>((resolve) => {
    syncing = resolve;
  });
  const host: LocalAgentHost = {
    bindPrincipal: vi.fn(),
    fetch: vi.fn(),
    subscribeAgentUpdates: () => () => {},
    handleEditorRequests: () => () => {},
    syncDocument: async () => {
      syncing();
      await stalled;
      throw new Error('helper unavailable');
    },
    closeDocument: async () => {},
    pushEditorUpdate: vi.fn(),
    openDocument: vi.fn(),
  };
  const documents = createWorkspaceDocumentService({
    localLibrary: lib.host,
    localAgent: host,
  });
  const open = () => documents.open(lib.ref, new AbortController().signal);
  const old = await open();
  const view = new AbortController();
  localAgentDocuments.retainEditor(old.doc, view.signal);
  // The unasked copy starts once the canvas has painted the file.
  const { key } = workspaceViewIdentity(old.doc.id, lib.ref);
  for (const milestone of ['engine', 'engine-ready', 'painted'] as const)
    markOpening(key, milestone);
  await started;
  expect(localAgentDocuments.status(old.doc.id, lib.ref.origin.libraryId)).toBe(
    'opening',
  );
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  view.abort();
  const closing = old.close();
  const reopening = open();
  const order: string[] = [];
  const reopened = reopening.then((editor) => {
    order.push('reopened');
    return editor;
  });
  try {
    // Flush the document pool's deferred teardown with the agent still pending.
    await vi.advanceTimersByTimeAsync(1000);
  } finally {
    vi.useRealTimers();
    order.push('helper replied');
    unblock();
  }
  const editor = await reopened;
  await closing;
  await editor.close();
  expect(order).toEqual(['reopened', 'helper replied']);
});
