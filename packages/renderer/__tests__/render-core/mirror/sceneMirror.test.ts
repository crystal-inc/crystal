import { describe, expect, it, vi } from 'vitest';
import {
  InputLatencyProbe,
  getInputLatencyProbeForHost,
  getInputLatencyHostPixelReadbackCapability,
  installInputLatencyProbe,
  registerInputLatencyHostPixelReadbackCapability,
  setInputLatencyHostPresentedFrameSupport,
} from '../../../src/render-core/latency';
import {
  recordSceneMirror,
  replaySceneMirror,
} from '../../../src/render-core/mirror/sceneMirror';
import {
  DELTA_MAGIC_BYTES,
  DELTA_V2_VERSION,
  HEADER_FLAGS,
  HEADER_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';

/** A delta with a real header and `payload` bytes after it. */
function delta(bulk: boolean, payload: number[]): ArrayBuffer {
  const bytes = new Uint8Array(HEADER_SIZE + payload.length);
  bytes.set(DELTA_MAGIC_BYTES, 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(4, DELTA_V2_VERSION, true);
  view.setUint32(6, payload.length, true);
  view.setUint16(10, bulk ? HEADER_FLAGS.BULK : 0, true);
  bytes.set(payload, HEADER_SIZE);
  return bytes.buffer;
}

function fakeHost(
  status: (buffer: ArrayBuffer) => number | Promise<number> = () => 0,
) {
  const calls: string[] = [];
  const host = {
    applyDeltas: vi.fn((buffer: ArrayBuffer) => {
      calls.push(
        `delta:${[...new Uint8Array(buffer).slice(HEADER_SIZE)].join(',')}`,
      );
      return status(buffer);
    }),
    registerFont: vi.fn((family: number, face: number) =>
      calls.push(`font:${family}:${face}`),
    ),
    registerAsset: vi.fn((id: number) => calls.push(`asset:${id}`)),
    registerAssetRgba: vi.fn((id: number) => calls.push(`rgba:${id}`)),
    setBackground: vi.fn((bg: number) => calls.push(`background:${bg}`)),
    setViewport: vi.fn(),
    render: vi.fn(() => 0),
  };
  return { host: host as unknown as RenderCoreHost & typeof host, calls };
}

describe('scene mirror', () => {
  it('preserves the asynchronous readback backend in a release E2E build', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_E2E', 'true');
    vi.resetModules();
    try {
      const latency =
        await import('../../../src/render-core/latency/activeInputLatencyProbe');
      const { recordSceneMirror } =
        await import('../../../src/render-core/mirror/sceneMirror');
      const { host } = fakeHost();
      latency.registerInputLatencyHostPixelReadbackCapability(host, 'async');
      const wrapped = recordSceneMirror(host, { maxBytes: 1024 }).host;
      expect(latency.getInputLatencyHostPixelReadbackCapability(wrapped)).toBe(
        'async',
      );
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('preserves live native probe ownership and capability lifetimes across recording wrappers', () => {
    const { host } = fakeHost();
    const oldCapability = registerInputLatencyHostPixelReadbackCapability(
      host,
      'async',
    );
    const first = recordSceneMirror(host, { maxBytes: 1024 }).host;
    const second = recordSceneMirror(first, { maxBytes: 1024 }).host;
    const canvas = document.createElement('canvas');
    const oldProbe = new InputLatencyProbe();
    const newProbe = new InputLatencyProbe();
    const offOld = installInputLatencyProbe(canvas, oldProbe, first);
    const offNew = installInputLatencyProbe(canvas, newProbe, second);
    offOld();
    expect(getInputLatencyProbeForHost(host)).toBe(newProbe);
    const newCapability = registerInputLatencyHostPixelReadbackCapability(
      first,
      'sync',
    );
    oldCapability();
    expect(getInputLatencyHostPixelReadbackCapability(second)).toBe('sync');
    setInputLatencyHostPresentedFrameSupport(host, true);
    newProbe.setEnabled(true);
    newProbe.markInput(
      { inputSeq: 1, sceneRevision: 1, viewportRevision: 1 },
      performance.now(),
      0,
      0,
      canvas,
    );
    expect(newProbe.claimLatestPendingIdentity()).toEqual({
      inputSeq: 1,
      sceneRevision: 1,
      viewportRevision: 1,
    });
    newProbe.setEnabled(false);
    offNew();
    newCapability();
    expect(getInputLatencyProbeForHost(host)).toBeNull();
  });

  it('replays into a fresh host the same picture the recorded host was given', async () => {
    const source = fakeHost();
    const recorder = recordSceneMirror(source.host, { maxBytes: 1 << 20 });
    const engineHost = recorder.host;
    engineHost.registerFont(3, 7, new Uint8Array([1, 2]), {
      weight: 400,
      italic: false,
    });
    engineHost.registerAssetRgba?.(9, new Uint8Array(16), 2, 2);
    engineHost.setBackground(0x222222, 0x333333, 1);
    engineHost.setViewport(-40, 25, 0.5, 800, 600, 2);
    engineHost.applyDeltas(delta(true, [1, 1]));
    engineHost.applyDeltas(delta(false, [2]));
    engineHost.applyDeltas(delta(false, [3]));
    // Calls the recorder does not care about still reach the host.
    expect(engineHost.render(0, 16)).toBe(0);

    const recording = recorder.snapshot();
    const target = fakeHost();
    expect(await replaySceneMirror(target.host, recording!)).toBe(0);
    expect(target.calls).toEqual([
      'font:3:7',
      'rgba:9',
      'background:2236962',
      'delta:1,1',
      'delta:2',
      'delta:3',
    ]);
  });

  it('reports another canvas colour as a change of the picture, and the same one not again', () => {
    const recorder = recordSceneMirror(fakeHost().host, { maxBytes: 1 << 20 });
    const changed = vi.fn();
    recorder.subscribe(changed);
    expect(recorder.background()).toBeNull();
    recorder.host.setBackground(0xffffff, 0xcccccc, 1);
    recorder.host.setBackground(0xffffff, 0xcccccc, 1);
    expect(changed).toHaveBeenCalledTimes(1);
    recorder.host.setBackground(0x222222, 0x333333, 1);
    expect(changed).toHaveBeenCalledTimes(2);
    // Known without a mirror to replay.
    expect(recorder.snapshot()).toBeNull();
    expect(recorder.background()).toEqual([0x222222, 0x333333, 1]);
  });

  it('starts over at every bulk, and has no mirror after a rejected delta until the next bulk', () => {
    let reject = false;
    const source = fakeHost(() => (reject ? -3 : 0));
    const recorder = recordSceneMirror(source.host, { maxBytes: 1 << 20 });
    expect(recorder.snapshot()).toBeNull();
    recorder.host.applyDeltas(delta(true, [1]));
    recorder.host.applyDeltas(delta(false, [2]));
    recorder.host.applyDeltas(delta(true, [5]));
    expect(recorder.snapshot()?.deltas).toEqual([]);
    reject = true;
    recorder.host.applyDeltas(delta(false, [6]));
    expect(recorder.snapshot()).toBeNull();
    reject = false;
    recorder.host.applyDeltas(delta(false, [7]));
    expect(recorder.snapshot()).toBeNull();
    recorder.host.applyDeltas(delta(true, [8]));
    expect([...recorder.snapshot()!.bulk.slice(HEADER_SIZE)]).toEqual([8]);
  });

  it('keeps its own copy of what it was given, even of a buffer the host transfers', () => {
    const source = fakeHost((buffer) => {
      new Uint8Array(buffer).fill(0);
      return 0;
    });
    const recorder = recordSceneMirror(source.host, { maxBytes: 1 << 20 });
    recorder.host.applyDeltas(delta(true, [4, 4]));
    expect([...recorder.snapshot()!.bulk.slice(HEADER_SIZE)]).toEqual([4, 4]);
  });

  it('invalidates on an asynchronous rejection, and offers nothing over its byte budget', async () => {
    let answer: (code: number) => void = () => {};
    const source = fakeHost(
      () => new Promise<number>((resolve) => (answer = resolve)),
    );
    const recorder = recordSceneMirror(source.host, {
      maxBytes: HEADER_SIZE + 4,
    });
    recorder.host.applyDeltas(delta(true, [1, 2]));
    answer(0);
    await Promise.resolve();
    expect(recorder.snapshot()).not.toBeNull();
    recorder.host.applyDeltas(delta(false, [3, 4, 5]));
    answer(0);
    await Promise.resolve();
    expect(recorder.snapshot()).toBeNull();
  });

  it('stops copying a delta chain over budget and resumes on a fresh bulk', async () => {
    const source = fakeHost();
    const limit = 2 * (HEADER_SIZE + 1);
    const recorder = recordSceneMirror(source.host, { maxBytes: limit });
    const first = recorder.host;
    first.applyDeltas(delta(true, [1]));
    first.applyDeltas(delta(false, [2]));
    const saved = recorder.snapshot()!;
    expect(saved.byteLength).toBe(limit);
    first.applyDeltas(delta(false, [3]));
    const extra = delta(false, [4]);
    const copy = vi.spyOn(extra, 'slice');
    first.applyDeltas(extra);
    expect(source.calls).toEqual(['delta:1', 'delta:2', 'delta:3', 'delta:4']);
    expect(copy).not.toHaveBeenCalled();
    expect(recorder.snapshot()).toBeNull();
    const prior = fakeHost();
    await replaySceneMirror(prior.host, saved);
    expect(prior.calls).toEqual(['delta:1', 'delta:2']);
    first.registerAsset(7, new Uint8Array([1]));
    first.applyDeltas(delta(true, [5]));
    const target = fakeHost();
    await replaySceneMirror(target.host, recorder.snapshot()!);
    expect(target.calls).toEqual(['asset:7', 'delta:5']);
  });

  it('keeps the chain when replacing a large asset could restore the budget', () => {
    const source = fakeHost();
    const recorder = recordSceneMirror(source.host, {
      maxBytes: HEADER_SIZE + 2,
    });
    recorder.host.registerAsset(1, new Uint8Array(2));
    recorder.host.applyDeltas(delta(true, [1]));
    expect(recorder.snapshot()).toBeNull();
    recorder.host.registerAsset(1, new Uint8Array(1));
    expect(recorder.snapshot()?.byteLength).toBe(HEADER_SIZE + 2);
    recorder.host.applyDeltas(delta(true, [2, 3, 4]));
    expect(recorder.snapshot()).toBeNull();
    recorder.host.applyDeltas(delta(true, [5]));
    expect(recorder.snapshot()?.bulk.at(-1)).toBe(5);
  });

  it('stops replaying at the first delta the target rejects', async () => {
    const source = fakeHost();
    const recorder = recordSceneMirror(source.host, { maxBytes: 1 << 20 });
    recorder.host.applyDeltas(delta(true, [1]));
    recorder.host.applyDeltas(delta(false, [2]));
    const target = fakeHost(() => -2);
    expect(await replaySceneMirror(target.host, recorder.snapshot()!)).toBe(-2);
    expect(target.calls).toEqual(['delta:1']);
  });
});
