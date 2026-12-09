import type { NativeSceneSnapshotV4 } from '@repo/engine/serialization';

/**
 * The snapshot with every tiled use of an image that goes in smaller
 * (`scaled`: the scene's width over the image's own, by key) given a tile
 * scale that keeps its period: render-core repeats a tile at the image's
 * native size times its `tileScale`. Every other fit maps the image by its
 * proportions alone, so only tiles change. Image fills, strokes and image
 * nodes are found wherever they sit, instance overrides included.
 */
export function keepTilePeriods(
  snapshot: NativeSceneSnapshotV4,
  scaled: ReadonlyMap<string, number>,
): NativeSceneSnapshotV4 {
  if (scaled.size === 0) return snapshot;
  const rescale = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rescale);
    if (value === null || typeof value !== 'object') return value;
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [field, child] of Object.entries(record))
      out[field] = rescale(child);
    const tiledKey =
      record.type === 'image' && record.scaleMode === 'tile'
        ? record.imageHash
        : typeof record.src === 'string' && record.fit === 'tile'
          ? record.src
          : undefined;
    const ratio =
      typeof tiledKey === 'string' ? scaled.get(tiledKey) : undefined;
    if (ratio !== undefined) {
      const tileScale =
        typeof record.tileScale === 'number' ? record.tileScale : 1;
      out.tileScale = tileScale / ratio;
    }
    return out;
  };
  return {
    ...snapshot,
    nodes: rescale(snapshot.nodes) as NativeSceneSnapshotV4['nodes'],
  };
}
