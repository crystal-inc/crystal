import { devTrace } from '@repo/shared';
import type { FlatChromeState, FlatSceneReveal } from './encodeChrome';
import * as L from '../generated/deltaLayoutV2';
import { MAX_FRAME_GROWTH_TRACKS } from '../animations/types';

type GrowthRow = FlatSceneReveal & {
  readonly heightTransition: NonNullable<FlatSceneReveal['heightTransition']>;
};

/** The tracks a frame carries: one per node, at most the decoder's limit, in
 * order. Size and write both read it, so the header always matches the body. */
function admittedTracks(state: FlatChromeState): {
  readonly rows: readonly GrowthRow[];
  readonly dropped: number;
} {
  const rows: GrowthRow[] = [];
  const nodes = new Set<number>();
  let dropped = 0;
  for (const row of state.sceneReveals ?? []) {
    if (!row.heightTransition) continue;
    if (nodes.has(row.id) || rows.length >= MAX_FRAME_GROWTH_TRACKS) {
      dropped++;
      continue;
    }
    nodes.add(row.id);
    rows.push(row as GrowthRow);
  }
  return { rows, dropped };
}

export function frameGrowthSize(state: FlatChromeState): number {
  let bytes =
    admittedTracks(state).rows.length * L.ANIMATION_FRAME_GROWTH_TRACK_SIZE;
  for (const item of state.animations ?? [])
    if (item.growthWireId !== undefined)
      bytes += L.ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE;
  return bytes ? bytes + L.ANIMATION_FRAME_GROWTH_HEADER_SIZE : 0;
}

export function writeFrameGrowth(
  view: DataView,
  offset: number,
  state: FlatChromeState,
): number {
  const header = offset;
  offset += L.ANIMATION_FRAME_GROWTH_HEADER_SIZE;
  let links = 0;
  const { rows, dropped } = admittedTracks(state);
  // Past the limit a frame still paints: the extra frames grow without a track.
  if (dropped > 0)
    devTrace('canvas-output.frame-growth-clamped', () => ({
      admitted: rows.length,
      dropped,
      limit: MAX_FRAME_GROWTH_TRACKS,
    }));
  for (const row of rows) {
    const t = row.heightTransition;
    if (
      !Number.isSafeInteger(t.generation) ||
      t.generation < 1 ||
      t.generation > 0xffffffff ||
      ![t.fromHeight, t.toHeight, t.durationMs, t.elapsedMs].every(
        Number.isFinite,
      ) ||
      t.fromHeight < 0 ||
      t.toHeight <= 0 ||
      t.durationMs <= 0 ||
      t.elapsedMs < 0
    )
      throw new Error('Invalid frame growth track');
    if (
      t.previousGeneration !== undefined &&
      (!Number.isInteger(t.previousGeneration) ||
        t.previousGeneration <= 0 ||
        t.previousGeneration > 0xffffffff ||
        t.previousGeneration === t.generation)
    )
      throw new Error('Invalid previous frame growth generation');
    view.setUint32(
      offset + L.ANIMATION_FRAME_GROWTH_TRACK_OFFSET_PREVIOUS_GENERATION,
      t.previousGeneration ?? 0,
      true,
    );
    view.setUint32(
      offset + L.ANIMATION_FRAME_GROWTH_TRACK_OFFSET_NODE_ID,
      row.id,
      true,
    );
    view.setUint32(
      offset + L.ANIMATION_FRAME_GROWTH_TRACK_OFFSET_GENERATION,
      t.generation,
      true,
    );
    view.setFloat64(
      offset + L.ANIMATION_FRAME_GROWTH_TRACK_OFFSET_FROM_HEIGHT,
      t.fromHeight,
      true,
    );
    view.setFloat64(
      offset + L.ANIMATION_FRAME_GROWTH_TRACK_OFFSET_TO_HEIGHT,
      t.toHeight,
      true,
    );
    view.setFloat64(
      offset + L.ANIMATION_FRAME_GROWTH_TRACK_OFFSET_DURATION_MS,
      t.durationMs,
      true,
    );
    view.setFloat64(
      offset + L.ANIMATION_FRAME_GROWTH_TRACK_OFFSET_ELAPSED_MS,
      t.elapsedMs,
      true,
    );
    offset += L.ANIMATION_FRAME_GROWTH_TRACK_SIZE;
  }
  for (const item of state.animations ?? []) {
    const node = item.growthWireId;
    if (node === undefined) continue;
    if (item.placement.kind !== 'world' || item.placementTransition)
      throw new Error('Frame growth requires a canonical world quad');
    view.setUint32(
      offset + L.ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_INSTANCE_ID,
      item.instanceId,
      true,
    );
    view.setUint32(
      offset + L.ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_NODE_ID,
      node,
      true,
    );
    // Keep the JS corners until after interpolation, including rotated fractional quads.
    item.placement.quad.forEach((n, i) =>
      view.setFloat64(
        offset + L.ANIMATION_FRAME_GROWTH_PLACEMENT_OFFSET_QUAD + i * 8,
        n,
        true,
      ),
    );
    offset += L.ANIMATION_FRAME_GROWTH_PLACEMENT_SIZE;
    links++;
  }
  view.setUint16(
    header + L.ANIMATION_FRAME_GROWTH_HEADER_OFFSET_TRACKS,
    rows.length,
    true,
  );
  view.setUint16(
    header + L.ANIMATION_FRAME_GROWTH_HEADER_OFFSET_PLACEMENTS,
    links,
    true,
  );
  return offset;
}
