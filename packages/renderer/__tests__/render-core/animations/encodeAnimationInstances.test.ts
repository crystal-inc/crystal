import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  encodeAnimationInstances,
  measureAnimationInstances,
} from '../../../src/render-core/animations/encodeAnimationInstances';
import type { CanvasAnimationSnapshotInstance } from '../../../src/render-core/animations/types';

const tracked: CanvasAnimationSnapshotInstance = {
  id: 'moving',
  instanceId: 7,
  generation: 3,
  clipId: 2,
  elapsedMs: 23,
  reducedMotion: false,
  placement: { kind: 'world', quad: [10, 0, 20, 0, 20, 10, 10, 10] },
  tints: [0xffee0080, 0x556677ff],
  placementTransition: {
    startMs: 5,
    durationMs: 200,
    from: [0, 0, 10, 0, 10, 10, 0, 10],
  },
  tintFade: {
    startMs: 18,
    durationMs: 120,
    opacity: 0.75,
    easing: 'ease-out-cubic',
  },
};

function encode(instances: readonly CanvasAnimationSnapshotInstance[]) {
  const view = new DataView(
    new ArrayBuffer(measureAnimationInstances(instances)),
  );
  expect(encodeAnimationInstances(view, 0, instances)).toBe(view.byteLength);
  return new Uint8Array(view.buffer);
}

it('matches the Rust fixture with both optional tracks followed by a legacy record', () => {
  const plain = {
    ...tracked,
    id: 'plain',
    instanceId: 8,
    tints: [0x123456ff],
    placementTransition: undefined,
    tintFade: undefined,
  };
  const fixture = readFileSync(
    '../render-core/tests/fixtures/animations/instance-transitions.bin',
  );
  expect([...encode([tracked, plain])]).toEqual([...fixture]);
  expect([...encode([plain])]).toEqual([...fixture.subarray(120)]);
});

it('matches the Rust fixture for a followed node followed by a plain record', () => {
  const base = {
    ...tracked,
    generation: 1,
    elapsedMs: 4,
    placementTransition: undefined,
    tintFade: undefined,
  };
  const followed = {
    ...base,
    id: 'followed',
    instanceId: 9,
    tints: [0x123456ff],
    followWireId: 42,
  };
  const plain = {
    ...base,
    id: 'plain',
    instanceId: 10,
    elapsedMs: 0,
    tints: [],
  };
  const fixture = readFileSync(
    '../render-core/tests/fixtures/animations/instance-follow.bin',
  );
  expect([...encode([followed, plain])]).toEqual([...fixture]);
  expect(() =>
    encode([
      {
        ...followed,
        placement: {
          kind: 'screen',
          worldAnchor: [0, 0],
          offsetCssPx: [0, 0],
          sizeCssPx: [10, 10],
          rotation: 0,
        },
      },
    ]),
  ).toThrow(/Invalid animation follow/);
});

it('rejects tracks that the decoder cannot sample', () => {
  const move = tracked.placementTransition!;
  const fade = tracked.tintFade!;
  const invalid: Partial<CanvasAnimationSnapshotInstance>[] = [
    {
      placement: {
        kind: 'screen',
        worldAnchor: [0, 0],
        offsetCssPx: [0, 0],
        sizeCssPx: [10, 10],
        rotation: 0,
      },
    },
    { placementTransition: { ...move, durationMs: 1e-50 } },
    { placementTransition: { ...move, from: [0, 0, 1, 0, 1, 1, 0, Infinity] } },
    { tintFade: { ...fade, startMs: -1 } },
    { tintFade: { ...fade, durationMs: NaN } },
    { tintFade: { ...fade, opacity: 1.01 } },
  ];
  for (const patch of invalid)
    expect(() => encode([{ ...tracked, ...patch }])).toThrow(
      /Invalid animation/,
    );
});
