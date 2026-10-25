import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PagePreviewRecord, WorkspacePreviewAsset } from '@repo/workspace';
import { createPagePreviewUrls } from '@/features/editor/core/page-previews/pagePreviewUrls';

function record(pageId: string, fingerprint: string): PagePreviewRecord {
  return {
    workspaceId: 'w' as PagePreviewRecord['workspaceId'],
    pageId,
    preset: 'page-card-v1',
    fingerprint,
    reference: `${pageId}:${fingerprint}` as PagePreviewRecord['reference'],
    width: 720,
    height: 450,
    incomplete: false,
    renderedAt: 1,
  };
}

const asset: WorkspacePreviewAsset = {
  bytes: new Uint8Array([1]),
  mimeType: 'image/jpeg',
};

let created = 0;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
beforeEach(() => {
  created = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++created}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});

describe('createPagePreviewUrls', () => {
  it('answers null for a picture whose read fails, so the other pages still load', async () => {
    const readAsset = vi.fn(async (reference: string) => {
      if (reference.startsWith('broken')) throw new Error('read failed');
      return asset;
    });
    const urls = createPagePreviewUrls({ readAsset });
    const loaded = await Promise.all([
      urls.load(record('broken', 'one')),
      urls.load(record('a', 'one')),
    ]);
    expect(loaded).toEqual([null, 'blob:1']);
  });

  it('reads a picture once per fingerprint and revokes the one a new fingerprint replaces', async () => {
    const readAsset = vi.fn(async () => asset);
    const urls = createPagePreviewUrls({ readAsset });
    expect(await urls.load(record('a', 'one'))).toBe('blob:1');
    expect(await urls.load(record('a', 'one'))).toBe('blob:1');
    expect(readAsset).toHaveBeenCalledTimes(1);
    expect(await urls.load(record('a', 'two'))).toBe('blob:2');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  });

  it('never lets a slow older picture replace a newer one', async () => {
    let releaseOld!: (value: WorkspacePreviewAsset) => void;
    const readAsset = vi.fn((reference: string) =>
      reference.endsWith('old')
        ? new Promise<WorkspacePreviewAsset>(
            (resolve) => (releaseOld = resolve),
          )
        : Promise.resolve(asset),
    );
    const urls = createPagePreviewUrls({ readAsset });
    const old = urls.load(record('a', 'old'));
    expect(await urls.load(record('a', 'new'))).toBe('blob:1');
    releaseOld(asset);
    expect(await old).toBeNull();
    expect(created).toBe(1);
  });

  it('revokes pages it no longer retains and everything on dispose', async () => {
    const urls = createPagePreviewUrls({ readAsset: async () => asset });
    await urls.load(record('a', '1'));
    await urls.load(record('b', '1'));
    urls.retain(new Set(['b']));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1');
    urls.dispose();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:2');
  });

  it('publishes nothing for a read that finishes after dispose', async () => {
    let release!: (value: WorkspacePreviewAsset) => void;
    const urls = createPagePreviewUrls({
      readAsset: () =>
        new Promise<WorkspacePreviewAsset>((resolve) => (release = resolve)),
    });
    const pending = urls.load(record('a', '1'));
    urls.dispose();
    release(asset);
    expect(await pending).toBeNull();
    expect(created).toBe(0);
  });
});
