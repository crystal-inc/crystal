import type { PagePreviewRecord as WireRecord } from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { HostedPagePreviewRepository } from '../../src/catalog';
import type { WorkspaceId } from '../../src/catalog';
import { definePagePreviewReaderContract } from './_PagePreviewRepository.contract';

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** A fake `catalog.pagePreviews` server: it stores records the way the server would. */
function fakeServer() {
  const records = new Map<string, WireRecord>();
  const assets = new Map<string, string>();
  const client = {
    list: vi.fn(async ({ workspaceId }: { workspaceId: string }) =>
      [...records.values()].filter((record) => record.workspaceId === workspaceId),
    ),
    readAsset: vi.fn(async ({ reference }: { reference: string }) => {
      const bytesBase64 = assets.get(reference);
      return bytesBase64 === undefined
        ? null
        : { bytesBase64, mimeType: 'image/jpeg' as const };
    }),
  };
  return { client, records, assets };
}

definePagePreviewReaderContract(async () => {
  const server = fakeServer();
  const reader = new HostedPagePreviewRepository(server.client, {
    assertActive: () => {},
  });
  return {
    reader,
    seed: async (input) => {
      const reference = `ref:${input.workspaceId}:${input.pageId}:${input.fingerprint}`;
      const record: WireRecord = {
        workspaceId: input.workspaceId,
        pageId: input.pageId,
        preset: 'page-card-v1',
        fingerprint: input.fingerprint,
        reference,
        width: 720,
        height: 450,
        incomplete: input.incomplete,
        renderedAt: input.at,
      };
      server.records.set(`${input.workspaceId}:${input.pageId}`, record);
      server.assets.set(reference, base64(input.asset.bytes));
      // The server's commit emits a `changed` event; the host routes it here.
      reader.notify(input.workspaceId);
      return { ...record, workspaceId: input.workspaceId };
    },
    close: async () => {},
  };
});

const id = 'workspace' as WorkspaceId;

describe('HostedPagePreviewRepository', () => {
  it('reads a malformed server response as no page previews', async () => {
    const reader = new HostedPagePreviewRepository(
      {
        list: async () => [{ workspaceId: id, pageId: 'page', preset: 'other' }],
        readAsset: async () => null,
      },
      { assertActive: () => {} },
    );
    expect(await reader.list(id)).toEqual([]);
  });

  it('drops a response that lists another file\'s records', async () => {
    const server = fakeServer();
    server.records.set('x', {
      workspaceId: 'other',
      pageId: 'page',
      preset: 'page-card-v1',
      fingerprint: 'fp',
      reference: 'r',
      width: 720,
      height: 450,
      incomplete: false,
      renderedAt: 1,
    });
    server.client.list.mockImplementation(async () => [...server.records.values()]);
    const reader = new HostedPagePreviewRepository(server.client, {
      assertActive: () => {},
    });
    expect(await reader.list(id)).toEqual([]);
  });

  it('reads a malformed or missing asset as absent', async () => {
    const reader = new HostedPagePreviewRepository(
      {
        list: async () => [],
        readAsset: async ({ reference }) => {
          if (reference === 'gone')
            throw Object.assign(new Error('not found'), { status: 404 });
          return { bytesBase64: 'not base64!', mimeType: 'image/jpeg' };
        },
      },
      { assertActive: () => {} },
    );
    expect(await reader.readAsset('bad')).toBeNull();
    expect(await reader.readAsset('gone')).toBeNull();
  });

  it('decodes base64 asset bytes', async () => {
    const reader = new HostedPagePreviewRepository(
      {
        list: async () => [],
        readAsset: async () => ({ bytesBase64: '/9j/2Q==', mimeType: 'image/jpeg' }),
      },
      { assertActive: () => {} },
    );
    expect(await reader.readAsset('ref')).toEqual({
      bytes: new Uint8Array([255, 216, 255, 217]),
      mimeType: 'image/jpeg',
    });
  });

  it('refuses to answer once its session retired', async () => {
    let active = true;
    const server = fakeServer();
    const reader = new HostedPagePreviewRepository(server.client, {
      assertActive: () => {
        if (!active) throw new Error('retired');
      },
    });
    active = false;
    await expect(reader.list(id)).rejects.toThrow('retired');
    expect(server.client.list).not.toHaveBeenCalled();
  });
});
