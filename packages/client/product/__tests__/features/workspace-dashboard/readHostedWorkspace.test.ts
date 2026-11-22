import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { sha256 } from '@repo/shared';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDoc } from '@repo/workspace';
import { unpack, parse } from '@repo/crystal-format';
import { readHostedWorkspace } from '@/features/workspace-dashboard/workspace-actions/hooks/readHostedWorkspace';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import type { WorkspaceRealtimeSocket } from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { signedInProductAuth } from '../auth/_testProductRuntime';
class Socket implements WorkspaceRealtimeSocket {
  readyState = 0;
  sent: string[] = [];
  listeners = new Map<string, Set<(event: unknown) => void>>();
  addEventListener(type: string, listener: (event: unknown) => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  emit(type: string, event: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  open() {
    this.readyState = 1;
    this.emit('open', {});
  }
  message(value: unknown) {
    this.emit('message', { data: JSON.stringify(value) });
  }
}
const resources: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  await Promise.all(resources.splice(0).map((dispose) => dispose()));
  vi.restoreAllMocks();
});
async function fixture() {
  const source = await WorkspaceTesting.open({ workspaceId: 'source' });
  resources.push(() => source.destroy());
  let canExport = true;
  const requests: Request[] = [];
  const images = new Map<string, Response>();
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      requests.push(request);
      const path = new URL(request.url).pathname;
      if (path.startsWith('/rpc/documents/source/images/')) {
        return (
          images.get(path.slice('/rpc/documents/source/images/'.length)) ??
          new Response(null, { status: 404 })
        );
      }
      return Response.json({
        json: {
          id: 'source',
          name: 'Original file',
          capabilities: { canExport },
        },
      });
    },
  });
  resources.push(() => scope.destroy());
  const runtime = {
    scope,
    version: 2 as const,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
  };
  runtime.links.remember('https://app.test/workspace/source?linkId=original');
  const origin = runtime.links.capture({ kind: 'workspace', id: 'source' });
  let socket: Socket | undefined;
  let endpoint = '';
  const read = () =>
    readHostedWorkspace(runtime, origin, {
      webSocketFactory: (url) => {
        endpoint = url;
        socket = new Socket();
        return socket;
      },
    });
  const accept = async (corrupt = false) => {
    await vi.waitFor(() => expect(socket).toBeDefined());
    socket!.open();
    const full = Y.encodeStateAsUpdate(source.ydoc);
    if (corrupt) {
      socket!.message({
        kind: 'needsFullSnapshot',
        documentId: 'source',
        generation: 3,
        currentServerSeq: 5,
        stateHash: `sha256:${'a'.repeat(64)}`,
        snapshotUpdateDigest: `sha256:${'0'.repeat(64)}`,
        stateVector: Buffer.from(Y.encodeStateVector(source.ydoc)).toString(
          'base64',
        ),
        snapshot: Buffer.from(full).toString('base64'),
      });
      return;
    }
    socket!.message({
      kind: 'accepted',
      documentId: 'source',
      access: 'viewer',
      generation: 3,
      currentServerSeq: 5,
      stateHash: `sha256:${'a'.repeat(64)}`,
      snapshotUpdateDigest: `sha256:${corrupt ? '0'.repeat(64) : sha256(full)}`,
      stateVector: Buffer.from(Y.encodeStateVector(source.ydoc)).toString(
        'base64',
      ),
      sync: Buffer.from(full).toString('base64'),
    });
  };
  return {
    source,
    runtime,
    origin,
    requests,
    images,
    read,
    accept,
    socket: () => socket,
    endpoint: () => endpoint,
    deny: () => {
      canExport = false;
    },
  };
}
it('copies an unopened hosted source through actual authenticated snapshot hydration without persistence or source publication', async () => {
  const f = await fixture();
  const open = vi.spyOn(WorkspaceDoc, 'open');
  const result = f.read();
  await f.accept();
  const copy = await result;
  const bundle = unpack(copy.bytes);
  expect(bundle.ok).toBe(true);
  if (bundle.ok)
    expect(parse(bundle.bundle.text, { mode: 'strict' }).ok).toBe(true);
  expect(copy.name).toBe('Original file');
  expect(f.requests).toHaveLength(3);
  expect(
    f.requests.every(
      (r) => r.headers.get('x-crystal-resource-link') === 'original',
    ),
  ).toBe(true);
  expect(f.endpoint()).toContain('/realtime/workspace?linkId=original');
  expect(open).not.toHaveBeenCalled();
  expect(f.socket()?.readyState).toBe(3);
  expect(f.socket()?.sent.map((value) => JSON.parse(value).kind)).toEqual([
    'hello',
  ]);
});
it('embeds hosted image bytes that live outside the snapshot with the original share link', async () => {
  const f = await fixture();
  const bytes = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
    ),
    (ch) => ch.charCodeAt(0),
  );
  const key = sha256(bytes);
  f.images.set(key, new Response(bytes));
  f.source
    .getPages()[0]!
    .sceneGraph.addNode(
      createNode('image', { image: { src: key, fit: 'fill' } }),
    );
  const reading = f.read();
  f.runtime.links.remember(
    'https://app.test/workspace/source?linkId=replacement',
  );
  await f.accept();
  const archive = unpack((await reading).bytes);
  if (!archive.ok) throw new Error(archive.error);
  expect(archive.bundle.images.get(key)).toEqual(bytes);
  const reads = f.requests.filter((request) =>
    new URL(request.url).pathname.endsWith('/images/' + key),
  );
  expect(reads).toHaveLength(1);
  expect(reads[0]!.headers.get('x-crystal-resource-link')).toBe('original');
});
it('distinguishes an absent hosted image from a failed asset request', async () => {
  const f = await fixture();
  const key = sha256(Uint8Array.of(1));
  f.source
    .getPages()[0]!
    .sceneGraph.addNode(
      createNode('image', { image: { src: key, fit: 'fill' } }),
    );
  const reading = f.read();
  await f.accept();
  const archive = unpack((await reading).bytes);
  if (!archive.ok) throw new Error(archive.error);
  expect(archive.bundle.images.has(key)).toBe(false);
  expect(archive.bundle.text).toContain(key);
  f.images.set(key, new Response(null, { status: 403 }));
  const denied = expect(f.read()).rejects.toMatchObject({ status: 403 });
  await vi.waitFor(() => expect(f.socket()?.readyState).toBe(0));
  await f.accept();
  await denied;
});
it('uses the immutable original source link even after replacement while hydrating', async () => {
  const f = await fixture();
  const result = f.read();
  f.runtime.links.remember(
    'https://app.test/workspace/source?linkId=replacement',
  );
  await f.accept();
  await result;
  expect(
    f.requests.every(
      (r) => r.headers.get('x-crystal-resource-link') === 'original',
    ),
  ).toBe(true);
});
it('refuses a revoked export capability after hydration and cleans up its source', async () => {
  const f = await fixture();
  const result = f.read();
  const failed = expect(result).rejects.toThrow(/no longer copy/);
  await vi.waitFor(() => expect(f.socket()).toBeDefined());
  f.deny();
  await f.accept();
  await failed;
  expect(f.socket()?.readyState).toBe(3);
});
it('denied source never opens a socket or reads a cache', async () => {
  const f = await fixture();
  f.deny();
  await expect(f.read()).rejects.toThrow(/no longer copy/);
  expect(f.socket()).toBeUndefined();
});
it('retirement during source acquisition fails without returning bytes', async () => {
  const f = await fixture();
  const result = f.read();
  const failed = expect(result).rejects.toThrow();
  await vi.waitFor(() => expect(f.socket()).toBeDefined());
  f.runtime.scope.destroy();
  await failed;
  expect(f.socket()?.readyState).toBe(3);
});
it('corrupted canonical hydration is refused and cleaned up', async () => {
  const f = await fixture();
  const result = f.read();
  const failed = expect(result).rejects.toThrow();
  await f.accept(true);
  await failed;
  expect(f.socket()?.readyState).toBe(3);
});
