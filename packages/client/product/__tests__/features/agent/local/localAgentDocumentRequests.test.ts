import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  historyBeforeCopyHeaders,
  isHistoryBeforeCopy,
} from '@repo/api-contracts';
import type { LocalAgentHost } from '@/platform';
import { createLocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { createLocalAgentDocumentRequests } from '@/features/agent/local/localAgentDocumentRequests';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { bindLocalAgentTestDocument } from './_localAgentDocument';

let doc: WorkspaceDoc;
beforeEach(async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: `doc-${crypto.randomUUID()}`,
  });
});
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  await doc.destroy();
  vi.useRealTimers();
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

/**
 * A file that is opening, and the helper behind it. `paint` brings the moment the copy starts
 * at; the helper then takes it over until `takeOver`.
 */
function openingFile({
  helper = 'current' as 'current' | 'older' | 'failing',
  hosted = false,
} = {}) {
  const order: string[] = [];
  const dropped: string[] = [];
  let held = false;
  let paint = () => {};
  let takeOver = () => {};
  const taken = new Promise<void>((resolve) => {
    takeOver = () => {
      held = true;
      resolve();
    };
  });
  const answer = (name: string, status: number, headers?: HeadersInit) =>
    new Response(
      new ReadableStream({
        start: (controller) =>
          controller.enqueue(new TextEncoder().encode(name)),
        cancel: () => void dropped.push(`${name} ${status}`),
      }),
      { status, headers },
    );
  const host = {
    fetch: vi.fn(async (request: Request) => {
      const name = request.url.split('/').pop()!;
      const early = isHistoryBeforeCopy(request.headers);
      order.push(`${name}${early ? ' early' : ''}`);
      expect(await request.text()).toBe('{"json":{}}');
      if (held) return answer(name, 200);
      if (helper === 'failing') throw new Error('LOCAL_AGENT_UNAVAILABLE');
      return early && helper === 'current'
        ? answer(name, 200, historyBeforeCopyHeaders)
        : answer(name, 404);
    }),
    syncDocument: vi.fn(async (): Promise<Uint8Array> => {
      throw Object.assign(new Error('not open'), { code: 'NOT_OPEN' });
    }),
    openDocument: vi.fn(() => {
      order.push('copy');
      return taken;
    }),
    pushEditorUpdate: vi.fn(async () => {}),
    closeDocument: vi.fn(async () => {}),
    subscribeAgentUpdates: vi.fn(() => () => undefined),
    handleEditorRequests: vi.fn(() => () => undefined),
    bindPrincipal: vi.fn(async () => {}),
  };
  const copies = createLocalAgentDocuments();
  const view = new AbortController();
  copies.retainEditor(doc, view.signal);
  if (hosted)
    bindWorkspaceDocumentRef(doc, {
      workspaceId: doc.id,
      origin: {
        kind: 'hosted',
        endpoint: 'https://crystal.test',
        accountId: 'test-user',
        sessionId: 'test-session',
      },
    });
  else bindLocalAgentTestDocument(doc);
  const close = copies.register(
    doc,
    host as unknown as LocalAgentHost,
    hosted ? async () => ({}) as never : undefined,
    {
      readyWithEditor: true,
      prepareWhen: (start) => {
        paint = start;
        return () => {};
      },
    },
  );
  cleanups.push(() => {
    takeOver();
    view.abort();
  });
  const lifetime = new AbortController();
  const requests = createLocalAgentDocumentRequests({
    copies,
    documentId: doc.id,
    host,
    assertActive: () => lifetime.signal.throwIfAborted(),
    signal: lifetime.signal,
  });
  const ask = (name: string) =>
    requests.fetch(
      new Request(`http://local-agent/rpc/agent/${name}`, {
        method: 'POST',
        body: '{"json":{}}',
      }),
    );
  return {
    order,
    dropped,
    host,
    copies,
    ask,
    paint: () => paint(),
    takeOver: () => takeOver(),
    closeFile() {
      lifetime.abort(new Error('file closed'));
      void close();
    },
  };
}

it('lists the chats of an opening file before its picture, without starting the copy', async () => {
  const file = openingFile();
  expect((await file.ask('listSessions')).status).toBe(200);
  expect(file.order).toEqual(['listSessions early']);
  expect(file.host.syncDocument).not.toHaveBeenCalled();
  file.paint();
  await settled();
  // The chat relies on this copy: the helper must not take it for one nobody uses.
  expect(file.host.openDocument).toHaveBeenCalledExactlyOnceWith(
    doc.id,
    expect.any(Uint8Array),
    'library',
    undefined,
  );
});

it.each(['events', 'eventsMany'])(
  'gives a conversation to the panel once the copy has left, long before the helper took it over: %s',
  async (stream) => {
    const file = openingFile();
    let shown: Response | undefined;
    const reading = file.ask(stream).then((response) => (shown = response));
    await settled();
    // It is read already, but drawing it would hold up the picture and the copy.
    expect(file.order).toEqual([`${stream} early`]);
    expect(shown).toBeUndefined();
    file.paint();
    await reading;
    expect(file.order).toEqual([`${stream} early`, 'copy']);
    expect(file.copies.status(doc.id)).toBe('opening');
    expect(shown?.status).toBe(200);
    expect(file.dropped).toEqual([]);
  },
);

it.each(['older', 'failing'] as const)(
  'asks a helper that cannot read it early (%s) again once the copy is there',
  async (helper) => {
    const file = openingFile({ helper });
    let shown: Response | undefined;
    const reading = file.ask('events').then((response) => (shown = response));
    file.paint();
    await settled();
    // Its answer says the file is unknown, which must not reach the panel.
    expect(shown).toBeUndefined();
    expect(file.dropped).toEqual(helper === 'older' ? ['events 404'] : []);
    file.takeOver();
    await reading;
    expect(shown?.status).toBe(200);
    expect(file.order).toEqual(['events early', 'copy', 'events']);
  },
);

it.each([
  'createSession',
  'sendMessage',
  'cancelTurn',
  'sendNow',
  'undoTurn',
  'listUndoableTurns',
  'prepareAttachmentUpload',
])(
  'starts the copy at once for %s and sends it only when the helper has the file',
  async (action) => {
    const file = openingFile();
    await file.ask('listSessions');
    const acting = file.ask(action);
    await settled();
    expect(file.order).toEqual(['listSessions early', 'copy']);
    file.takeOver();
    expect((await acting).status).toBe(200);
    expect(file.order).toEqual(['listSessions early', 'copy', action]);
  },
);

it('asks plainly once the helper has the file', async () => {
  const file = openingFile();
  file.paint();
  file.takeOver();
  await file.copies.whenReady(doc.id);
  file.order.length = 0;
  for (const name of ['listSessions', 'events', 'readLookImage', 'cancelTurn'])
    await file.ask(name);
  expect(file.order).toEqual([
    'listSessions',
    'events',
    'readLookImage',
    'cancelTurn',
  ]);
});

it('reads the pictures of a conversation as early as the conversation', async () => {
  const file = openingFile();
  for (const name of ['readLookImage', 'readAttachment'])
    expect((await file.ask(name)).status).toBe(200);
  expect(file.order).toEqual(['readLookImage early', 'readAttachment early']);
});

it('asks for the models and open questions whatever the helper holds', async () => {
  const file = openingFile();
  for (const name of ['listModels', 'requests', 'answerRequest'])
    await file.ask(name);
  expect(file.order).toEqual(['listModels', 'requests', 'answerRequest']);
  expect(file.host.syncDocument).not.toHaveBeenCalled();
});

it('waits for a hosted file as before', async () => {
  const file = openingFile({ hosted: true });
  const listing = file.ask('listSessions');
  await settled();
  expect(file.order).toEqual([]);
  file.paint();
  await settled();
  file.takeOver();
  await listing;
  expect(file.order).toEqual(['copy', 'listSessions']);
});

it('shows the conversation of a file whose picture never comes, and still copies the file', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const file = openingFile();
  let shown = false;
  void file.ask('events').then(() => (shown = true));
  await vi.advanceTimersByTimeAsync(4_900);
  expect({ shown, order: file.order }).toEqual({
    shown: false,
    order: ['events early'],
  });
  await vi.advanceTimersByTimeAsync(200);
  expect({ shown, order: file.order }).toEqual({
    shown: true,
    order: ['events early', 'copy'],
  });
});

it('shows the conversation of a file too large for the agent and still refuses a message', async () => {
  const file = openingFile();
  file.host.openDocument.mockRejectedValueOnce(
    Object.assign(new Error('too large'), { code: 'TOO_LARGE' }),
  );
  const reading = file.ask('events');
  file.paint();
  expect((await reading).status).toBe(200);
  await vi.waitFor(() => expect(file.copies.status(doc.id)).toBe('too-large'));
  await expect(file.ask('sendMessage')).rejects.toMatchObject({
    code: 'TOO_LARGE',
  });
  expect(file.order).toEqual(['events early']);
});

it('lets go of a conversation when the file closes before its picture', async () => {
  const file = openingFile();
  const reading = file.ask('events');
  await settled();
  file.closeFile();
  await expect(reading).rejects.toThrow('file closed');
  expect(file.dropped).toEqual(['events 200']);
  expect(file.order).toEqual(['events early']);
});
