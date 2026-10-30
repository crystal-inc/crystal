import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import type { LocalAgentHost, LocalAgentUpdate } from '@/platform';
import {
  attachLocalAgentDocument,
  LOCAL_AGENT_ORIGIN,
} from '@/features/agent/local/localAgentDocumentBridge';

type Listener = (update: LocalAgentUpdate) => void;

function fakeHost() {
  let listener: Listener | undefined;
  const calls: string[] = [];
  const host = {
    bindPrincipal: vi.fn(async () => {}),
    fetch: vi.fn(),
    openDocument: vi.fn(async (id: string) => {
      calls.push(`open:${id}`);
    }),
    pushEditorUpdate: vi.fn(async (id: string) => {
      calls.push(`push:${id}`);
    }),
    closeDocument: vi.fn(async (id: string) => {
      calls.push(`close:${id}`);
    }),
    subscribeAgentUpdates: vi.fn((l: Listener) => {
      listener = l;
      return () => {
        listener = undefined;
      };
    }),
  } satisfies LocalAgentHost;
  return {
    host: host as LocalAgentHost & typeof host,
    calls,
    emit: (u: LocalAgentUpdate) => listener?.(u),
    listening: () => listener !== undefined,
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

let doc: WorkspaceDoc;
beforeEach(async () => {
  doc = await WorkspaceTesting.open({ workspaceId: 'doc-1' });
});
afterEach(() => {
  vi.useRealTimers();
});

function addRect(target: WorkspaceDoc, origin?: unknown) {
  const page = target.getPages()[0]!;
  target.ydoc.transact(() => {
    page.sceneGraph.addNode({ ...createTestNode('rect'), id: crypto.randomUUID() });
  }, origin);
}

/** A foreign replica's update that adds a node, as the helper would send. */
function agentUpdate(): Uint8Array {
  const replica = new Y.Doc();
  Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc.ydoc));
  let captured!: Uint8Array;
  replica.on('update', (u: Uint8Array) => (captured = u));
  replica.getMap('agent-probe').set('k', 1);
  return captured;
}

it('opens the helper replica with the current snapshot', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  expect(f.host.openDocument).toHaveBeenCalledTimes(1);
  const [id, snapshot] = f.host.openDocument.mock.calls[0] as unknown as [
    string,
    Uint8Array,
  ];
  expect(id).toBe(doc.id);
  const replica = new Y.Doc();
  Y.applyUpdate(replica, snapshot);
  expect(Y.encodeStateVector(replica)).toEqual(Y.encodeStateVector(doc.ydoc));
});

it('forwards a user edit once, after the open', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  const produced: Uint8Array[] = [];
  doc.ydoc.on('update', (u: Uint8Array) => produced.push(u));
  addRect(doc);
  await flush();
  expect(produced.length).toBeGreaterThan(0);
  expect(f.calls).toEqual([
    `open:${doc.id}`,
    ...produced.map(() => `push:${doc.id}`),
  ]);
  const sent = f.host.pushEditorUpdate.mock.calls.map(
    (c) => (c as unknown as [string, Uint8Array])[1],
  );
  expect(sent).toEqual(produced);
});

it('applies agent updates untracked and never echoes them back', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  const label = doc.undo.peekUndoLabel();
  f.emit({ kind: 'update', documentId: doc.id, update: agentUpdate() });
  await flush();
  expect(doc.ydoc.getMap('agent-probe').get('k')).toBe(1);
  expect(f.host.pushEditorUpdate).not.toHaveBeenCalled();
  expect(doc.undo.peekUndoLabel()).toBe(label);
});

it('ignores updates for other documents', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  f.emit({ kind: 'update', documentId: 'other', update: agentUpdate() });
  f.emit({ kind: 'resync', documentId: 'other' });
  await flush();
  expect(doc.ydoc.getMap('agent-probe').get('k')).toBeUndefined();
  expect(f.host.closeDocument).not.toHaveBeenCalled();
});

it('resync closes then reopens with a fresh snapshot, keeping order with edits', async () => {
  const f = fakeHost();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  f.calls.length = 0;
  f.emit({ kind: 'resync', documentId: doc.id });
  addRect(doc); // produced while the resync is pending
  await flush();
  expect(f.calls[0]).toBe(`close:${doc.id}`);
  expect(f.calls[1]).toBe(`open:${doc.id}`);
  const last = f.host.openDocument.mock.calls.at(-1) as unknown as [
    string,
    Uint8Array,
  ];
  const replica = new Y.Doc();
  Y.applyUpdate(replica, last[1]);
  // the edit is never sent before the reopen
  expect(f.calls.indexOf(`push:${doc.id}`)).toBeGreaterThan(1);
  expect(Y.encodeStateVector(replica)).toEqual(Y.encodeStateVector(doc.ydoc));
});

it('detach closes the document and unsubscribes', async () => {
  const f = fakeHost();
  const detach = attachLocalAgentDocument(doc, f.host);
  await flush();
  detach();
  await flush();
  expect(f.host.closeDocument).toHaveBeenCalledWith(doc.id);
  expect(f.listening()).toBe(false);
  f.calls.length = 0;
  addRect(doc);
  await flush();
  expect(f.calls).toEqual([]);
});

it('a burst of failing pushes pauses pushes and keeps one pending reopen until the helper recovers', async () => {
  vi.useFakeTimers();
  const f = fakeHost();
  const statuses: string[] = [];
  attachLocalAgentDocument(doc, f.host, { onStatus: (s) => statuses.push(s) });
  await vi.advanceTimersByTimeAsync(0);
  f.host.pushEditorUpdate.mockRejectedValue(
    Object.assign(new Error('busy'), { code: 'UNAVAILABLE' }),
  );
  f.host.openDocument.mockClear();
  f.host.openDocument.mockRejectedValue(new Error('down'));
  for (let i = 0; i < 20; i++) addRect(doc);
  await vi.advanceTimersByTimeAsync(0);
  // only the first push reached the helper; the rest were paused
  expect(f.host.pushEditorUpdate.mock.calls.length).toBeLessThanOrEqual(1);
  expect(statuses.at(-1)).toBe('recovering');
  // reopen retries are sequential with growing delay, never concurrent, never given up
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  const attempts = f.host.openDocument.mock.calls.length;
  expect(attempts).toBeGreaterThan(6);
  const pushes = f.host.pushEditorUpdate.mock.calls.length;
  addRect(doc);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.host.pushEditorUpdate.mock.calls.length).toBe(pushes);
  // helper becomes available
  f.host.openDocument.mockResolvedValue(undefined);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(statuses.at(-1)).toBe('in-sync');
  const opened = f.host.openDocument.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(f.host.openDocument.mock.calls.length).toBe(opened);
  // pushing resumes
  f.host.pushEditorUpdate.mockResolvedValue(undefined);
  addRect(doc);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.host.pushEditorUpdate.mock.calls.length).toBeGreaterThan(pushes);
});

it('TOO_LARGE is terminal: reported, no retries, no pushes', async () => {
  vi.useFakeTimers();
  const f = fakeHost();
  const statuses: string[] = [];
  f.host.openDocument.mockRejectedValue(
    Object.assign(new Error('big'), { code: 'TOO_LARGE' }),
  );
  attachLocalAgentDocument(doc, f.host, { onStatus: (s) => statuses.push(s) });
  await vi.advanceTimersByTimeAsync(0);
  addRect(doc);
  f.emit({ kind: 'resync', documentId: doc.id });
  await vi.advanceTimersByTimeAsync(120_000);
  expect(statuses).toEqual(['too-large']);
  expect(f.host.openDocument).toHaveBeenCalledTimes(1);
  expect(f.host.pushEditorUpdate).not.toHaveBeenCalled();
});

it('a new attach opens only after the previous detach closed', async () => {
  const f = fakeHost();
  let releaseClose!: () => void;
  f.host.closeDocument.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        releaseClose = () => {
          f.calls.push(`close:${doc.id}`);
          resolve();
        };
      }),
  );
  const detach = attachLocalAgentDocument(doc, f.host);
  await flush();
  detach();
  attachLocalAgentDocument(doc, f.host);
  await flush();
  expect(f.calls).toEqual([`open:${doc.id}`]);
  releaseClose();
  await flush();
  expect(f.calls).toEqual([`open:${doc.id}`, `close:${doc.id}`, `open:${doc.id}`]);
});

it('exports the agent origin', () => {
  expect(LOCAL_AGENT_ORIGIN).toEqual({ kind: 'local-agent' });
});
