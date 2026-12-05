import type {
  CanvasAnimationInstance,
  CanvasAnimationSnapshotInstance,
} from './types';
import * as L from '../generated/deltaLayoutV2';
type InstanceTracks = Pick<
  CanvasAnimationInstance,
  'placement' | 'placementTransition' | 'tintFade'
>;

function validTrackTime(track: {
  startMs: number;
  durationMs: number;
}): boolean {
  return (
    Number.isFinite(Math.fround(track.startMs)) &&
    track.startMs >= 0 &&
    Number.isFinite(Math.fround(track.durationMs)) &&
    Math.fround(track.durationMs) > 0
  );
}

export function validateAnimationInstanceTracks(
  instance: InstanceTracks,
): void {
  const { placementTransition: movement, tintFade: fade } = instance;
  if (
    movement &&
    (instance.placement.kind !== 'world' ||
      !validTrackTime(movement) ||
      movement.from.length !== 8 ||
      Array.from(movement.from).some((n) => !Number.isFinite(Math.fround(n))))
  )
    throw new Error('Invalid animation placement transition');
  if (
    fade &&
    (!validTrackTime(fade) ||
      !(fade.opacity >= 0 && fade.opacity <= 1) ||
      (fade.easing !== 'linear' && fade.easing !== 'ease-out-cubic'))
  )
    throw new Error('Invalid animation tint fade');
}

export function measureAnimationInstances(
  instances: readonly CanvasAnimationSnapshotInstance[],
): number {
  if (instances.length > L.ANIMATION_MAX_INSTANCES)
    throw new Error('Too many animation instances');
  return instances.reduce((n, i) => {
    if (i.tints.length > L.ANIMATION_MAX_TINTS)
      throw new Error('Too many animation tints');
    return (
      n +
      L.ANIMATION_INSTANCE_SIZE +
      i.tints.length * 4 +
      (i.placementTransition ? L.ANIMATION_PLACEMENT_TRANSITION_SIZE : 0) +
      (i.tintFade ? L.ANIMATION_TINT_FADE_SIZE : 0) +
      (i.followWireId !== undefined ? L.ANIMATION_FOLLOW_NODE_SIZE : 0)
    );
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
    validateAnimationInstanceTracks(i);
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
      (p.kind === 'screen' ? L.ANIMATION_INSTANCE_FLAG_SCREEN : 0) |
        (i.reducedMotion ? L.ANIMATION_INSTANCE_FLAG_REDUCED_MOTION : 0) |
        (i.visibility === 'labels' ? L.ANIMATION_INSTANCE_FLAG_LABELS : 0) |
        (i.placementTransition
          ? L.ANIMATION_INSTANCE_FLAG_PLACEMENT_TRANSITION
          : 0) |
        (i.tintFade ? L.ANIMATION_INSTANCE_FLAG_TINT_FADE : 0) |
        (i.followWireId !== undefined
          ? L.ANIMATION_INSTANCE_FLAG_FOLLOW_NODE
          : 0),
    );
    if (i.followWireId !== undefined && p.kind !== 'world')
      throw new Error('Invalid animation follow: requires a world quad');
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
    if (i.placementTransition) {
      const track = i.placementTransition;
      f(L.ANIMATION_PLACEMENT_TRANSITION_OFFSET_START_MS, track.startMs);
      f(L.ANIMATION_PLACEMENT_TRANSITION_OFFSET_DURATION_MS, track.durationMs);
      track.from.forEach((n, index) =>
        f(L.ANIMATION_PLACEMENT_TRANSITION_OFFSET_FROM0 + index * 4, n),
      );
      offset += L.ANIMATION_PLACEMENT_TRANSITION_SIZE;
    }
    if (i.tintFade) {
      const fade = i.tintFade;
      f(L.ANIMATION_TINT_FADE_OFFSET_START_MS, fade.startMs);
      f(L.ANIMATION_TINT_FADE_OFFSET_DURATION_MS, fade.durationMs);
      f(L.ANIMATION_TINT_FADE_OFFSET_OPACITY, fade.opacity);
      u(
        L.ANIMATION_TINT_FADE_OFFSET_EASING,
        fade.easing === 'linear'
          ? L.ANIMATION_EASING_LINEAR
          : L.ANIMATION_EASING_EASE_OUT_CUBIC,
      );
      offset += L.ANIMATION_TINT_FADE_SIZE;
    }
    if (i.followWireId !== undefined) {
      u(L.ANIMATION_FOLLOW_NODE_OFFSET_NODE_ID, i.followWireId);
      offset += L.ANIMATION_FOLLOW_NODE_SIZE;
    }
  }
  return offset;
}
