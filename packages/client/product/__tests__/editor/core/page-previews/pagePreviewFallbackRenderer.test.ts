import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceDocumentSnapshot } from '@repo/workspace';
import {
  createPagePreviewFallbackRenderer,
  type PagePreviewFallbackRendererDependencies,
} from '@/features/editor/core/page-previews/pagePreviewFallbackRenderer';

const SNAPSHOT = {
  workspaceId: 'w1',
  update: new Uint8Array(),
  revision: 'r1',
} as unknown as WorkspaceDocumentSnapshot;

function fakeClone() {
  return {
    getPages: () => [],
    componentIndex: undefined,
    destroy: vi.fn(async () => {}),
  };
}

function dependencies(clone = fakeClone()) {
  const createEphemeralFromSnapshot = vi.fn(async () => clone);
  const deps = {
    createCanvas: vi.fn(),
    loadRenderCore: vi.fn(),
    createEphemeralFromSnapshot,
    render: {},
  } as unknown as PagePreviewFallbackRendererDependencies;
  return { deps, clone, createEphemeralFromSnapshot };
}

describe('createPagePreviewFallbackRenderer', () => {
  it('rebuilds one copy per open, read-only, and destroys it on close', async () => {
    const { deps, clone, createEphemeralFromSnapshot } = dependencies();
    const renderer = createPagePreviewFallbackRenderer(deps);
    const read = vi.fn(async () => new Uint8Array([1]));
    const copy = await renderer.open(SNAPSHOT, read);
    expect(createEphemeralFromSnapshot).toHaveBeenCalledTimes(1);
    const [, options] = createEphemeralFromSnapshot.mock
      .calls[0] as unknown as [
      unknown,
      { imageStore: { load(key: string): unknown; put(): void } },
    ];
    await options.imageStore.load('k');
    expect(read).toHaveBeenCalledWith('k');
    expect(() => options.imageStore.put()).toThrow(/read-only/);
    await expect(
      copy.render({ pageId: 'missing', background: '#fff' }),
    ).rejects.toThrow(/no such page/);
    await copy.close();
    await copy.close();
    expect(clone.destroy).toHaveBeenCalledTimes(1);
    await expect(
      copy.render({ pageId: 'missing', background: '#fff' }),
    ).rejects.toThrow(/closed/);
    await renderer.destroy();
  });

  it('destroys the copies still open when it is destroyed', async () => {
    const { deps, clone } = dependencies();
    const renderer = createPagePreviewFallbackRenderer(deps);
    await renderer.open(SNAPSHOT, async () => null);
    await renderer.destroy();
    expect(clone.destroy).toHaveBeenCalledTimes(1);
    await expect(renderer.open(SNAPSHOT, async () => null)).rejects.toThrow(
      /destroyed/,
    );
  });
});
