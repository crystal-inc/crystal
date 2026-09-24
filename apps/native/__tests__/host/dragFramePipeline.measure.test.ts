import { performance } from 'node:perf_hooks';

import type {
  GesturePresence,
  NodeComponentOverride,
} from '@repo/renderer/core/PresenceProvider';
import {
  createPresenceModifierBridge,
  type BaseLocalBox,
  type ModifierSink,
} from '@repo/renderer/render-core/preview/PresenceModifierBridge';
import { describe, expect, it } from 'vitest';

import { NativeInvokeQueue } from '../../src/host/render-core/NativeInvokeQueue';
import {
  encodeFrame,
  FRAME_RECORD,
  idF32Body,
  mergeStateFrameCommits,
  type NativeFrameRecord,
} from '../../src/host/render-core/nativeFrameCodec';

const ENABLED = process.env.CRYSTAL_MEASURE_DRAG_PIPELINE === '1';
const FRAME_COUNT = 30;
const COUNTS = [100, 1_000, 10_000] as const;
const RESULT_PREFIX = 'DRAG_FRAME_PIPELINE_RESULT ';

interface Distribution {
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
  readonly mean: number;
}

function distribution(values: readonly number[]): Distribution {
  const sorted = [...values].sort((left, right) => left - right);
  const percentile = (value: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * value))] ?? 0;
  return {
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: sorted.at(-1) ?? 0,
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
  };
}

function timed<T>(run: () => T): { readonly value: T; readonly ms: number } {
  const startedAt = performance.now();
  const value = run();
  return { value, ms: performance.now() - startedAt };
}

function createFixture(count: number) {
  const ids = Array.from({ length: count }, (_, index) => `node-${index + 1}`);
  const internedIds = new Map(ids.map((id, index) => [id, index + 1]));
  const bases = new Map(
    ids.map((id, index) => [
      id,
      {
        x: 10 + index * 2,
        y: 20 + index * 2,
        width: 100,
        height: 80,
        rotation: 0,
        skew: 0,
        flipHorizontal: false,
      } satisfies BaseLocalBox,
    ]),
  );
  return { ids, internedIds, bases };
}

function buildPresence(ids: readonly string[], frame: number): GesturePresence {
  const overrides = new Map<string, NodeComponentOverride>();
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index]!;
    overrides.set(id, {
      transform: {
        x: 10 + index * 2 + frame,
        y: 20 + index * 2 + frame,
        width: 100,
        height: 80,
        rotation: 0,
        skew: 0,
        flipHorizontal: false,
      },
    });
  }
  return { gestureId: 'measure-drag', kind: 'drag', nodeIds: ids, overrides };
}

class RecordingSink implements ModifierSink {
  records: NativeFrameRecord[] = [];

  beginFrame(): void {
    this.records = [];
  }

  setModifier(internedId: number, tx: number, ty: number): void {
    this.records.push({
      tag: FRAME_RECORD.SET_MODIFIER,
      body: idF32Body(internedId, [tx, ty]),
    });
  }

  setModifierGroup(internedIds: Uint32Array, tx: number, ty: number): void {
    const body = new Uint8Array(12 + internedIds.byteLength);
    const view = new DataView(body.buffer);
    view.setUint32(0, internedIds.length, true);
    view.setFloat32(4, tx, true);
    view.setFloat32(8, ty, true);
    internedIds.forEach((id, index) =>
      view.setUint32(12 + index * 4, id, true),
    );
    this.records.push({ tag: FRAME_RECORD.SET_MODIFIER_GROUP, body });
  }

  updateModifierGroup(tx: number, ty: number): void {
    const body = new Uint8Array(8);
    const view = new DataView(body.buffer);
    view.setFloat32(0, tx, true);
    view.setFloat32(4, ty, true);
    this.records.push({ tag: FRAME_RECORD.UPDATE_MODIFIER_GROUP, body });
  }

  setModifierBox(
    internedId: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
    skew: number,
    flipHorizontal: boolean,
  ): void {
    this.records.push({
      tag: FRAME_RECORD.SET_MODIFIER_BOX,
      body: idF32Body(internedId, [
        x,
        y,
        w,
        h,
        rotation,
        skew,
        Number(flipHorizontal),
      ]),
    });
  }

  setModifierCorner(
    internedId: number,
    r0: number,
    r1: number,
    r2: number,
    r3: number,
  ): void {
    this.records.push({
      tag: FRAME_RECORD.SET_MODIFIER_CORNER,
      body: idF32Body(internedId, [r0, r1, r2, r3]),
    });
  }

  cleanModifiers(): void {
    this.records.push({
      tag: FRAME_RECORD.CLEAN_MODIFIERS,
      body: new Uint8Array(),
    });
  }
}

function measureProducer(count: number) {
  const { ids, internedIds, bases } = createFixture(count);
  const sink = new RecordingSink();
  const bridge = createPresenceModifierBridge(
    sink,
    (id) => internedIds.get(id),
    (id) => bases.get(id),
  );
  const buildMs: number[] = [];
  const bridgeAndEncodeMs: number[] = [];
  const frames: Uint8Array[] = [];

  for (let frame = 1; frame <= FRAME_COUNT; frame += 1) {
    const built = timed(() => buildPresence(ids, frame));
    buildMs.push(built.ms);
    sink.beginFrame();
    const encoded = timed(() => {
      bridge.apply(built.value);
      return encodeFrame(sink.records).bytes;
    });
    bridgeAndEncodeMs.push(encoded.ms);
    frames.push(encoded.value);
  }

  return {
    frames,
    build: distribution(buildMs),
    bridgeAndEncode: distribution(bridgeAndEncodeMs),
    bytesPerFrame: distribution(frames.map((frame) => frame.byteLength)),
  };
}

function measureStableMerge(frames: readonly Uint8Array[]): Distribution {
  let queued = frames[0]!;
  const times: number[] = [];
  for (const incoming of frames.slice(1)) {
    const merged = timed(() => mergeStateFrameCommits(queued, incoming));
    times.push(merged.ms);
    queued = merged.value;
  }
  return distribution(times);
}

async function measureQueue(frames: readonly Uint8Array[]) {
  const expected = frames.slice(1).reduce(mergeStateFrameCommits, frames[0]!);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const dispatched: Array<{ command: string; bytes: number }> = [];
  const queue = new NativeInvokeQueue(
    async (command, args) => {
      dispatched.push({
        command,
        bytes: args instanceof Uint8Array ? args.byteLength : 0,
      });
      if (command === 'barrier') await gate;
      return 0;
    },
    () => null,
    undefined,
    undefined,
    (_key, queued, incoming) =>
      mergeStateFrameCommits(queued as Uint8Array, incoming as Uint8Array),
  );

  void queue.invoke('barrier');
  const enqueue = timed(() =>
    frames.map((frame) =>
      queue.invoke('frame_commit', frame, 'frame_commit:state'),
    ),
  );
  expect(new Set(enqueue.value).size).toBe(1);
  expect(dispatched).toEqual([{ command: 'barrier', bytes: 0 }]);
  release();
  await Promise.all(enqueue.value);
  expect(dispatched).toEqual([
    { command: 'barrier', bytes: 0 },
    { command: 'frame_commit', bytes: expected.byteLength },
  ]);
  return {
    enqueueMs: enqueue.ms,
    producedFrames: frames.length,
    nativeInvocations: 1,
    supersededFrames: frames.length - 1,
  };
}

function measureConstantSizeTransport(): {
  readonly encode: Distribution;
  readonly bytesPerFrame: number;
} {
  const times: number[] = [];
  let bytesPerFrame = 0;
  for (let frame = 1; frame <= FRAME_COUNT; frame += 1) {
    const result = timed(() =>
      encodeFrame([
        {
          tag: FRAME_RECORD.SET_MODIFIER,
          body: idF32Body(1, [frame, frame]),
        },
      ]),
    );
    times.push(result.ms);
    bytesPerFrame = result.value.bytes.byteLength;
  }
  return { encode: distribution(times), bytesPerFrame };
}

describe.runIf(ENABLED)(
  'multi-selection drag frame pipeline measurement',
  () => {
    it('measures the actual current producer, state-frame merge, and queue', async () => {
      // Warm the transformed modules and JIT before retaining any observations.
      const warm = measureProducer(100);
      measureStableMerge(warm.frames);

      const constantSize = measureConstantSizeTransport();
      const observations = [];
      for (const count of COUNTS) {
        const producer = measureProducer(count);
        const merge = measureStableMerge(producer.frames);
        const queue = await measureQueue(producer.frames);
        observations.push({
          selectedElements: count,
          frames: FRAME_COUNT,
          current: {
            buildPresenceMs: producer.build,
            bridgeAndEncodeMs: producer.bridgeAndEncode,
            mergeMs: merge,
            bytesPerFrame: producer.bytesPerFrame,
            queue,
          },
          constantSizeTransportLowerBound: constantSize,
        });
      }

      const result = {
        schema: 'crystal.drag-frame-pipeline.v1',
        scope: [
          'presence snapshot construction',
          'presence-to-modifier bridge',
          'frame encoding',
          'queued state-frame compaction',
        ],
        exclusions: [
          'Yjs pointer-up transaction',
          'Rust modifier application',
          'tile invalidation and raster',
          'IPC copy and scheduling',
        ],
        observations,
      };
      console.log(`${RESULT_PREFIX}${JSON.stringify(result)}`);
      expect(observations).toHaveLength(COUNTS.length);
    }, 120_000);
  },
);
