import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { createLocalMcpExecution } from '@/features/mcp-host/application/localMcpExecution';
import { createLeasedLocalAgentHost } from '@/features/agent/local/leasedLocalAgentHost';
import { createLocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { markOpening } from '@/features/editor/core/opening/openingProgress';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { registerLocalCloseBarrier } from '../../src/host/localCloseBarrier';
import '../../../../packages/client/product/__tests__/_setup/clientHost';
import { localLibraryFixture } from '../../../../packages/client/product/__tests__/features/workspace-runtime/_library';
import { bindLocalAgentTestDocument } from '../../../../packages/client/product/__tests__/features/agent/local/_localAgentDocument';
import { helperProcess } from './_helperProcess';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settled = async (work: Promise<unknown>, ms: number) => {
  let done = false;
  void work.then(
    () => (done = true),
    () => (done = true),
  );
  await wait(ms);
  return done;
};
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

function account(options?: { startMs?: number }) {
  const helper = helperProcess(options);
  const lease = createHelperPrincipalLease({ agent: helper.host });
  const leased = createLeasedLocalAgentHost({
    host: helper.host,
    lease,
    principalId: 'person',
    assertActive() {},
  });
  const documents = createLocalAgentDocuments();
  const show = (doc: WorkspaceDoc) => {
    const view = new AbortController();
    const release = documents.register(
      bindLocalAgentTestDocument(doc, 'person'),
      leased.host,
      undefined,
      { readyWithEditor: true },
    );
    documents.retainEditor(doc, view.signal);
    return {
      doc,
      close() {
        view.abort();
        return release();
      },
    };
  };
  const file = async (id = 'file') =>
    WorkspaceTesting.open({ workspaceId: id });
  return { helper, lease, leased, documents, show, file };
}
const analytics = () =>
  new Request('http://local-agent/rpc/agent/pendingAnalytics', {
    method: 'POST',
    body: '{}',
  });

it.each([
  'nobody',
  'the chat',
  'the AI panel, shut again',
  'Claude Code or Codex',
] as const)(
  'tells a restarted helper whether somebody uses the copy: %s',
  async (user) => {
    const { helper, lease, documents, show, file } = account();
    const { doc } = show(await file());
    await wait(80);
    expect(helper.frames.at(-1)).toBe('document-open file unused');
    if (user === 'the chat') await documents.whenReady(doc.id);
    if (user === 'the AI panel, shut again') documents.hold(doc.id)();
    if (user === 'Claude Code or Codex') {
      const execution = createLocalMcpExecution({
        host: helper.host,
        principals: lease,
        scope: {
          userId: 'person',
          sessionId: 'session',
          libraryId: 'library',
          documentId: doc.id,
        },
        documents,
        assertActive() {},
      });
      cleanup.push(() => execution.dispose());
      await execution.fetch(
        new Request('http://local-agent/rpc/design-tools/execute', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'call',
            connectionId: 'afab083b-a486-4691-b78a-91f145248f00',
            documentId: doc.id,
            editorContext: { pageId: null, selectedIds: [] },
            name: 'read',
            args: { ids: ['hero'] },
          }),
        }),
      );
    }
    helper.frames.length = 0;
    helper.crash();
    const mark = user === 'nobody' ? ' unused' : '';
    // The page opens its stream again after a pause.
    await vi.waitFor(
      () => expect(helper.frames.at(-1)).toBe(`document-open file${mark}`),
      { timeout: 4000 },
    );
    expect(new Set(helper.frames)).toEqual(
      new Set([`document-sync file${mark}`, `document-open file${mark}`]),
    );
  },
);

it('serves the agent when the file is reopened after the helper stopped during the close', async () => {
  const { helper, documents, show, file } = account();
  const first = show(await file());
  await wait(80);
  const closing = gate();
  helper.before = (frame) =>
    frame.kind === 'document-close' ? closing.opened : undefined;
  await first.close();
  await wait(5);
  // Nothing is running on main yet: it has not asked for the helper.
  if (helper.frames.length) helper.crash();
  helper.before = () => {};
  await wait(5);
  const again = show(await file());
  const started = performance.now();
  const outcome = await documents.whenReady(again.doc.id).then(
    () => 'ready',
    (error: { code?: string }) => error.code,
  );
  console.info(
    `REOPEN after crash: ${outcome} in ${Math.round(performance.now() - started)} ms`,
  );
  expect(outcome).toBe('ready');
});

it('serves the agent when the helper keeps refusing to close the previous copy', async () => {
  const { helper, documents, show, file } = account();
  const first = show(await file());
  await wait(80);
  helper.before = (frame) => {
    if (frame.kind === 'document-close') throw { code: 'UNAVAILABLE' };
  };
  await first.close();
  await wait(5);
  const again = show(await file());
  const outcomes: unknown[] = [];
  for (let request = 0; request < 4; request++) {
    outcomes.push(
      await documents.whenReady(again.doc.id).then(
        () => 'ready',
        (error: { code?: string }) => error.code,
      ),
    );
    await wait(300);
  }
  console.info(`REOPEN after refused closes: ${outcomes.join(', ')}`);
  expect(outcomes[0]).toBe('ready');
});

it.each(['alone', 'after the analytics request'] as const)(
  'does not hold a quit for a copy that is still opening (%s)',
  async (use) => {
    const { helper, documents, leased, show, file } = account();
    if (use !== 'alone') await leased.host.fetch(analytics());
    const opening = gate();
    helper.before = (frame) =>
      frame.kind === 'document-open' ? opening.opened : undefined;
    show(await file());
    await wait(80);
    const quit = documents
      .closeForHost(leased.host)
      .then(() => leased.release());
    cleanup.push(() => opening.open());
    expect(await settled(quit, 100)).toBe(true);
  },
);

/** The quit of the installed app over one local library file. */
async function app() {
  const library = localLibraryFixture();
  const helper = helperProcess();
  const lease = createHelperPrincipalLease({ agent: helper.host });
  const leased = createLeasedLocalAgentHost({
    host: helper.host,
    lease,
    principalId: library.ref.origin.accountId,
    assertActive() {},
  });
  const service = createWorkspaceDocumentService({
    localLibrary: library.host,
    localAgent: leased.host,
  });
  const views: AbortController[] = [];
  const start = async () => {
    const opened = await service.open(
      library.ref,
      new AbortController().signal,
    );
    const view = new AbortController();
    views.push(view);
    localAgentDocuments.retainEditor(opened.doc, view.signal);
    let closing: Promise<void> | undefined;
    const close = () => {
      view.abort();
      return (closing ??= opened.close());
    };
    return { doc: opened.doc, close };
  };
  const commands: string[] = [];
  let request!: (payload: unknown) => void;
  const files: ReturnType<typeof start>[] = [];
  const open = () => {
    const file = start();
    files.push(file);
    return file;
  };
  await registerLocalCloseBarrier(
    {
      invoke: async (command) => {
        commands.push(command);
        return command === 'local_close_arm'
          ? { owner: 'page', pending: null }
          : undefined;
      },
      listen: async (listener) => {
        request = listener;
        return () => {};
      },
    },
    {
      beforeClose: () => views.forEach((view) => view.abort()),
      async drain() {
        const closing = files.map(async (file) => (await file).close());
        await localAgentDocuments.closeForHost(leased.host);
        await leased.release();
        await service.flush();
        await Promise.all(closing);
      },
      failed: (error) => void commands.push(`refused: ${String(error)}`),
    },
  );
  return {
    library,
    helper,
    open,
    commands,
    quit: () => request({ owner: 'page', ticket: 'quit' }),
    target: {
      documentId: library.ref.workspaceId,
      libraryId: library.ref.origin.libraryId,
    },
    /** What the next start reads from disk. */
    async saved() {
      const { updates } = await library.journal.load(library.ref.workspaceId);
      const doc = new (await import('yjs')).Doc();
      const { applyUpdate } = await import('yjs');
      for (const update of updates) applyUpdate(doc, update);
      return doc.getMap('meta').toJSON();
    },
  };
}

it.each([
  'the canvas has painted it',
  'the canvas has painted it, the AI panel showing',
  'somebody asks',
] as const)('copies an opened file only once %s', async (moment) => {
  const { helper, library, open } = await app();
  const { doc, close } = await open();
  cleanup.push(close);
  const panel = moment.endsWith('the AI panel showing');
  if (panel) cleanup.push(localAgentDocuments.hold(doc.id));
  await wait(60);
  expect(helper.frames).toEqual([]);
  if (moment === 'somebody asks') await localAgentDocuments.whenReady(doc.id);
  else {
    const { key } = workspaceViewIdentity(doc.id, library.ref);
    markOpening(key, 'engine');
    markOpening(key, 'engine-ready');
    await wait(20);
    expect(helper.frames).toEqual([]);
    markOpening(key, 'painted');
  }
  const mark = panel || moment === 'somebody asks' ? '' : ' unused';
  await vi.waitFor(() =>
    expect(helper.frames).toEqual([
      `document-sync ${doc.id}${mark}`,
      `document-open ${doc.id}${mark}`,
    ]),
  );
});

it.each([
  'accepted before the quit, sent before the close is answered',
  'in parts, the first before the quit',
  'from a view closed before the quit',
  'from a view closed and reopened unused before the quit',
] as const)('quits only once a write is on disk: %s', async (moment) => {
  const { helper, open, commands, quit, target, saved } = await app();
  const first = await open();
  await localAgentDocuments.whenReady(first.doc.id);
  const answered = gate();
  helper.before = (frame) =>
    frame.kind === 'document-close' ? answered.opened : undefined;
  const write = (doc: import('yjs').Doc) =>
    void doc.getMap('meta').set('accepted', 'yes');
  const send = helper.accept(
    target,
    write,
    moment.startsWith('in parts') ? { parts: 2, sent: 1 } : { sent: 0 },
  );
  const closing = moment.startsWith('from a view') ? first.close() : undefined;
  if (moment.includes('reopened')) {
    // The last view has left; a second one is requested at once.
    void open();
    await wait(5);
  }
  quit();
  await wait(60);
  expect(commands).not.toContain('local_close_complete');
  send();
  answered.open();
  await closing;
  await vi.waitFor(() => expect(commands).toContain('local_close_complete'));
  expect(await saved()).toMatchObject({ accepted: 'yes' });
});

it('gives the next opening a recovered write whose delivery the close cut short', async () => {
  const { helper, documents, show, file } = account();
  const target = { documentId: 'file', libraryId: 'library' };
  // Accepted by the helper before it stopped, never delivered.
  helper.accept(target, (doc) => void doc.getMap('meta').set('late', 1), {
    sent: 0,
  });
  const opening = gate();
  helper.before = (frame) =>
    frame.kind === 'document-open' ? opening.opened : undefined;
  const first = show(await file());
  await wait(80);
  const closing = first.close();
  opening.open();
  await closing;
  const again = show(await file());
  await documents.whenReady(again.doc.id);
  expect(again.doc.ydoc.getMap('meta').get('late')).toBe(1);
});

it('keeps both sides when the same person signs out and in while an unused copy opens', async () => {
  const { helper, lease, leased, documents, show, file } = account();
  const opening = gate();
  helper.before = (frame) =>
    frame.kind === 'document-open' ? opening.opened : undefined;
  show(await file());
  await wait(80);
  const out = documents.closeForHost(leased.host).then(() => leased.release());
  const next = createLeasedLocalAgentHost({
    host: helper.host,
    lease,
    principalId: 'person',
    assertActive() {},
  });
  const doc = bindLocalAgentTestDocument(await file());
  const view = new AbortController();
  documents.register(doc, next.host, undefined, { readyWithEditor: true });
  documents.retainEditor(doc, view.signal);
  const ready = documents.whenReady(doc.id);
  helper.before = () => {};
  opening.open();
  await Promise.all([out, ready]);
  helper.accept({ documentId: 'file', libraryId: 'library' }, (replica) =>
    replica.getMap('meta').set('after', 1),
  );
  doc.ydoc.getMap('meta').set('edit', 1);
  await wait(20);
  expect(doc.ydoc.getMap('meta').get('after')).toBe(1);
  expect(helper.replicas.get('library/file')!.getMap('meta').get('edit')).toBe(
    1,
  );
});

it('keeps the same file of two libraries apart when one copy is dropped', async () => {
  const { helper, documents, leased, show, file } = account();
  const first = show(await file());
  await wait(80);
  const second = bindLocalAgentTestDocument(await file(), 'person', 'other');
  const view = new AbortController();
  await first.close();
  documents.register(second, leased.host, undefined, { readyWithEditor: true });
  documents.retainEditor(second, view.signal);
  await documents.whenReady(second.id, undefined);
  helper.accept({ documentId: 'file', libraryId: 'other' }, (doc) =>
    doc.getMap('meta').set('here', 1),
  );
  await wait(20);
  expect(second.ydoc.getMap('meta').get('here')).toBe(1);
  expect(first.doc.ydoc.getMap('meta').has('here')).toBe(false);
  expect([...helper.replicas.keys()]).toEqual(['other/file']);
});
