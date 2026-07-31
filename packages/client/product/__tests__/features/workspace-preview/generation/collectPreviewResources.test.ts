import { describe, expect, it, vi } from 'vitest';
import { collectPreviewResources } from '@/features/workspace-preview/generation/collectPreviewResources';

describe('collectPreviewResources', () => {
  it('collects first-page image bytes and exact tuple-addressable font resources from the clone', async () => {
    const result = await collectPreviewResources(
      {
        getImage: (id: string) => (id === 'image-1' ? new Uint8Array([1, 2, 3]) : null),
        getFonts: () => [{
          id: 'font-1', family: 'Inter', weight: 400, italic: false, bytes: new Uint8Array([4, 5, 6]),
        }],
      },
      {
        sceneGraph: {
          getAllNodes: () => new Map([['image', {
            components: {
              image: { src: 'image-1' },
              fills: { fills: [{ paint: { type: 'image', imageHash: 'image-1' } }] },
            },
          }]]),
        },
      } as never,
      [{ family: 'Inter', weight: 400, italic: false }],
    );

    expect(result.images).toEqual([{ src: 'image-1', bytes: new Uint8Array([1, 2, 3]) }]);
    expect(result.fonts).toEqual([{
      family: 'Inter', weight: 400, italic: false, bytes: new Uint8Array([4, 5, 6]),
    }]);
  });

  it('rejects a required image that is absent from the immutable clone', async () => {
    await expect(collectPreviewResources(
      { getImage: () => null, getFonts: () => [] },
      { sceneGraph: { getAllNodes: () => new Map([['image', { components: { image: { src: 'missing' } } }]]) } } as never,
      [],
    )).rejects.toThrow('missing image "missing"');
  });

  it('uses a locally cached exact font only when the clone lacks that tuple', async () => {
    const result = await collectPreviewResources(
      { getImage: () => null, getFonts: () => [] },
      { sceneGraph: { getAllNodes: () => new Map() } } as never,
      [{ family: 'Inter', weight: 700, italic: true }],
      [{ family: 'Inter', weight: 700, italic: true, buffer: new Uint8Array([7, 8]).buffer }],
    );

    expect(result.fonts).toEqual([{
      family: 'Inter', weight: 700, italic: true, bytes: new Uint8Array([7, 8]),
    }]);
  });

  it('loads an absent optional tuple through the editor loader then re-reads its registered bytes', async () => {
    const registered = new Uint8Array([9, 10]);
    const loader = { ensureFontLoaded: vi.fn(async () => {}) };
    const result = await collectPreviewResources(
      { getImage: () => null, getFonts: () => [] },
      { sceneGraph: { getAllNodes: () => new Map() } } as never,
      [{ family: 'Roboto', weight: 400, italic: false }],
      [],
      () => loader,
      () => [{ family: 'Roboto', weight: 400, italic: false, buffer: registered.buffer }],
    );
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Roboto', 400, false);
    expect(result.fonts).toEqual([{ family: 'Roboto', weight: 400, italic: false, bytes: registered }]);
  });

  it('keeps a preview valid when the optional editor-loader fallback is offline', async () => {
    const loader = { ensureFontLoaded: vi.fn(async () => { throw new Error('offline'); }) };
    await expect(collectPreviewResources(
      { getImage: () => null, getFonts: () => [] },
      { sceneGraph: { getAllNodes: () => new Map() } } as never,
      [{ family: 'Roboto', weight: 400, italic: false }],
      [],
      () => loader,
      () => [],
    )).resolves.toEqual({ images: [], fonts: [] });
    expect(loader.ensureFontLoaded).toHaveBeenCalledWith('Roboto', 400, false);
  });
});
