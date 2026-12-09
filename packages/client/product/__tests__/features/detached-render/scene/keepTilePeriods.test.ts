import { expect, it } from 'vitest';
import type { NativeSceneSnapshotV4 } from '@repo/engine/serialization';
import { keepTilePeriods } from '@/features/detached-render/scene/keepTilePeriods';

const paint = (imageHash: string, scaleMode: string, tileScale?: number) => ({
  type: 'image',
  imageHash,
  scaleMode,
  ...(tileScale !== undefined ? { tileScale } : {}),
});

it('gives every tiled use of a smaller image the tile scale that keeps its period', () => {
  const snapshot = {
    schemaVersion: 4,
    rootIds: ['a'],
    nodes: [
      {
        id: 'a',
        type: 'rectangle',
        name: 'A',
        parentId: null,
        components: {
          fills: {
            fills: [
              { paint: paint('small', 'tile', 2), opacity: 1, visible: true },
              { paint: paint('small', 'fill'), opacity: 1, visible: true },
              { paint: paint('kept', 'tile', 2), opacity: 1, visible: true },
            ],
          },
          strokes: { strokes: [{ paint: paint('small', 'tile') }] },
        },
      },
      {
        id: 'b',
        type: 'image',
        name: 'B',
        parentId: 'a',
        components: { image: { src: 'small', fit: 'tile' } },
      },
    ],
  } as unknown as NativeSceneSnapshotV4;

  const kept = keepTilePeriods(snapshot, new Map([['small', 0.25]]));
  const [a, b] = kept.nodes as unknown as {
    components: Record<
      string,
      Record<string, { paint: { tileScale?: number } }[]> & {
        image: { tileScale?: number };
      }
    >;
  }[];
  const fills = a!.components.fills!.fills!;
  expect(fills.map((fill) => fill.paint.tileScale)).toEqual([8, undefined, 2]);
  expect(a!.components.strokes!.strokes![0]!.paint.tileScale).toBe(4);
  expect(b!.components.image.tileScale).toBe(4);
  // Nothing scaled, nothing changed.
  expect(keepTilePeriods(snapshot, new Map())).toBe(snapshot);
});
