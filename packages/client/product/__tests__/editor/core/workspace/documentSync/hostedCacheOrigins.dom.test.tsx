import { Blob as CloneableBlob } from 'node:buffer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor, act } from '@testing-library/react';
import * as Y from 'yjs';
import { sha256 } from '@repo/shared';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceRealtimeProvider } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import {
  createWorkspaceRealtimeClient,
  type WorkspaceRealtimeSocket,
} from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';

class Socket implements WorkspaceRealtimeSocket {
  readyState = 0;
  readonly sent: string[] = [];
  readonly listeners = new Map<string, Set<(event: never) => void>>();
  addEventListener(type: string, listener: (event: never) => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: (event: never) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  send(value: string) {
    this.sent.push(value);
  }
  close() {
    this.readyState = 3;
  }
  emit(type: string, event: unknown) {
    for (const listener of this.listeners.get(type) ?? [])
      listener(event as never);
  }
}
const docs: WorkspaceDoc[] = [];
beforeEach(() => vi.stubGlobal('Blob', CloneableBlob));
afterEach(async () => {
  cleanup();
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
  vi.unstubAllGlobals();
});
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const key = (
  endpoint: string,
  accountId: string,
  sessionId: string,
  workspaceId: string,
  linkId: string,
) =>
  sha256(
    JSON.stringify([
      'hosted-workspace-v2',
      endpoint,
      accountId,
      sessionId,
      workspaceId,
      linkId,
    ]),
  );

it.each([
  { frozen: true, access: 'editor' },
  { frozen: false, access: 'editor' },
  { frozen: true, access: 'viewer' },
] as const)(
  'does not republish A cached bytes through permitted B after teardown ($access, durable freeze=$frozen)',
  async ({ frozen, access }) => {
    const workspaceId = crypto.randomUUID();
    const endpoint = 'https://api.crystal.test';
    const originalOrigin = {
      endpoint,
      sessionId: 'session-a',
      linkId: 'link-a',
    };
    const cacheA = key(
      endpoint,
      'account-a',
      'session-a',
      workspaceId,
      'link-a',
    );
    const cacheB = key(
      endpoint,
      'account-b',
      'session-b',
      workspaceId,
      'link-b',
    );
    const canonical = await WorkspaceTesting.open({ workspaceId });
    docs.push(canonical);
    const canonicalBytes = canonical.captureSnapshot().update;
    const original = await WorkspaceDoc.open({
      workspaceId,
      cacheKey: cacheA,
      onFreshDocument: async () => 'await-authority',
    });
    Y.applyUpdate(original.ydoc, canonicalBytes);
    await original.completeFreshHydration('authoritative');
    original.ydoc.getMap('meta').set('a-pending', 'original private bytes');
    const originalBytes = Y.encodeStateAsUpdate(
      original.ydoc,
      Y.encodeStateVector(canonical.ydoc),
    );
    const outbox = new DocumentSyncOutbox({ name: crypto.randomUUID() });
    const record = frozen
      ? await outbox.freezeUpdate({
          accountId: 'account-a',
          workspaceId,
          origin: originalOrigin,
          generation: 3,
          updateId: 'original-update',
          bytes: originalBytes,
        })
      : null;
    // Failed freeze leaves the same production IndexedDB cache, with no outbox proof.
    if (!frozen) {
      const failedFreeze = vi
        .spyOn(outbox, 'freezeUpdate')
        .mockRejectedValueOnce(new Error('storage freeze failed'));
      await expect(
        outbox.freezeUpdate({
          accountId: 'account-a',
          workspaceId,
          origin: originalOrigin,
          generation: 3,
          updateId: 'original-update',
          bytes: originalBytes,
        }),
      ).rejects.toThrow('storage freeze failed');
      failedFreeze.mockRestore();
    }
    await original.destroy();
    expect(original.ydoc.isDestroyed).toBe(true);
    expect(await outbox.list('account-b')).toEqual([]);
    const socket = new Socket();
    let acquired!: WorkspaceDoc;
    const view = render(
      <WorkspaceRealtimeProvider
        documentId={workspaceId}
        cacheKey={cacheB}
        endpoint='wss://api.crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'credential-b']}
        readAccess={async () => ({
          authorizationVersion: 'live-b',
          capabilities: { canView: true, canEdit: access === 'editor' },
        })}
        openDocument={async (options) => {
          acquired = await WorkspaceDoc.open({
            ...options,
            onFreshDocument: async () => 'await-authority',
          });
          return acquired;
        }}
        createClient={(options) =>
          createWorkspaceRealtimeClient({
            ...options,
            webSocketFactory: () => socket,
            scheduleReconnect: () => () => {},
            freezeRealtimeUpdate: async (update) => {
              await outbox.freezeUpdate({
                ...update,
                accountId: 'account-b',
                origin: { endpoint, sessionId: 'session-b', linkId: 'link-b' },
              });
            },
          })
        }
      >
        <span>Authorized B editor</span>
      </WorkspaceRealtimeProvider>,
    );
    await waitFor(() =>
      expect(socket.listeners.get('open')?.size).toBeGreaterThan(0),
    );
    await act(async () => {
      socket.readyState = 1;
      socket.emit('open', {});
      socket.emit('message', {
        data: JSON.stringify({
          kind: 'accepted',
          documentId: workspaceId,
          access,
          generation: 3,
          currentServerSeq: 5,
          stateHash: `sha256:${'a'.repeat(64)}`,
          snapshotUpdateDigest: `sha256:${sha256(canonicalBytes)}`,
          stateVector: b64(Y.encodeStateVector(canonical.ydoc)),
          sync: b64(canonicalBytes),
        }),
      });
    });
    await waitFor(() =>
      expect(view.getByText('Authorized B editor')).toBeTruthy(),
    );
    expect(acquired.ydoc.getMap('meta').has('a-pending')).toBe(false);
    if (access === 'editor') {
      await act(async () => {
        acquired.ydoc.getMap('meta').set('b-edit', 'B canonical edit');
      });
      await waitFor(() =>
        expect(
          socket.sent.some((frame) => JSON.parse(frame).kind === 'update'),
        ).toBe(true),
      );
      const published = new Y.Doc();
      Y.applyUpdate(published, canonicalBytes);
      for (const frame of socket.sent.map((value) => JSON.parse(value)))
        if (frame.kind === 'update')
          Y.applyUpdate(
            published,
            new Uint8Array(Buffer.from(frame.update, 'base64')),
          );
      expect(published.getMap('meta').has('a-pending')).toBe(false);
      expect(published.getMap('meta').get('b-edit')).toBe('B canonical edit');
      published.destroy();
    } else {
      expect(await outbox.list('account-b')).toEqual([]);
      expect(
        socket.sent.some((frame) => JSON.parse(frame).kind === 'update'),
      ).toBe(false);
    }
    view.unmount();
    await waitFor(() => expect(acquired.ydoc.isDestroyed).toBe(true));
    const returning = await WorkspaceDoc.open({
      workspaceId,
      cacheKey: cacheA,
    });
    docs.push(returning);
    expect(returning.ydoc.getMap('meta').get('a-pending')).toBe(
      'original private bytes',
    );
    if (record)
      expect(await outbox.get(record.operationId)).toMatchObject({
        operationId: record.operationId,
        updateId: 'original-update',
        origin: originalOrigin,
        bytes: originalBytes,
      });
    else expect(await outbox.list('account-a')).toEqual([]);
  },
);

it.each(['endpoint', 'session', 'link'] as const)(
  'isolates retained cached bytes when the same account changes %s',
  async (change) => {
    const workspaceId = crypto.randomUUID();
    const origin = {
      endpoint: 'https://api.crystal.test',
      sessionId: 'original-session',
      linkId: 'original-link',
    };
    const cacheA = key(
      origin.endpoint,
      'account-a',
      origin.sessionId,
      workspaceId,
      origin.linkId,
    );
    const a = await WorkspaceDoc.open({ workspaceId, cacheKey: cacheA });
    a.ydoc.getMap('meta').set('pending', 'A');
    await a.destroy();
    const next = {
      ...origin,
      ...(change === 'endpoint'
        ? { endpoint: 'https://other.crystal.test' }
        : change === 'session'
          ? { sessionId: 'next-session' }
          : { linkId: 'next-link' }),
    };
    const b = await WorkspaceDoc.open({
      workspaceId,
      cacheKey: key(
        next.endpoint,
        'account-a',
        next.sessionId,
        workspaceId,
        next.linkId,
      ),
    });
    docs.push(b);
    expect(b.ydoc.getMap('meta').has('pending')).toBe(false);
    const again = await WorkspaceDoc.open({ workspaceId, cacheKey: cacheA });
    docs.push(again);
    expect(again.ydoc.getMap('meta').get('pending')).toBe('A');
  },
);
