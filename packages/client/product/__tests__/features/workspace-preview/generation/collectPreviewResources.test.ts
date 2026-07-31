import { describe, expect, it } from 'vitest';
import { collectPreviewResources } from '@/features/workspace-preview/generation/collectPreviewResources';

describe('collectPreviewResources', () => {
  it('collects first-page image bytes and exact tuple-addressable font resources from the clone', () => {
    const result = collectPreviewResources(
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

  it('rejects a required image that is absent from the immutable clone', () => {
    expect(() => collectPreviewResources(
      { getImage: () => null, getFonts: () => [] },
      { sceneGraph: { getAllNodes: () => new Map([['image', { components: { image: { src: 'missing' } } }]]) } } as never,
      [],
    )).toThrow('missing image "missing"');
  });

  it('uses a locally cached exact font only when the clone lacks that tuple', () => {
    const result = collectPreviewResources(
      { getImage: () => null, getFonts: () => [] },
      { sceneGraph: { getAllNodes: () => new Map() } } as never,
      [{ family: 'Inter', weight: 700, italic: true }],
      [{ family: 'Inter', weight: 700, italic: true, buffer: new Uint8Array([7, 8]).buffer }],
    );

    expect(result.fonts).toEqual([{
      family: 'Inter', weight: 700, italic: true, bytes: new Uint8Array([7, 8]),
    }]);
  });
});
