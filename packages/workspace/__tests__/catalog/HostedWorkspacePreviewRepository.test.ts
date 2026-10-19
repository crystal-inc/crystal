import { describe, expect, it, vi } from 'vitest';
import * as catalog from '../../src/catalog';
import type { WorkspacePreviewManifest as WireManifest } from '@repo/api-contracts';
import type { WorkspaceId } from '../../src/catalog';

const id = 'workspace' as WorkspaceId;
const manifest: WireManifest = {
  workspaceId: id,
  preset: 'workspace-card-v1' as const,
  rendererVersion: '4:light',
  width: 960,
  height: 600,
  targetRevision: 'revision',
  renderedRevision: 'revision',
  firstPageId: 'page',
  reference: 'opaque-reference',
  status: 'fresh' as const,
  generatedAt: 100,
  lastFailureAt: null,
  lease: null,
};
const lease = {
  id: 'lease',
  workspaceId: id,
  sourceRevision: 'revision',
  firstPageId: 'page',
  expiresAt: 1000,
};
function transport() {
  return {
    getManifest: vi.fn(async () => manifest),
    getManifests: vi.fn(async ({ workspaceIds }: { workspaceIds: string[] }) =>
      workspaceIds.map((value) => (value === id ? manifest : null)),
    ),
    readAsset: vi.fn(async () => ({
      bytesBase64: '/9j/2Q==',
      mimeType: 'image/jpeg' as const,
    })),
    markStale: vi.fn(async () => manifest),
    beginGeneration: vi.fn(async () => lease),
    commitGeneration: vi.fn(async () => manifest),
    failGeneration: vi.fn(async () => manifest),
  };
}
describe('HostedWorkspacePreviewRepository', () => {
  it('adapts authorized positional manifests and JPEG bytes through the strict preview transport', async () => {
    expect(catalog.HostedWorkspacePreviewRepository).toBeTypeOf('function');
    const rpc = transport();
    const previews = new catalog.HostedWorkspacePreviewRepository({
      client: rpc,
    });
    expect(
      await previews.getManifests([id, 'missing' as WorkspaceId, id], 20),
    ).toEqual([manifest, null, manifest]);
    expect(await previews.readAsset('opaque-reference')).toEqual({
      bytes: new Uint8Array([255, 216, 255, 217]),
      mimeType: 'image/jpeg',
    });
    expect(
      await previews.commitGeneration({
        lease,
        asset: {
          bytes: new Uint8Array([255, 216, 255, 217]),
          mimeType: 'image/jpeg',
        },
        at: 30,
      }),
    ).toEqual(manifest);
    expect(rpc.commitGeneration).toHaveBeenCalledWith({
      lease,
      asset: { bytesBase64: '/9j/2Q==', mimeType: 'image/jpeg' },
      at: 30,
    });
  });
  it('maps an authorized transport not-found result to an absent image', async () => {
    const rpc = transport();
    rpc.readAsset.mockRejectedValue({ status: 404, code: 'NOT_FOUND' });
    const previews = new catalog.HostedWorkspacePreviewRepository({
      client: rpc,
    });
    expect(await previews.readAsset('unknown')).toBeNull();
  });
  it('splits large reads into strict batches while preserving order and absent positions', async () => {
    const rpc = transport(),
      previews = new catalog.HostedWorkspacePreviewRepository({ client: rpc });
    const ids = Array.from({ length: 205 }, (_, index) =>
      index % 2 ? ('missing' as WorkspaceId) : id,
    );
    expect(await previews.getManifests(ids, 0)).toEqual(
      ids.map((value) => (value === id ? manifest : null)),
    );
    expect(
      rpc.getManifests.mock.calls.map(([input]) => input.workspaceIds.length),
    ).toEqual([100, 100, 5]);
  });
  it('rejects an in-flight result after its account scope becomes inactive', async () => {
    const rpc = transport();
    let active = true;
    rpc.getManifests.mockImplementation(async () => {
      active = false;
      return [manifest];
    });
    const previews = new catalog.HostedWorkspacePreviewRepository({
      client: rpc,
      assertActive: () => {
        if (!active) throw new Error('Inactive account');
      },
    });
    await expect(previews.getManifests([id], 0)).rejects.toThrow(
      'Inactive account',
    );
  });
  it('rejects a foreign workspace response and exposes stale or failed state without fabricating an asset', async () => {
    const rpc = transport(),
      previews = new catalog.HostedWorkspacePreviewRepository({ client: rpc });
    await expect(
      previews.getManifest('foreign' as WorkspaceId, 0),
    ).rejects.toThrow('Preview workspace mismatch');
    rpc.getManifest.mockResolvedValue({
      ...manifest,
      status: 'failed',
      reference: null,
    });
    expect(await previews.getManifest(id, 0)).toMatchObject({
      status: 'failed',
      reference: null,
    });
  });
});
