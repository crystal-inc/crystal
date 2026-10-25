import type { CanvasAnimationSnapshotInstance } from './types';
import * as L from '../generated/deltaLayoutV2';
export function measureAnimationInstances(
  instances: readonly CanvasAnimationSnapshotInstance[],
): number {
  if (instances.length > L.ANIMATION_MAX_INSTANCES)
    throw new Error('Too many animation instances');
  return instances.reduce((n, i) => {
    if (i.tints.length > L.ANIMATION_MAX_TINTS)
      throw new Error('Too many animation tints');
    return n + L.ANIMATION_INSTANCE_SIZE + i.tints.length * 4;
  }, 0);
}
export function encodeAnimationInstances(
  view: DataView,
  offset: number,
  instances: readonly CanvasAnimationSnapshotInstance[],
): number {
  measureAnimationInstances(instances);
  const ids = new Set<number>();
  for (const i of instances) {
    const u = (off: number, n: number) => {
      if (!Number.isInteger(n) || n < 0 || n > 0xffffffff)
        throw new Error('Invalid animation integer');
      view.setUint32(offset + off, n, true);
    };
    const f = (off: number, n: number) => {
      if (!Number.isFinite(Math.fround(n)))
        throw new Error('Invalid animation coordinate');
      view.setFloat32(offset + off, n, true);
    };
    if (!i.instanceId || !i.clipId || ids.has(i.instanceId) || i.elapsedMs < 0)
      throw new Error('Invalid animation identity or elapsed');
    ids.add(i.instanceId);
    u(L.ANIMATION_INSTANCE_OFFSET_ID, i.instanceId);
    u(L.ANIMATION_INSTANCE_OFFSET_GENERATION, i.generation);
    u(L.ANIMATION_INSTANCE_OFFSET_CLIP_ID, i.clipId);
    f(L.ANIMATION_INSTANCE_OFFSET_ELAPSED_MS, i.elapsedMs);
    const p = i.placement;
    u(
      L.ANIMATION_INSTANCE_OFFSET_FLAGS,
      (p.kind === 'screen' ? 1 : 0) |
        (i.reducedMotion ? 2 : 0) |
        (i.visibility === 'labels' ? 4 : 0),
    );
    if (
      p.kind === 'screen' &&
      (Math.fround(p.sizeCssPx[0]) <= 0 || Math.fround(p.sizeCssPx[1]) <= 0)
    )
      throw new Error('Invalid animation size');
    const values =
      p.kind === 'world'
        ? p.quad
        : [...p.worldAnchor, ...p.offsetCssPx, ...p.sizeCssPx, p.rotation, 0];
    values.forEach((n, index) =>
      f(
        index < 4
          ? L.ANIMATION_INSTANCE_OFFSET_PLACEMENT0 + index * 4
          : L.ANIMATION_INSTANCE_OFFSET_PLACEMENT1 + (index - 4) * 4,
        n,
      ),
    );
    u(L.ANIMATION_INSTANCE_OFFSET_TINT_COUNT, i.tints.length);
    offset += L.ANIMATION_INSTANCE_SIZE;
    for (const tint of i.tints) {
      u(0, tint);
      offset += 4;
    }
  }
  return offset;
}
