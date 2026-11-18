import { AssetRegistry } from '../../../../../renderer/src/render-core/channels/assetRegistry';
import { encodeAnimationClip } from '../../../../../renderer/src/render-core/animations/encodeAnimationClip';
import { describe, expect, it } from 'vitest';
import type {
  CanvasAnimationInstance,
  CanvasAnimationPort,
} from '@repo/renderer';
import {
  createAgentCanvasAnimations,
  agentCanvasAnimationCatalog,
  agentCanvasWorldPlacement,
  agentCanvasTintAlpha,
} from '@/features/agent/ui/agentCanvasAnimations';
import { canvasLabelGlyphCatalog } from '@/features/editor/ui/editor/components/canvasLabelGlyphs';

const quad = [
  { x: 1, y: 2 },
  { x: 21, y: 5 },
  { x: 18, y: 25 },
  { x: -2, y: 22 },
] as const;
function port() {
  const leases: {
    values: readonly CanvasAnimationInstance[];
    disposed: boolean;
  }[] = [];
  const value: CanvasAnimationPort = {
    acquire: () => {
      const lease = {
        values: [] as readonly CanvasAnimationInstance[],
        disposed: false,
      };
      leases.push(lease);
      return {
        set: (values) => {
          if (!lease.disposed) lease.values = values;
        },
        dispose: () => {
          lease.disposed = true;
          lease.values = [];
        },
      };
    },
  };
  return { value, leases };
}
describe('agent canvas animation lease', () => {
  it('loads every bundled mask through the shared registry on either host', async () => {
    const registry = new AssetRegistry();
    try {
      expect(agentCanvasAnimationCatalog.images.map(({ id }) => id)).toEqual([
        'read-mask',
        'look-mask',
        'review-mask',
        'photo-loading-gradient',
      ]);
      for (const image of agentCanvasAnimationCatalog.images) {
        await registry.ensureLoaded(image.src);
        const bytes = registry.get(image.src);
        expect(bytes, `bundled mask ${image.id} is unavailable`).toBeDefined();
        if (!bytes) throw new Error(`Missing bundled mask ${image.id}`);
        expect([...bytes.subarray(0, 8)]).toEqual([
          137, 80, 78, 71, 13, 10, 26, 10,
        ]);
        const png = new DataView(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength,
        );
        expect(png.getUint32(16)).toBe(image.width);
        expect(png.getUint32(20)).toBe(image.height);
      }
    } finally {
      registry.dispose();
    }
  });
  it('encodes every bundled clip through the shared renderer protocol', () => {
    for (const clip of agentCanvasAnimationCatalog.clips) {
      expect(() =>
        encodeAnimationClip(clip, (id) => ({
          ...agentCanvasAnimationCatalog.images.find(
            (image) => image.id === id,
          )!,
          assetId: 1,
        })),
      ).not.toThrow();
    }
  });
  it('encodes the editor label controls as screen-space vectors through the renderer', () => {
    for (const clip of canvasLabelGlyphCatalog.clips) {
      expect(clip.space).toBe('screen');
      expect(
        encodeAnimationClip(clip, () => {
          throw new Error('Label controls require no images');
        }).byteLength,
      ).toBeGreaterThan(0);
    }
  });
  it('replaces the renderer lease while catching up independent stable instance clocks', () => {
    const a = port();
    const b = port();
    let current = a.value;
    let now = 100;
    const owner = createAgentCanvasAnimations(
      () => current,
      () => now,
    );
    const instance: CanvasAnimationInstance = {
      id: 'read:node',
      generation: 1,
      clipId: 'read',
      elapsedMs: 0,
      placement: agentCanvasWorldPlacement(quad),
      tints: [0x112233ff],
      reducedMotion: false,
    };
    owner.set([instance]);
    now = 350;
    current = b.value;
    owner.rebind();
    expect(a.leases[0]?.disposed).toBe(true);
    expect(b.leases[0]?.values[0]).toMatchObject({
      id: 'read:node',
      generation: 1,
      elapsedMs: 250,
    });
    owner.dispose();
    owner.rebind();
    owner.set([instance]);
    expect(b.leases).toHaveLength(1);
    expect(b.leases[0]?.disposed).toBe(true);
  });
  it('preserves phase across geometry, tint and reduced-motion updates and replaces stopped instances', () => {
    const a = port();
    let now = 0;
    const owner = createAgentCanvasAnimations(
      () => a.value,
      () => now,
    );
    const instance: CanvasAnimationInstance = {
      id: 'loader',
      generation: 1,
      clipId: 'loader',
      elapsedMs: 0,
      placement: {
        kind: 'screen',
        worldAnchor: [1, 2],
        offsetCssPx: [0, -19],
        sizeCssPx: [8, 8],
        rotation: 0.3,
      },
      tints: [0x112233ff],
      reducedMotion: false,
    };
    owner.set([instance]);
    now = 400;
    owner.set([{ ...instance, tints: [0x44556680], reducedMotion: true }]);
    expect(a.leases).toHaveLength(1);
    expect(a.leases[0]?.values[0]).toMatchObject({
      id: 'loader',
      generation: 1,
      elapsedMs: 400,
      reducedMotion: true,
      tints: [0x44556680],
    });
    owner.rebind(true);
    expect(a.leases).toHaveLength(2);
    expect(a.leases[0]?.disposed).toBe(true);
    expect(a.leases[1]?.values[0]).toMatchObject({ elapsedMs: 400 });
    owner.set([]);
    expect(a.leases[1]?.values).toEqual([]);
    owner.dispose();
  });
  it('retains source outline geometry and static reduced feedback with packed alpha', () => {
    const outline = agentCanvasAnimationCatalog.clips.find(
      (clip) => clip.id === 'outline',
    )!;
    expect(() =>
      encodeAnimationClip(outline, () => {
        throw new Error('static outlines own no images');
      }),
    ).not.toThrow();
    expect(outline.primitives[0]).toMatchObject({
      kind: 'stroke',
      widthCssPx: 1,
    });
    expect(outline.reducedMotion.primitives).toEqual(outline.primitives);
    expect(agentCanvasTintAlpha(0x12345680, 0.5)).toBe(0x12345640);
    expect(agentCanvasWorldPlacement(quad)).toEqual({
      kind: 'world',
      quad: [1, 2, 21, 5, 18, 25, -2, 22],
    });
    expect(agentCanvasAnimationCatalog.clips.map((clip) => clip.id)).toEqual(
      expect.arrayContaining([
        'loader',
        'breathe',
        'read',
        'look',
        'review',
        'outline',
      ]),
    );
  });
});
