import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type { NativeQueueAdmission } from '@repo/product/platform';
import { FRAME_METRICS_BYTES } from '@repo/renderer';
import {
  DELTA_MAGIC_LE,
  DELTA_V2_VERSION,
  HEADER_FLAGS,
  HEADER_SIZE,
} from '@repo/renderer/render-core/generated/deltaLayoutV2';
import { subscribeTextLayoutSnapshots } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';
import * as frameCodec from '../../src/host/render-core/nativeFrameCodec';
import { inertTextMeasurement } from './_inertTextMeasurement';
import type { NativeFrameMetricsSnapshot } from '../../src/host/render-core/NativeReadCache';
import {
  NATIVE_PRESENT_METRICS_BYTES,
  NATIVE_PRESENT_METRICS_MAGIC,
} from '../../src/host/render-core/nativePresentMetrics';

/** Let all pending microtasks + a macrotask settle (fire-and-forget + refresh chains). */
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function make(invoke: TauriInvoke, onHostDead?: (reason: string) => void) {
  return createTauriRenderCoreHost({
    invoke,
    onHostDead,
    textMeasurement: inertTextMeasurement(),
  });
}

it('advertises instance tracks only for a shell that installed the decoder marker', () => {
  const invoke = vi.fn();
  expect(make(invoke).supportsAnimationInstanceTransitions).toBe(false);
  vi.stubGlobal('__CRYSTAL_ANIMATION_INSTANCE_TRANSITIONS__', true);
  try {
    expect(make(invoke).supportsAnimationInstanceTransitions).toBe(true);
    expect(make(invoke).supportsFrameGrowth).toBe(false);
    vi.stubGlobal('__CRYSTAL_FRAME_GROWTH__', true);
    expect(make(invoke).supportsFrameGrowth).toBe(true);
    expect(make(invoke).supportsAnimationFollow).toBe(false);
    vi.stubGlobal('__CRYSTAL_ANIMATION_FOLLOW__', true);
    expect(make(invoke).supportsAnimationFollow).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

function makeWithReadiness(
  invoke: TauriInvoke,
  onReady: () => void,
  onHostDead?: (reason: string) => void,
) {
  return createTauriRenderCoreHost({
    invoke,
    onHostDead,
    onReady,
    textMeasurement: inertTextMeasurement(),
  });
}

// ── frame-commit decoding ───────────────────────────────────────────────────
// Per-frame pushes travel batched inside ONE `frame_commit` body (the frame must
// be indivisible — see the host's FRAME-COMMIT WIRE FORMAT doc). These helpers
// decode that body so a test can assert on what the frame CARRIES, which is the
// property that actually matters, rather than on how many invokes it took.

const FRAME_RECORD = {
  APPLY_DELTAS: 1,
  SET_VIEWPORT: 2,
  SET_CHROME: 3,
  SET_BACKGROUND: 4,
  SET_MODIFIER: 5,
  SET_MODIFIER_BOX: 6,
  SET_MODIFIER_CORNER: 7,
  CLEAN_MODIFIERS: 8,
  SET_MODIFIER_GROUP: 9,
  UPDATE_MODIFIER_GROUP: 10,
  SET_PROGRAM_POINTER: 11,
} as const;

interface DecodedRecord {
  tag: number;
  body: Uint8Array;
}

/** Decode a `frame_commit` body into its ordered records. */
function decodeFrame(body: unknown): DecodedRecord[] {
  const bytes = body as Uint8Array;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(dv.getUint32(0, true), 'frame magic').toBe(0x465a4c47);
  expect(dv.getUint16(4, true), 'frame version').toBe(1);
  const count = dv.getUint16(6, true);
  const records: DecodedRecord[] = [];
  let off = 12;
  for (let i = 0; i < count; i++) {
    const tag = dv.getUint8(off);
    const len = dv.getUint32(off + 4, true);
    records.push({ tag, body: bytes.subarray(off + 8, off + 8 + len) });
    off += 8 + len;
  }
  return records;
}

/** The single `frame_commit` body recorded by `invoke`, decoded. */
function theFrame(invoke: ReturnType<typeof vi.fn>): DecodedRecord[] {
  const frames = invoke.mock.calls.filter((c) => c[0] === 'frame_commit');
  expect(frames, 'exactly one frame_commit').toHaveLength(1);
  return decodeFrame(frames[0]?.[1]);
}

/** Read a record body as f32s. */
function f32s(record: DecodedRecord): number[] {
  const dv = new DataView(
    record.body.buffer,
    record.body.byteOffset,
    record.body.byteLength,
  );
  return Array.from({ length: record.body.byteLength / 4 }, (_, i) =>
    dv.getFloat32(i * 4, true),
  );
}

/** Read a record body as `[id, ...f32s]` (the modifier record shape). */
function idAndF32s(record: DecodedRecord): number[] {
  const dv = new DataView(
    record.body.buffer,
    record.body.byteOffset,
    record.body.byteLength,
  );
  const rest = Array.from(
    { length: (record.body.byteLength - 4) / 4 },
    (_, i) => dv.getFloat32(4 + i * 4, true),
  );
  return [dv.getUint32(0, true), ...rest];
}

/**
 * Read a SET_MODIFIER_BOX body: `u32 id | u32 flipHorizontal | f32 × 6`. The
 * mirror bit rides in the u32 run because the wire has no bool, so this record
 * needs its own reader rather than the generic `idAndF32s`.
 */
function modifierBox(record: DecodedRecord): {
  id: number;
  flip: number;
  floats: number[];
} {
  const dv = new DataView(
    record.body.buffer,
    record.body.byteOffset,
    record.body.byteLength,
  );
  return {
    id: dv.getUint32(0, true),
    flip: dv.getUint32(4, true),
    floats: Array.from({ length: (record.body.byteLength - 8) / 4 }, (_, i) =>
      dv.getFloat32(8 + i * 4, true),
    ),
  };
}

/** Read a record body as u32s. */
function u32s(record: DecodedRecord): number[] {
  const dv = new DataView(
    record.body.buffer,
    record.body.byteOffset,
    record.body.byteLength,
  );
  return Array.from({ length: record.body.byteLength / 4 }, (_, i) =>
    dv.getUint32(i * 4, true),
  );
}

function requireCapability<T>(value: T | undefined): T {
  expect(value).toBeDefined();
  if (value === undefined)
    throw new Error('Required native capability unavailable');
  return value;
}

describe('createTauriRenderCoreHost — void fire-and-forget + dead latch', () => {
  it('calls invoke synchronously for void methods and returns void', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    const ret = host.setViewport(1, 2, 3, 4, 5, 6);
    expect(ret).toBeUndefined();
    // The frame ships SYNCHRONOUSLY on the frame boundary (`render`), still
    // fire-and-forget — nothing here is awaited.
    host.render(0, 16);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0]?.[0]).toBe('frame_commit');
    const [viewport] = theFrame(invoke);
    expect(viewport?.tag).toBe(FRAME_RECORD.SET_VIEWPORT);
    expect(f32s(viewport!)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('delays later RenderHost commands until a slow first command settles', async () => {
    let releaseFirst!: (value: unknown) => void;
    const first = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const reached: string[] = [];
    const invoke = vi.fn<TauriInvoke>((cmd) => {
      reached.push(cmd);
      return cmd === 'frame_commit' ? first : Promise.resolve(undefined);
    });
    const host = make(invoke);
    // Frame 1 ships and blocks the queue; frame 2 must wait behind it.
    const delta = host.applyDeltas(new Uint8Array([1]).buffer);
    host.render(0, 16);
    host.setViewport(1, 2, 3, 4, 5, 6);
    host.render(0, 16);

    expect(reached).toEqual(['frame_commit']);
    releaseFirst(0);
    await delta;
    await flush();
    expect(reached).toEqual(['frame_commit', 'frame_commit']);
  });

  it('latches dead ONCE on the first frame rejection, then no-ops all subsequent calls', async () => {
    const onHostDead = vi.fn();
    const invoke = vi
      .fn<TauriInvoke>()
      .mockRejectedValue(new Error('ipc down'));
    const host = make(invoke, onHostDead);

    host.setBackground(0x111111, 0x222222, 1);
    host.render(0, 16);
    await flush();
    expect(onHostDead).toHaveBeenCalledTimes(1);
    expect(onHostDead).toHaveBeenCalledWith(
      expect.stringContaining('frame_commit'),
    );

    invoke.mockClear();
    host.setViewport(1, 2, 3, 4, 5, 6);
    host.cleanModifiers();
    host.setModifier(1, 2, 3);
    host.render(0, 16);
    expect(invoke).not.toHaveBeenCalled(); // dead → no-op

    await flush();
    expect(onHostDead).toHaveBeenCalledTimes(1); // never fires twice
  });

  it('settles a buffered delta promise when the host dies before the frame ships', async () => {
    const onHostDead = vi.fn();
    const invoke = vi
      .fn<TauriInvoke>()
      .mockRejectedValue(new Error('ipc down'));
    const host = make(invoke, onHostDead);

    // Kill the host with a frame in flight, then buffer a delta that will never
    // ship. The engine tracks that promise for its recovery ladder, so leaving it
    // pending forever would wedge `settleToFullApplied`.
    host.setBackground(1, 2, 0);
    host.render(0, 16);
    await flush();
    expect(onHostDead).toHaveBeenCalledTimes(1);

    const stranded = host.applyDeltas(new Uint8Array([1]).buffer);
    await expect(Promise.resolve(stranded)).resolves.toBe(0);
  });
});

describe('createTauriRenderCoreHost — binary payloads', () => {
  it('sends group membership once and scalar updates as fixed-size records', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const host = make(invoke);

    host.setModifierGroup?.(Uint32Array.of(7, 11), 5, -3);
    host.render(0, 16);
    const first = decodeFrame(invoke.mock.calls[0]?.[1]);
    expect(first).toHaveLength(1);
    expect(first[0]?.tag).toBe(FRAME_RECORD.SET_MODIFIER_GROUP);
    const firstView = new DataView(
      first[0]!.body.buffer,
      first[0]!.body.byteOffset,
      first[0]!.body.byteLength,
    );
    expect(first[0]?.body.byteLength).toBe(20);
    expect(firstView.getUint32(0, true)).toBe(2);
    expect(firstView.getFloat32(4, true)).toBe(5);
    expect(firstView.getFloat32(8, true)).toBe(-3);
    expect(firstView.getUint32(12, true)).toBe(7);
    expect(firstView.getUint32(16, true)).toBe(11);

    await flush();
    host.updateModifierGroup?.(8, 9);
    host.render(0, 16);
    const second = decodeFrame(invoke.mock.calls[1]?.[1]);
    expect(second).toHaveLength(1);
    expect(second[0]?.tag).toBe(FRAME_RECORD.UPDATE_MODIFIER_GROUP);
    expect(f32s(second[0]!)).toEqual([8, 9]);
  });

  it('carries the program pointer in the frame as world x, y and flags', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const host = make(invoke);
    host.setProgramPointer?.(12.5, -3, 3);
    host.render(0, 16);
    const [record] = theFrame(invoke);
    expect(record?.tag).toBe(FRAME_RECORD.SET_PROGRAM_POINTER);
    expect(record?.body.byteLength).toBe(12);
    const view = new DataView(
      record!.body.buffer,
      record!.body.byteOffset,
      record!.body.byteLength,
    );
    expect(view.getFloat32(0, true)).toBe(12.5);
    expect(view.getFloat32(4, true)).toBe(-3);
    expect(view.getUint32(8, true)).toBe(3);
  });

  it('answers pointer liveness from the frame reply, never asking the render thread', async () => {
    /** A status-only frame reply carrying the pointer-live flag. */
    const reply = (live: boolean) => {
      const out = new Uint8Array(52);
      const view = new DataView(out.buffer);
      view.setUint32(0, 0x3150464e, true);
      view.setUint16(4, 1, true);
      view.setUint8(6, 0);
      view.setUint8(7, live ? 1 : 0);
      return out;
    };
    let live = false;
    let release: (() => void) | null = null;
    let hold = false;
    const invoke = vi.fn<TauriInvoke>().mockImplementation(async (cmd) => {
      if (cmd !== 'frame_commit') return 0;
      if (hold) await new Promise<void>((resolve) => (release = resolve));
      return reply(live);
    });
    const host = make(invoke);
    expect(host.programPointerLive?.()).toBe(false);

    // A scene frame in flight: what it shows is unknown until its reply.
    hold = true;
    host.applyDeltas(new Uint8Array([1, 2, 3]).buffer);
    host.render(0, 16);
    await flush();
    expect(host.programPointerLive?.()).toBe(true);
    hold = false;
    release!();
    await flush();
    // render-core's reply is the answer (it never errs toward asleep).
    expect(host.programPointerLive?.()).toBe(false);

    // An out-of-band resize: unknown until a frame sent after it replies.
    void host.resizeSurface?.(10, 10);
    await flush();
    expect(host.programPointerLive?.()).toBe(true);
    host.setProgramPointer?.(1, 2, 1);
    host.render(0, 16);
    await flush();
    expect(host.programPointerLive?.()).toBe(false);
    host.setCanvasRect?.({ x: 0, y: 0, width: 10, height: 10 } as never);
    expect(host.programPointerLive?.()).toBe(true);

    live = true;
    host.setProgramPointer?.(3, 4, 1);
    host.render(0, 16);
    await flush();
    const calls = invoke.mock.calls.length;
    for (let i = 0; i < 20; i++) expect(host.programPointerLive?.()).toBe(true);
    expect(invoke.mock.calls.length).toBe(calls);
  });

  /** A status-only frame reply carrying the pointer-live flag. */
  const pointerReply = (live: boolean) => {
    const out = new Uint8Array(52);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x3150464e, true);
    view.setUint16(4, 1, true);
    view.setUint8(6, 0);
    view.setUint8(7, live ? 1 : 0);
    return out;
  };

  it('a program definition change keeps pointer liveness awake until a later frame replies', async () => {
    const invoke = vi
      .fn<TauriInvoke>()
      .mockImplementation(async (cmd) =>
        cmd === 'frame_commit' ? pointerReply(false) : 0,
      );
    const host = make(invoke);
    host.setProgramPointer?.(1, 1, 1);
    host.render(0, 16);
    await flush();
    expect(host.programPointerLive?.()).toBe(false);

    host.registerProgram!(new Uint8Array([3, 0, 0, 0]));
    expect(host.programPointerLive?.()).toBe(true);
    host.setProgramPointer?.(1, 1, 1);
    host.render(0, 16);
    await flush();
    expect(host.programPointerLive?.()).toBe(false);

    host.unregisterProgram!(3);
    expect(host.programPointerLive?.()).toBe(true);
    host.setProgramPointer?.(1, 1, 1);
    host.render(0, 16);
    await flush();
    expect(host.programPointerLive?.()).toBe(false);
  });

  it('carries the delta buffer through the frame verbatim', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const host = make(invoke);
    host.applyDeltas(new Uint8Array([1, 2, 3]).buffer);
    host.render(0, 16);
    const [delta] = theFrame(invoke);
    expect(delta?.tag).toBe(FRAME_RECORD.APPLY_DELTAS);
    expect(Array.from(delta!.body)).toEqual([1, 2, 3]);
  });

  it('carries the chrome bytes through the frame verbatim', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.setChrome(new Uint8Array([5, 6]));
    host.render(0, 16);
    const [chrome] = theFrame(invoke);
    expect(chrome?.tag).toBe(FRAME_RECORD.SET_CHROME);
    expect(Array.from(chrome!.body)).toEqual([5, 6]);
  });

  it('carries every per-frame push in the order the engine made them', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const host = make(invoke);

    // The engine's real per-frame order: delta → viewport → chrome → presence →
    // background. Replay order IS the contract — the Rust side applies the
    // records exactly as sequenced here.
    host.applyDeltas(new Uint8Array([1]).buffer);
    host.setViewport(1, 2, 3, 800, 600, 2);
    host.setChrome(new Uint8Array([7]));
    host.cleanModifiers();
    host.setModifier(11, 4, 5);
    host.setModifierBox(12, 1, 2, 3, 4, 90, -24, true);
    host.setModifierCorner(13, 1, 2, 3, 4);
    host.setBackground(0x111111, 0x222222, 1);
    host.render(0, 16);

    const records = theFrame(invoke);
    expect(records.map((r) => r.tag)).toEqual([
      FRAME_RECORD.APPLY_DELTAS,
      FRAME_RECORD.SET_VIEWPORT,
      FRAME_RECORD.SET_CHROME,
      FRAME_RECORD.CLEAN_MODIFIERS,
      FRAME_RECORD.SET_MODIFIER,
      FRAME_RECORD.SET_MODIFIER_BOX,
      FRAME_RECORD.SET_MODIFIER_CORNER,
      FRAME_RECORD.SET_BACKGROUND,
    ]);
    expect(idAndF32s(records[4]!)).toEqual([11, 4, 5]);
    // The Rust decoder reads these exact offsets
    // (`native_api/frame_commit.rs::modifier_box_args`); every value is
    // distinct so a swapped pair cannot pass.
    expect(records[5]!.body.byteLength, 'id + flip + 6 floats').toBe(32);
    expect(modifierBox(records[5]!)).toEqual({
      id: 12,
      flip: 1,
      floats: [1, 2, 3, 4, 90, -24],
    });
    expect(idAndF32s(records[6]!)).toEqual([13, 1, 2, 3, 4]);
    expect(u32s(records[7]!)).toEqual([0x111111, 0x222222, 1]);
    expect(records[3]!.body.byteLength, 'clean carries no payload').toBe(0);
  });

  it('starts a fresh frame after a flush', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const host = make(invoke);

    host.setViewport(1, 1, 1, 1, 1, 1);
    host.render(0, 16);
    host.setChrome(new Uint8Array([3]));
    host.render(0, 16);
    await flush(); // the queue starts frame 2 only after frame 1 settles

    const frames = invoke.mock.calls.filter((c) => c[0] === 'frame_commit');
    expect(frames).toHaveLength(2);
    // A record must never leak from one frame into the next.
    expect(decodeFrame(frames[1]?.[1]).map((r) => r.tag)).toEqual([
      FRAME_RECORD.SET_CHROME,
    ]);
  });

  it('registerFont prefixes a 20-byte LE header [familyId, faceId, weight, style, flags]', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.registerFont(7, 99, new Uint8Array([9, 9]), {
      weight: 700,
      italic: true,
      isFallback: true,
      isEmoji: false,
    });
    const body = invoke.mock.calls[0]![1] as Uint8Array;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(dv.getUint32(0, true)).toBe(7); // logical family id
    expect(dv.getUint32(4, true)).toBe(99); // physical face id
    expect(dv.getUint32(8, true)).toBe(700); // weight
    expect(dv.getUint32(12, true)).toBe(1); // style: italic → 1
    expect(dv.getUint32(16, true)).toBe(0b01); // flags: isFallback bit0
    expect(Array.from(body.slice(20))).toEqual([9, 9]); // font bytes after header
  });

  it('registerAsset prefixes a 4-byte LE id header', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.registerAsset(42, new Uint8Array([7, 8]));
    const body = invoke.mock.calls[0]![1] as Uint8Array;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(dv.getUint32(0, true)).toBe(42);
    expect(Array.from(body.slice(4))).toEqual([7, 8]);
  });

  it('registerAnimationClip prefixes a 4-byte LE id header', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.registerAnimationClip(42, new Uint8Array([7, 8]));
    const body = invoke.mock.calls[0]![1] as Uint8Array;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(dv.getUint32(0, true)).toBe(42);
    expect(Array.from(body.slice(4))).toEqual([7, 8]);
  });

  it('registerAssetRgba prefixes a 12-byte LE [id, width, height] header', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.registerAssetRgba!(3, new Uint8Array([1, 2, 3, 4]), 1, 1);
    const body = invoke.mock.calls[0]![1] as Uint8Array;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(dv.getUint32(0, true)).toBe(3);
    expect(dv.getUint32(4, true)).toBe(1); // width
    expect(dv.getUint32(8, true)).toBe(1); // height
    expect(Array.from(body.slice(12))).toEqual([1, 2, 3, 4]);
  });
});

describe('createTauriRenderCoreHost — applyDeltas i32 mapping', () => {
  it('maps a resolved value through Number()', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(5);
    const host = make(invoke);
    const status = host.applyDeltas(new Uint8Array().buffer);
    host.render(0, 16); // the frame reply carries the delta status
    await expect(Promise.resolve(status)).resolves.toBe(5);
  });

  it('reject → latches dead + resolves -100, and stays bounded (0 after, no re-arm)', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>().mockRejectedValue(new Error('boom'));
    const host = make(invoke, onHostDead);

    const rejected = host.applyDeltas(new Uint8Array().buffer);
    host.render(0, 16);
    await expect(Promise.resolve(rejected)).resolves.toBe(-100);
    expect(onHostDead).toHaveBeenCalledTimes(1);

    // Carry-forward: once dead, applyDeltas resolves 0 (no-op success) so the
    // engine's late-error recovery does NOT re-arm bulk every frame.
    invoke.mockClear();
    // Dead path may return a sync number OR a promise — await normalizes both.
    const afterDeath = host.applyDeltas(new Uint8Array().buffer);
    host.render(0, 16);
    expect(await Promise.resolve(afterDeath)).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([-20, -21, -22, -23, -24])(
    'treats frame protocol status %i as fatal and settles deltas without recovery',
    async (frameStatus) => {
      const onHostDead = vi.fn();
      const invoke = vi.fn<TauriInvoke>().mockResolvedValue(frameStatus);
      const host = make(invoke, onHostDead);

      const delta = host.applyDeltas(new Uint8Array([1]).buffer);
      host.render(0, 16);

      await expect(Promise.resolve(delta)).resolves.toBe(0);
      expect(onHostDead).toHaveBeenCalledTimes(1);
      expect(onHostDead).toHaveBeenCalledWith(
        expect.stringContaining(`frame protocol status ${frameStatus}`),
      );

      invoke.mockClear();
      const afterDeath = host.applyDeltas(new Uint8Array([2]).buffer);
      host.render(0, 16);
      expect(await Promise.resolve(afterDeath)).toBe(0);
      expect(invoke).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY, 0.5, '0'])(
    'treats invalid frame reply %s as fatal',
    async (reply) => {
      const onHostDead = vi.fn();
      const invoke = vi.fn<TauriInvoke>().mockResolvedValue(reply);
      const host = make(invoke, onHostDead);

      const delta = host.applyDeltas(new Uint8Array([1]).buffer);
      host.render(0, 16);

      await expect(Promise.resolve(delta)).resolves.toBe(0);
      expect(onHostDead).toHaveBeenCalledTimes(1);
      expect(onHostDead).toHaveBeenCalledWith(
        expect.stringContaining('invalid frame reply'),
      );
    },
  );

  it('surfaces a protocol error from a viewport-only frame with no delta resolver', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(-20);
    const host = make(invoke, onHostDead);

    host.setViewport(1, 2, 3, 800, 600, 2);
    host.render(0, 16);
    await flush();

    expect(onHostDead).toHaveBeenCalledTimes(1);
    expect(onHostDead).toHaveBeenCalledWith(
      expect.stringContaining('frame protocol status -20'),
    );
  });
});

describe('createTauriRenderCoreHost — acknowledged readiness', () => {
  it('stays unready until the first non-negative applyDeltas acknowledgement', async () => {
    let resolveApply!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>(
      () =>
        new Promise((resolve) => {
          resolveApply = resolve;
        }),
    );
    const onReady = vi.fn();
    const host = makeWithReadiness(invoke, onReady);

    const apply = host.applyDeltas(new Uint8Array([1]).buffer);
    host.render(0, 16);
    expect(onReady).not.toHaveBeenCalled();

    resolveApply(0);
    await apply;

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('fires readiness exactly once across later successful delta acknowledgements', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const onReady = vi.fn();
    const host = makeWithReadiness(invoke, onReady);

    const first = host.applyDeltas(new Uint8Array([1]).buffer);
    host.render(0, 16);
    await first;
    const second = host.applyDeltas(new Uint8Array([2]).buffer);
    host.render(0, 16);
    await second;

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('does not fire readiness for a negative status or rejected IPC', async () => {
    const onReadyForNegative = vi.fn();
    const negativeHost = makeWithReadiness(
      vi.fn<TauriInvoke>().mockResolvedValue(-2),
      onReadyForNegative,
    );
    const negative = negativeHost.applyDeltas(new Uint8Array().buffer);
    negativeHost.render(0, 16);
    await Promise.resolve(negative);
    expect(onReadyForNegative).not.toHaveBeenCalled();

    const onReadyForRejection = vi.fn();
    const rejectedHost = makeWithReadiness(
      vi.fn<TauriInvoke>().mockRejectedValue(new Error('ipc down')),
      onReadyForRejection,
    );
    const rejected = rejectedHost.applyDeltas(new Uint8Array().buffer);
    rejectedHost.render(0, 16);
    await Promise.resolve(rejected);
    expect(onReadyForRejection).not.toHaveBeenCalled();
  });

  it('drops a successful acknowledgement that resolves after teardown', async () => {
    let resolveApply!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>(
      () =>
        new Promise((resolve) => {
          resolveApply = resolve;
        }),
    );
    const onReady = vi.fn();
    const host = makeWithReadiness(invoke, onReady);

    const apply = host.applyDeltas(new Uint8Array().buffer);
    host.render(0, 16);
    host.teardown();
    resolveApply(0);
    await Promise.resolve(apply);

    expect(onReady).not.toHaveBeenCalled();
  });
});

it('keeps the legacy viewport record when the dev shell has no ordered camera decoder', async () => {
  const onHostDead = vi.fn();
  const invoke = vi.fn<TauriInvoke>((command, body) => {
    if (command === 'set_canvas_active') return Promise.resolve('7');
    if (command === 'frame_commit') {
      const viewport = decodeFrame(body).find(({ tag }) => tag === FRAME_RECORD.SET_VIEWPORT);
      return Promise.resolve(viewport?.body.byteLength === 24 ? 0 : -24);
    }
    return Promise.resolve(0);
  });
  const host = createTauriRenderCoreHost({
    invoke,
    enableCameraPresentation: true,
    onHostDead,
    textMeasurement: inertTextMeasurement(),
  });
  host.setCanvasActive(true);
  await flush();
  host.setViewport(30, 20, 1.5, 960, 600, 2);
  host.render(0, 16);
  await flush();
  expect(theFrame(invoke)[0]?.body.byteLength).toBe(24);
  expect(onHostDead).not.toHaveBeenCalled();
  expect(host.cameraGesturePreview).toBeUndefined();
  host.teardown();
});

describe('createTauriRenderCoreHost — ordered camera', () => {
  beforeEach(() => vi.stubGlobal('__CRYSTAL_ORDERED_CAMERA__', true));
  afterEach(() => vi.unstubAllGlobals());

  it('carries the same camera intent on the independent receipt and the ordered viewport', async () => {
    const invoke = vi.fn<TauriInvoke>((command) =>
      Promise.resolve(command === 'set_canvas_active' ? '7' : 0),
    );
    const host = createTauriRenderCoreHost({
      invoke,
      enableCameraPresentation: true,
      textMeasurement: inertTextMeasurement(),
    });
    host.setCanvasActive(true);
    await flush();
    const preview = requireCapability(host.cameraGesturePreview);
    const camera = [30, 20, 1.5, 960, 600, 2] as const;
    preview.acknowledge({
      kind: 'drag', timeMs: 42, dragButton: 0, point: [200, 150],
      bounds: [0, 0, 480, 300], camera,
    });
    host.setViewport(...camera);
    host.render(0, 16);
    await flush();
    const payload = invoke.mock.calls.find(([command]) => command === 'sync_camera_gesture')?.[1];
    const viewport = theFrame(invoke)[0]!;
    const view = new DataView(viewport.body.buffer, viewport.body.byteOffset, viewport.body.byteLength);
    expect(view.byteLength).toBe(48);
    expect(view.getBigUint64(24, true)).toBe(1n);
    expect(view.getFloat64(32, true)).toBe(42);
    expect(view.getBigUint64(40, true)).toBe(7n);
    expect(payload).toEqual(expect.objectContaining({ receipt: expect.objectContaining({ intent: 1 }) }));
    host.teardown();
  });

  it('offers the visible camera while the previous native commit is waiting', async () => {
    let acknowledge!: (status: number) => void;
    const waiting = new Promise<number>((resolve) => { acknowledge = resolve; });
    let commits = 0;
    const invoke = vi.fn<TauriInvoke>((command) => {
      if (command === 'set_canvas_active') return Promise.resolve('7');
      if (command === 'frame_commit' && ++commits === 1) return waiting;
      return Promise.resolve(0);
    });
    const host = createTauriRenderCoreHost({
      invoke,
      enableCameraPresentation: true,
      textMeasurement: inertTextMeasurement(),
    });
    host.setCanvasActive(true);
    await flush();
    host.setViewport(10, 20, 1, 960, 600, 2);
    host.render(0, 16);
    expect(invoke).not.toHaveBeenCalledWith('offer_camera_presentation', expect.anything());

    host.setViewport(30, 20, 1.5, 960, 600, 2);
    host.render(16, 16);
    expect(invoke).toHaveBeenCalledWith('offer_camera_presentation', {
      owner: '7',
      sequence: 2,
      cameraGeneration: 0,
      camera: [30, 20, 1.5, 960, 600, 2],
    });
    expect(commits).toBe(1);

    acknowledge(0);
    await flush();
    const frames = invoke.mock.calls.filter(([command]) => command === 'frame_commit');
    expect(frames).toHaveLength(2);
    const viewport = decodeFrame(frames[1]![1])[0]!;
    expect(f32s(viewport).slice(0, 6)).toEqual([30, 20, 1.5, 960, 600, 2]);
    expect(new DataView(viewport.body.buffer, viewport.body.byteOffset).getBigUint64(24, true)).toBe(2n);
    host.teardown();
  });

  it('coalesces stamped viewports as an intact pose and intent', async () => {
    let unblock!: (status: number) => void;
    const waiting = new Promise<number>((resolve) => { unblock = resolve; });
    let commits = 0;
    const invoke = vi.fn<TauriInvoke>((command) => {
      if (command === 'set_canvas_active') return Promise.resolve('5:7');
      if (command === 'frame_commit' && ++commits === 1) return waiting;
      return Promise.resolve(0);
    });
    const host = createTauriRenderCoreHost({
      invoke,
      enableCameraPresentation: true,
      textMeasurement: inertTextMeasurement(),
    });
    host.setCanvasActive(true);
    await flush();
    const preview = requireCapability(host.cameraGesturePreview);
    for (const x of [10, 20, 30]) {
      const camera = [x, 20, 1, 960, 600, 2] as const;
      preview.acknowledge({
        kind: 'drag', timeMs: 100 + x, dragButton: x === 30 ? null : 0,
        point: [x, 20], bounds: [0, 0, 480, 300], camera,
      });
      host.setViewport(...camera);
      host.render(x, 16);
    }
    unblock(0);
    await flush();
    const frames = invoke.mock.calls.filter(([command]) => command === 'frame_commit');
    expect(frames).toHaveLength(2);
    const records = decodeFrame(frames[1]![1]);
    expect(records).toHaveLength(1);
    const body = records[0]!.body;
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(view.getFloat32(0, true)).toBe(30);
    expect(view.getBigUint64(24, true)).toBe(3n);
    expect(view.getFloat64(32, true)).toBe(0);
    expect(view.getBigUint64(40, true)).toBe(7n);
    host.teardown();
  });

  it('preserves the gesture cancellation between delayed camera acknowledgements', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let gestures = 0;
    const invoke = vi.fn<TauriInvoke>((command) => {
      if (command === 'set_canvas_active') return Promise.resolve('7');
      if (command === 'sync_camera_gesture' && ++gestures === 1) return pending;
      return Promise.resolve(undefined);
    });
    const host = createTauriRenderCoreHost({
      invoke,
      enableCameraPresentation: true,
      textMeasurement: inertTextMeasurement(),
    });
    const preview = requireCapability(host.cameraGesturePreview);
    host.setCanvasActive(true);
    await flush();
    const acknowledge = (timeMs: number) => preview.acknowledge({
      kind: 'drag',
      timeMs,
      dragButton: 1,
      point: [200, 150],
      bounds: [0, 0, 480, 300],
      camera: [timeMs, 20, 1, 960, 600, 2],
    });

    acknowledge(10);
    acknowledge(11);
    host.setViewport(100, 20, 1, 960, 600, 2);
    acknowledge(12);
    expect(gestures).toBe(1);

    release();
    await flush();
    const updates = invoke.mock.calls
      .filter(([command]) => command === 'sync_camera_gesture')
      .map(([, payload]) => payload);
    expect(updates).toEqual([
      { owner: '7', cameraGeneration: 0, receipt: expect.objectContaining({ timeMs: 10, intent: 1 }) },
      { owner: '7', cameraGeneration: 0, receipt: expect.objectContaining({ timeMs: 11, intent: 2 }) },
      { owner: '7', cameraGeneration: 0, receipt: null },
      { owner: '7', cameraGeneration: 0, receipt: expect.objectContaining({ timeMs: 12, intent: 4 }) },
    ]);
    host.teardown();
  });

  it('passes the handled wheel pose directly to the independent camera queue', async () => {
    const invoke = vi.fn<TauriInvoke>((command) =>
      Promise.resolve(command === 'set_canvas_active' ? '7' : undefined),
    );
    const host = createTauriRenderCoreHost({
      invoke,
      enableCameraPresentation: true,
      textMeasurement: inertTextMeasurement(),
    });
    host.setCanvasActive(true);
    await flush();
    const receipt = {
      kind: 'wheel',
      timeMs: 42,
      dragButton: null,
      point: [200, 150],
      bounds: [0, 0, 480, 300],
      camera: [30, 20, 1.5, 960, 600, 2],
    } as const;
    requireCapability(host.cameraGesturePreview).acknowledge(receipt);

    expect(invoke).toHaveBeenCalledWith('sync_camera_gesture', {
      owner: '7',
      cameraGeneration: 0,
      receipt: { ...receipt, intent: 1 },
    });
    host.teardown();
  });

  it('delivers the drag release before a wheel receipt when IPC is backlogged', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let gestures = 0;
    const invoke = vi.fn<TauriInvoke>((command) => {
      if (command === 'set_canvas_active') return Promise.resolve('7');
      if (command === 'sync_camera_gesture' && ++gestures === 1) return pending;
      return Promise.resolve(undefined);
    });
    const host = createTauriRenderCoreHost({
      invoke,
      enableCameraPresentation: true,
      textMeasurement: inertTextMeasurement(),
    });
    const preview = requireCapability(host.cameraGesturePreview);
    host.setCanvasActive(true);
    await flush();
    const drag = {
      kind: 'drag',
      timeMs: 1,
      dragButton: 0,
      point: [10, 10],
      bounds: [0, 0, 480, 300],
      camera: [0, 0, 1, 960, 600, 2],
    } as const;
    const end = { ...drag, timeMs: 2, dragButton: null } as const;
    const wheel = { ...drag, kind: 'wheel', timeMs: 3, dragButton: null } as const;
    preview.acknowledge(drag);
    preview.acknowledge(end);
    preview.acknowledge(wheel);
    release();
    await flush();
    const receipts = invoke.mock.calls.filter(([cmd]) => cmd === 'sync_camera_gesture');
    expect(receipts).toEqual([
      ['sync_camera_gesture', { owner: '7', cameraGeneration: 0, receipt: { ...drag, intent: 1 } }],
      ['sync_camera_gesture', { owner: '7', cameraGeneration: 0, receipt: { ...end, intent: 2 } }],
      ['sync_camera_gesture', { owner: '7', cameraGeneration: 0, receipt: { ...wheel, intent: 3 } }],
    ]);
    host.teardown();
  });

  it('waits for the replacement scene before offering new camera previews', async () => {
    let acceptReplacement!: (status: number) => void;
    const replacement = new Promise<number>((resolve) => { acceptReplacement = resolve; });
    const invoke = vi.fn<TauriInvoke>((command) => {
      if (command === 'set_canvas_active') return Promise.resolve('7');
      if (command === 'frame_commit') return replacement;
      return Promise.resolve(undefined);
    });
    const host = createTauriRenderCoreHost({
      invoke,
      enableCameraPresentation: true,
      textMeasurement: inertTextMeasurement(),
    });
    const preview = requireCapability(host.cameraGesturePreview);
    const acknowledge = (timeMs: number) => preview.acknowledge({
      kind: 'drag',
      timeMs,
      dragButton: 1,
      point: [200, 150],
      bounds: [0, 0, 480, 300],
      camera: [timeMs, 20, 1, 960, 600, 2],
    });
    host.setCanvasActive(true);
    await flush();
    acknowledge(10);
    host.beginSceneReplacement?.();
    acknowledge(15);
    host.setViewport(15, 20, 1, 960, 600, 2);
    const bulk = new DataView(new ArrayBuffer(HEADER_SIZE));
    bulk.setUint32(0, DELTA_MAGIC_LE, true);
    bulk.setUint16(4, DELTA_V2_VERSION, true);
    bulk.setUint16(10, HEADER_FLAGS.BULK, true);
    const applied = host.applyDeltas(bulk.buffer);
    host.setViewport(20, 20, 1, 960, 600, 2);
    host.render(0, 16);
    acknowledge(20);
    host.setViewport(30, 20, 1, 960, 600, 2);
    await flush();
    expect(invoke).toHaveBeenCalledWith(
      'frame_commit',
      expect.any(Uint8Array),
      { 'x-crystal-camera-generation': '2' },
    );
    expect(invoke).not.toHaveBeenCalledWith('offer_camera_presentation', expect.anything());
    expect(invoke.mock.calls.filter(([command]) => command === 'sync_camera_gesture')).toEqual([
      ['sync_camera_gesture', { owner: '7', cameraGeneration: 0, receipt: expect.objectContaining({ timeMs: 10 }) }],
      ['sync_camera_gesture', { owner: '7', cameraGeneration: 0, receipt: null }],
    ]);

    acceptReplacement(0);
    await expect(applied).resolves.toBe(0);
    acknowledge(30);
    await flush();
    expect(invoke.mock.calls.filter(([command]) => command === 'sync_camera_gesture').at(-1)).toEqual([
      'sync_camera_gesture',
      { owner: '7', cameraGeneration: 2, receipt: expect.objectContaining({ timeMs: 30 }) },
    ]);
    host.teardown();
  });

});

describe('createTauriRenderCoreHost — render / context / resize', () => {
  it('sends the latest viewport over IPC while WebKit stops dispatching animation frames', () => {
    vi.useFakeTimers();
    const webkitFrame = vi.fn<(callback: FrameRequestCallback) => number>().mockReturnValue(1);
    const cancelWebKitFrame = vi.fn();
    const page = { visibilityState: 'visible' };
    vi.stubGlobal('requestAnimationFrame', webkitFrame);
    vi.stubGlobal('cancelAnimationFrame', cancelWebKitFrame);
    vi.stubGlobal('document', page);
    try {
      const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
      const host = make(invoke);
      let x = 10;
      const commit = vi.fn(() => {
        host.setViewport(x, 20, 1, 960, 600, 2);
        host.render(25, 4);
      });
      host.scheduleFrame!(commit);
      x = 30;
      expect(commit).not.toHaveBeenCalled();
      vi.advanceTimersByTime(25);
      expect(commit).toHaveBeenCalledOnce();
      const [viewport] = theFrame(invoke);
      expect(viewport?.tag).toBe(FRAME_RECORD.SET_VIEWPORT);
      expect(f32s(viewport!)).toEqual([30, 20, 1, 960, 600, 2]);
      expect(cancelWebKitFrame).toHaveBeenCalledWith(1);
      webkitFrame.mock.calls[0]![0](26);
      expect(commit).toHaveBeenCalledOnce();

      host.scheduleFrame!(commit);
      webkitFrame.mock.calls[1]![0](30);
      vi.advanceTimersByTime(25);
      expect(commit).toHaveBeenCalledTimes(2);

      host.scheduleFrame!(commit)();
      vi.advanceTimersByTime(25);
      expect(commit).toHaveBeenCalledTimes(2);

      host.scheduleFrame!(commit);
      page.visibilityState = 'hidden';
      vi.advanceTimersByTime(25);
      expect(commit).toHaveBeenCalledTimes(2);
      page.visibilityState = 'visible';
      webkitFrame.mock.calls[3]![0](105);
      expect(commit).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('render returns 0 and invokes nothing for an empty frame', () => {
    // `render` is the FRAME BOUNDARY on native (it flushes the buffered frame),
    // but the native loop still owns its own scheduling — hence a constant 0
    // (Full), and no round-trip at all when the frame carried no state.
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    expect(host.render(123, 16)).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('isContextLost is always false', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    expect(make(invoke).isContextLost()).toBe(false);
  });

  it('preserves recoverable resize status and permits retry at the same size', async () => {
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(0);
    const onHostDead = vi.fn();
    const host = make(invoke, onHostDead);
    expect(await host.resizeSurface!(800, 600)).toBe(3);
    expect(onHostDead).not.toHaveBeenCalled();
    expect(await host.resizeSurface!(800, 600)).toBe(0);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('resizeSurface dispatches resize_surface immediately', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);
    host.resizeSurface!(800, 600);
    expect(invoke).toHaveBeenCalledWith('resize_surface', {
      width: 800,
      height: 600,
    });
  });
});

describe('createTauriRenderCoreHost — read-back cache + background refresh', () => {
  it('layoutSnapshot caches an ArrayBuffer result as a Uint8Array', async () => {
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    const host = make(invoke);
    expect(host.layoutSnapshot(2)).toBeNull();
    await flush();
    const snap = host.layoutSnapshot(2);
    expect(snap).toBeInstanceOf(Uint8Array);
    expect(Array.from(snap!)).toEqual([1, 2, 3]);
  });

  it('publishes snapshot readiness once, after the native cache is actually warm', async () => {
    let resolveSnapshot!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>(
      () =>
        new Promise((resolve) => {
          resolveSnapshot = resolve;
        }),
    );
    const seen: number[] = [];
    const unsubscribe = subscribeTextLayoutSnapshots((generation) => {
      seen.push(generation);
    });
    const host = make(invoke);

    expect(host.layoutSnapshot(2)).toBeNull();
    expect(seen).toEqual([]);

    resolveSnapshot(new Uint8Array([1, 2, 3]));
    await flush();
    expect(seen).toHaveLength(1);

    expect(Array.from(host.layoutSnapshot(2)!)).toEqual([1, 2, 3]);
    expect(seen).toHaveLength(1);
    unsubscribe();
  });

  it('retries a null snapshot miss and publishes when a later read becomes available', async () => {
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(new Uint8Array([4, 5, 6]));
    const seen: number[] = [];
    const unsubscribe = subscribeTextLayoutSnapshots((generation) => {
      seen.push(generation);
    });
    const host = make(invoke);

    expect(host.layoutSnapshot(2)).toBeNull();
    await flush();
    expect(seen).toEqual([]);

    expect(host.layoutSnapshot(2)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(2);
    await flush();

    expect(Array.from(host.layoutSnapshot(2)!)).toEqual([4, 5, 6]);
    expect(seen).toHaveLength(1);
    unsubscribe();
  });

  it('treats an empty native snapshot as a cache miss and retries without publishing', async () => {
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValueOnce(new Uint8Array())
      .mockResolvedValueOnce(new Uint8Array([7, 8, 9]));
    const seen: number[] = [];
    const unsubscribe = subscribeTextLayoutSnapshots((generation) => {
      seen.push(generation);
    });
    const host = make(invoke);

    expect(host.layoutSnapshot(2)).toBeNull();
    await flush();
    expect(seen).toEqual([]);

    expect(host.layoutSnapshot(2)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(2);
    await flush();

    expect(Array.from(host.layoutSnapshot(2)!)).toEqual([7, 8, 9]);
    expect(seen).toHaveLength(1);
    unsubscribe();
  });

  it('does not publish readiness for a snapshot invalidated before its reply', async () => {
    let resolveSnapshot!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>((command) => {
      if (command === 'text_layout_snapshot') {
        return new Promise((resolve) => {
          resolveSnapshot = resolve;
        });
      }
      return Promise.resolve(0);
    });
    const seen: number[] = [];
    const unsubscribe = subscribeTextLayoutSnapshots((generation) => {
      seen.push(generation);
    });
    const host = make(invoke);

    expect(host.layoutSnapshot(2)).toBeNull();
    host.applyDeltas(new Uint8Array([1]).buffer);
    resolveSnapshot(new Uint8Array([1, 2, 3]));
    await flush();

    expect(seen).toEqual([]);
    expect(host.layoutSnapshot(2)).toBeNull();
    unsubscribe();
  });

  it('applyDeltas invalidates TEXT snapshots but RETAINS frame metrics', async () => {
    const metricsBuf = new ArrayBuffer(FRAME_METRICS_BYTES);
    new DataView(metricsBuf).setUint32(4, 9, true); // tilesPainted @ offset 4
    const invoke = vi.fn<TauriInvoke>((cmd) => {
      if (cmd === 'read_frame_metrics') return Promise.resolve(metricsBuf);
      if (cmd === 'frame_commit') return Promise.resolve(0);
      if (cmd === 'text_layout_snapshot') {
        return Promise.resolve(new Uint8Array([1, 2, 3]));
      }
      return Promise.resolve(undefined);
    });
    const host = make(invoke);
    host.layoutSnapshot(1);
    host.readFrameMetrics!(); // prime both text + metrics caches
    await flush();
    expect(host.layoutSnapshot(1)).toEqual(new Uint8Array([1, 2, 3]));
    expect(host.readFrameMetrics!().tilesPainted).toBe(9);

    invoke.mockClear();
    const applied = host.applyDeltas(new Uint8Array().buffer);
    host.render(0, 16);
    await Promise.resolve(applied);
    // Snapshot cache cleared → next read is a miss (null) that re-fetches.
    expect(host.layoutSnapshot(1)).toBeNull();
    await flush();
    expect(invoke).toHaveBeenCalledWith('text_layout_snapshot', { id: 1 });
    // Metrics change per RENDER not per delta — the snapshot SURVIVES the
    // invalidation (still 9, not the zero-singleton) so the HUD keeps reading it.
    expect(host.readFrameMetrics!().tilesPainted).toBe(9);
  });

  it('retained estimates remain unavailable before a metrics reply, then report valid zero', async () => {
    const host = make(async () => new Uint8Array(FRAME_METRICS_BYTES));
    expect(host.readFrameMetrics!().vramRetainedEst).toBeNull();
    await flush();
    expect(host.readFrameMetrics!().vramRetainedEst).toBe(0);
    host.teardown();
    expect(host.readFrameMetrics!().vramRetainedEst).toBeNull();
  });

  it.each([0, 296])(
    'keeps retained estimates unavailable for a %i-byte backend reply',
    async (length) => {
      const host = make(async () => new Uint8Array(length));
      host.readFrameMetrics!();
      await flush();
      expect(host.readFrameMetrics!().vramRetainedEst).toBeNull();
      host.teardown();
    },
  );

  it('does not publish a retained estimate from a reply arriving after teardown', async () => {
    let release: (value: unknown) => void = () => {};
    const host = make(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    expect(host.readFrameMetrics!().vramRetainedEst).toBeNull();
    host.teardown();
    const bytes = new ArrayBuffer(FRAME_METRICS_BYTES);
    new DataView(bytes).setFloat64(296, 8 * 1024 * 1024, true);
    release(bytes);
    await flush();
    expect(host.readFrameMetrics!().vramRetainedEst).toBeNull();
  });

  it('readFrameMetrics returns a zero snapshot on miss, then the parsed snapshot', async () => {
    const buf = new ArrayBuffer(FRAME_METRICS_BYTES);
    new DataView(buf).setUint32(4, 9, true); // tilesPainted @ offset 4
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(buf);
    const host = make(invoke);
    expect(host.readFrameMetrics!().tilesPainted).toBe(0); // zero snapshot on miss
    expect(invoke).toHaveBeenCalledWith('read_frame_metrics');
    await flush();
    expect(host.readFrameMetrics!().tilesPainted).toBe(9);
  });

  it('readFrameMetrics self-refreshes: every call re-fires and the snapshot advances', async () => {
    let tiles = 1;
    const invoke = vi.fn<TauriInvoke>((cmd) => {
      if (cmd === 'read_frame_metrics') {
        const buf = new ArrayBuffer(FRAME_METRICS_BYTES);
        new DataView(buf).setUint32(4, tiles, true);
        return Promise.resolve(buf);
      }
      return Promise.resolve(undefined);
    });
    const host = make(invoke);
    host.readFrameMetrics!(); // fires refresh #1, reads tiles=1
    await flush();

    tiles = 7; // native advances between polls
    // This call returns the still-cached #1 value AND re-fires refresh #2 (tiles=7).
    expect(host.readFrameMetrics!().tilesPainted).toBe(1);
    await flush();
    // Refresh #2 has resolved → the snapshot self-updated to the new value.
    expect(host.readFrameMetrics!().tilesPainted).toBe(7);
  });

  it('readFrameMetrics dedups concurrent in-flight refreshes', () => {
    let resolveIt: (v: unknown) => void = () => {};
    const invoke = vi.fn<TauriInvoke>((cmd) =>
      cmd === 'read_frame_metrics'
        ? new Promise((res) => (resolveIt = res))
        : Promise.resolve(undefined),
    );
    const host = make(invoke);
    host.readFrameMetrics!();
    host.readFrameMetrics!(); // in-flight → deduped, no second invoke
    expect(invoke).toHaveBeenCalledTimes(1);
    resolveIt(new ArrayBuffer(FRAME_METRICS_BYTES));
  });

  it('keeps observational metrics reads out of the mutation queue', async () => {
    let resolveFirstFrame!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>((command) => {
      if (command === 'frame_commit' && resolveFirstFrame === undefined) {
        return new Promise((resolve) => {
          resolveFirstFrame = resolve;
        });
      }
      if (command === 'read_frame_metrics') {
        return Promise.resolve(new ArrayBuffer(FRAME_METRICS_BYTES));
      }
      return Promise.resolve(0);
    });
    const host = make(invoke);

    host.setModifier(7, 1, 1);
    host.render(0, 16);
    host.readFrameMetrics!();
    host.setModifier(7, 2, 2);
    host.render(0, 16);
    host.setModifier(7, 3, 3);
    host.render(0, 16);

    // The metrics observation starts even while the first mutation is awaiting
    // its acknowledgement. It therefore cannot sit between the two pending
    // state frames and prevent the older one from being replaced.
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      'frame_commit',
      'read_frame_metrics',
    ]);

    resolveFirstFrame(0);
    await flush();

    const frames = invoke.mock.calls.filter(
      ([command]) => command === 'frame_commit',
    );
    expect(frames).toHaveLength(2);
    expect(idAndF32s(decodeFrame(frames[1]?.[1])[0]!)).toEqual([7, 3, 3]);
  });

  it('publishes a current-host metrics refresh across a scene delta', async () => {
    let resolveMetrics!: (value: unknown) => void;
    const invoke = vi.fn<TauriInvoke>((cmd) => {
      if (cmd === 'read_frame_metrics') {
        return new Promise((resolve) => {
          resolveMetrics = resolve;
        });
      }
      return Promise.resolve(0);
    });
    const host = make(invoke);

    host.readFrameMetrics!();
    host.applyDeltas(new Uint8Array([1]).buffer);

    const metrics = new ArrayBuffer(FRAME_METRICS_BYTES);
    new DataView(metrics).setUint32(4, 13, true);
    resolveMetrics(metrics);
    await flush();

    expect(host.readFrameMetrics!().tilesPainted).toBe(13);
    host.teardown();
  });

  /**
   * THE CANVAS'S OWN FRAME reaches the shell on this host's metrics read and
   * nowhere else: `render()` here posts a commit and returns, so nothing the
   * shell times describes what the screen does. The render thread measures its
   * own cycle and the numbers ride in on the same read-back.
   */
  it('readFrameMetrics carries the render thread’s own frame timing', async () => {
    const buf = new ArrayBuffer(
      FRAME_METRICS_BYTES + NATIVE_PRESENT_METRICS_BYTES,
    );
    const view = new DataView(buf);
    view.setUint32(4, 9, true); // tilesPainted, in the shared block
    [
      NATIVE_PRESENT_METRICS_MAGIC,
      16_600,
      1_100,
      2_200,
      3_300,
      10_000,
      42,
      1,
    ].forEach((value, index) =>
      view.setUint32(FRAME_METRICS_BYTES + index * 4, value, true),
    );
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(buf);
    const host = make(invoke);

    host.readFrameMetrics!();
    await flush();

    const snapshot = host.readFrameMetrics!() as NativeFrameMetricsSnapshot;
    expect(snapshot.tilesPainted).toBe(9);
    expect(snapshot.nativePresent).toEqual({
      presentToPresentMs: 16.6,
      betweenFramesMs: 1.1,
      nextDrawableMs: 2.2,
      renderMs: 3.3,
      presentMs: 10,
      presentedFrames: 42,
      missedDrawables: 1,
    });
    host.teardown();
  });

  /**
   * A reply without the block means "this host cannot tell you", which the
   * overlay must be able to distinguish from a canvas that presented no frames.
   * `null`, never a zeroed reading.
   */
  it('reports a missing present block as null, not as a zero frame time', async () => {
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValue(new ArrayBuffer(FRAME_METRICS_BYTES));
    const host = make(invoke);

    expect(
      (host.readFrameMetrics!() as NativeFrameMetricsSnapshot).nativePresent,
    ).toBeNull();
    await flush();
    expect(
      (host.readFrameMetrics!() as NativeFrameMetricsSnapshot).nativePresent,
    ).toBeNull();
    host.teardown();
  });

  it('sampleRegion reads a whole magnifier neighborhood in one ordered IPC call', async () => {
    const pixels = new Uint8Array(3 * 3 * 4);
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(pixels);
    const host = make(invoke);
    expect(await host.sampleRegion!(3, 4, 3, 3)).toEqual(pixels);
    expect(invoke).toHaveBeenCalledWith('sample_pixels', {
      x: 3,
      y: 4,
      w: 3,
      h: 3,
    });
    host.teardown();
  });

  it('samplePixel parses the 4 sampled bytes to RGBA 0-1', async () => {
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValue(new Uint8Array([255, 128, 0, 255]));
    const host = make(invoke);
    const px = await host.samplePixel(3, 4);
    expect(invoke).toHaveBeenCalledWith('sample_pixels', {
      x: 3,
      y: 4,
      w: 1,
      h: 1,
    });
    expect(px).not.toBeNull();
    expect(px!.r).toBeCloseTo(1);
    expect(px!.g).toBeCloseTo(128 / 255);
    expect(px!.b).toBeCloseTo(0);
    expect(px!.a).toBeCloseTo(1);
  });
});

describe('createTauriRenderCoreHost — addressed native export', () => {
  it.each(['node', 'region', 'pdf'] as const)(
    'flushes buffered scene deltas and waits for their ACK before %s export',
    async (kind) => {
      let releaseFrame!: (value: unknown) => void;
      const frame = new Promise((resolve) => {
        releaseFrame = resolve;
      });
      const reached: string[] = [];
      const invoke = vi.fn<TauriInvoke>((command) => {
        reached.push(command);
        if (command === 'frame_commit') return frame;
        if (command === 'export_node_pdf')
          return Promise.resolve(Uint8Array.from([3, 0, 0, 0, 0, 7]));
        if (command.startsWith('begin_export_')) return Promise.resolve(41);
        if (command === 'await_export')
          return Promise.resolve(Uint8Array.of(1, 3, 0, 7));
        return Promise.resolve(undefined);
      });
      const host = make(invoke);
      const applied = host.applyDeltas(new Uint8Array([1]).buffer);
      const ticket = host.exportTransport!.submit(
        kind === 'pdf'
          ? { kind, nodeId: 9, contentsOnly: true }
          : kind === 'node'
            ? {
                kind,
                nodeId: 9,
                scale: 1,
                format: 0,
                quality: 90,
                contentsOnly: true,
              }
            : {
                kind,
                viewportX: 0,
                viewportY: 0,
                scale: 1,
                width: 10,
                height: 10,
                dpr: 1,
                background: 0,
              },
      );
      await flush();
      expect(reached).toEqual(['frame_commit']);
      releaseFrame(0);
      await expect(applied).resolves.toBe(0);
      await expect(ticket.result).resolves.toMatchObject({ kind: 'completed' });
      expect(reached[1]).toBe(
        kind === 'pdf' ? 'export_node_pdf' : `begin_export_${kind}`,
      );
      host.teardown();
    },
  );

  it.each(['cancel', 'dispose'] as const)(
    'does not begin an export after %s while its scene ACK is outstanding',
    async (action) => {
      let release!: (status: number) => void;
      const frame = new Promise<number>((resolve) => {
        release = resolve;
      });
      const reached: string[] = [];
      const invoke = vi.fn<TauriInvoke>((command) => {
        reached.push(command);
        if (command === 'frame_commit') return frame;
        if (command === 'begin_export_node') return Promise.resolve(41);
        return Promise.resolve(Uint8Array.of(1, 3, 0, 7));
      });
      const host = make(invoke);
      host.applyDeltas(new Uint8Array([1]).buffer);
      const ticket = host.exportTransport!.submit({
        kind: 'node',
        nodeId: 9,
        scale: 1,
        format: 0,
        quality: 90,
        contentsOnly: true,
      });
      if (action === 'cancel') ticket.cancel();
      else host.exportTransport!.dispose();
      release(0);
      await ticket.result;
      expect(reached).toEqual(['frame_commit']);
      host.teardown();
    },
  );

  it('does not pin an export from a rejected buffered scene', async () => {
    const reached: string[] = [];
    const invoke = vi.fn<TauriInvoke>((command) => {
      reached.push(command);
      if (command === 'frame_commit') return Promise.resolve(-2);
      if (command === 'begin_export_node') return Promise.resolve(41);
      return Promise.resolve(Uint8Array.of(1, 3, 0, 7));
    });
    const host = make(invoke);
    const applied = host.applyDeltas(new Uint8Array([1]).buffer);
    const ticket = host.exportTransport!.submit({
      kind: 'node',
      nodeId: 9,
      scale: 1,
      format: 0,
      quality: 90,
      contentsOnly: true,
    });
    await expect(ticket.result).resolves.toMatchObject({ kind: 'failed' });
    await expect(applied).resolves.toBe(-2);
    expect(reached).toEqual(['frame_commit']);
    host.teardown();
  });

  it('retains scene rejection through state-only frames and permits an acknowledged replacement scene', async () => {
    let rejectDelta = true;
    const reached: string[] = [];
    const invoke = vi.fn<TauriInvoke>((command, args) => {
      reached.push(command);
      if (command === 'frame_commit') {
        const hasDelta = decodeFrame(args).some(
          (record) => record.tag === FRAME_RECORD.APPLY_DELTAS,
        );
        return Promise.resolve(hasDelta && rejectDelta ? -2 : 0);
      }
      if (command === 'begin_export_node') return Promise.resolve(41);
      return Promise.resolve(Uint8Array.of(1, 3, 0, 7));
    });
    const host = make(invoke);
    const delta = host.applyDeltas(new Uint8Array([1]).buffer);
    host.render(0, 16);
    await expect(delta).resolves.toBe(-2);
    host.setViewport(0, 0, 1, 100, 100, 1);
    host.render(1, 16);
    const request = {
      kind: 'node' as const,
      nodeId: 9,
      scale: 1,
      format: 0,
      quality: 90,
      contentsOnly: true,
    };
    await expect(
      host.exportTransport!.submit(request).result,
    ).resolves.toMatchObject({ kind: 'failed' });
    expect(reached).toEqual(['frame_commit', 'frame_commit']);
    rejectDelta = false;
    host.applyDeltas(new Uint8Array([2]).buffer);
    await expect(
      host.exportTransport!.submit(request).result,
    ).resolves.toMatchObject({ kind: 'completed' });
    expect(reached).toEqual([
      'frame_commit',
      'frame_commit',
      'frame_commit',
      'begin_export_node',
      'await_export',
    ]);
    host.teardown();
  });

  it('keeps direct PDF behind an unresolved ordered scene mutation', async () => {
    let releaseFrame!: (value: unknown) => void;
    const frame = new Promise((resolve) => {
      releaseFrame = resolve;
    });
    const reached: string[] = [];
    const invoke = vi.fn<TauriInvoke>((command) => {
      reached.push(command);
      if (command === 'frame_commit') return frame;
      // Framed as `[status u8][reportLen u32 LE][report][pdf]`,
      // so the degradation report reaches the caller with its own export.
      if (command === 'export_node_pdf')
        return Promise.resolve(
          Uint8Array.from([3, 2, 0, 0, 0, 0x5b, 0x5d, 7, 8]),
        );
      return Promise.resolve(undefined);
    });
    const host = make(invoke);

    const applied = host.applyDeltas(new Uint8Array([1]).buffer);
    host.render(0, 16);
    const pdf = host.exportTransport!.submit({
      kind: 'pdf',
      nodeId: 9,
      contentsOnly: false,
    });

    await flush();
    expect(reached).toEqual(['frame_commit']);
    releaseFrame(0);
    await applied;
    await expect(pdf.result).resolves.toEqual({
      kind: 'completed',
      bytes: Uint8Array.from([7, 8]),
      reportJson: '[]',
    });
    expect(reached).toEqual(['frame_commit', 'export_node_pdf']);
  });

  it.each([
    [
      7,
      {
        kind: 'resource-limit',
        limit: 'scene',
        detail: 'render-core PDF scene walk exceeded its export limit',
        // A terminal status carries the degradation report alongside it, and a
        // frame that produced no bytes has an empty one — the report travels
        // WITH the export it describes, including when the export failed.
        reportJson: '',
      },
    ],
    [
      8,
      {
        kind: 'failed',
        detail: 'render-core PDF export scene contains a cycle',
        reportJson: '',
      },
    ],
  ])(
    'publishes direct PDF terminal status %i from the Tauri frame',
    async (status, expected) => {
      const invoke = vi.fn<TauriInvoke>((command) =>
        command === 'export_node_pdf'
          ? Promise.resolve(Uint8Array.from([status, 0, 0, 0, 0]))
          : Promise.resolve(undefined),
      );
      const host = make(invoke);

      const pdf = host.exportTransport!.submit({
        kind: 'pdf',
        nodeId: 9,
        contentsOnly: false,
      });

      await expect(pdf.result).resolves.toEqual(expected);
    },
  );

  it('latches one fatal host notification when an accepted export loses its host', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>((command) => {
      if (command === 'begin_export_region') return Promise.resolve(43);
      if (command === 'await_export' || command === 'cancel_export') {
        return Promise.reject(new Error('host dead'));
      }
      return Promise.resolve(undefined);
    });
    const host = make(invoke, onHostDead);

    const ticket = host.exportTransport!.submit({
      kind: 'region',
      viewportX: 0,
      viewportY: 0,
      scale: 1,
      width: 100,
      height: 100,
      dpr: 1,
      background: 0xfafafa,
    });
    await expect(ticket.result).resolves.toMatchObject({ kind: 'failed' });
    await flush();

    expect(onHostDead).toHaveBeenCalledTimes(1);
    invoke.mockClear();
    requireCapability(host.setDebugTiles)(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('lets a frame commit and cancellation pass while an export wait is outstanding', async () => {
    let resolveAwait!: (value: unknown) => void;
    const reached: string[] = [];
    const invoke = vi.fn<TauriInvoke>((cmd) => {
      reached.push(cmd);
      if (cmd === 'begin_export_region') return Promise.resolve(41);
      if (cmd === 'await_export') {
        return new Promise((resolve) => {
          resolveAwait = resolve;
        });
      }
      if (cmd === 'cancel_export') return Promise.resolve(true);
      if (cmd === 'frame_commit') return Promise.resolve(0);
      return Promise.resolve(undefined);
    });
    const host = make(invoke);

    const ticket = host.exportTransport!.submit({
      kind: 'region',
      viewportX: 1,
      viewportY: 2,
      scale: 3,
      width: 400,
      height: 300,
      dpr: 2,
      background: 0xfafafa,
    });
    await flush();
    expect(reached).toEqual(['begin_export_region', 'await_export']);
    expect(invoke).toHaveBeenCalledWith('begin_export_region', {
      viewportX: 1,
      viewportY: 2,
      scale: 3,
      width: 400,
      height: 300,
      dpr: 2,
      backgroundRgb: 0xfafafa,
    });

    host.setViewport(1, 2, 3, 800, 600, 2);
    host.render(0, 16);
    ticket.cancel();
    await flush();

    expect(reached).toContain('frame_commit');
    expect(reached).toContain('cancel_export');

    resolveAwait(Uint8Array.of(1, 5, 0));
    await expect(ticket.result).resolves.toEqual({ kind: 'cancelled' });
  });
});

describe('createTauriRenderCoreHost — teardown', () => {
  it('teardown clears caches + latches dead WITHOUT calling onHostDead', async () => {
    const onHostDead = vi.fn();
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValue(new Uint8Array([1, 2, 3]));
    const host = make(invoke, onHostDead);
    host.layoutSnapshot(1);
    await flush();

    host.teardown();
    expect(onHostDead).not.toHaveBeenCalled();

    invoke.mockClear();
    host.setViewport(1, 2, 3, 4, 5, 6); // dead → no-op
    expect(invoke).not.toHaveBeenCalled();
    expect(host.layoutSnapshot(1)).toBeNull(); // caches cleared, no re-fetch when dead
    expect(invoke).not.toHaveBeenCalled();
    expect(await host.applyDeltas(new Uint8Array().buffer)).toBe(0);
  });

  it('does not dispatch queued commands after teardown and settles queued reads', async () => {
    // The command that holds the FIFO has to be one the host actually issues.
    // Per-frame pushes buffer instead of invoking, so the in-flight request is
    // the frame itself — and everything asked for after `render()` queues behind
    // it, unsent, which is exactly what teardown must not let out.
    let releaseFrame!: (value: unknown) => void;
    const frame = new Promise((resolve) => {
      releaseFrame = resolve;
    });
    const invoke = vi.fn<TauriInvoke>((command) =>
      command === 'frame_commit'
        ? frame
        : Promise.resolve(new Uint8Array([255, 0, 0, 255])),
    );
    const host = make(invoke);

    const delta = host.applyDeltas(new Uint8Array([1]).buffer);
    host.render(0, 16);
    const pixel = host.samplePixel(3, 4);
    requireCapability(host.setDebugTiles)(true);

    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledWith('frame_commit', expect.anything());
    host.teardown();
    releaseFrame(0);

    expect(await delta).toBe(0);
    await expect(pixel).resolves.toBeNull();
    await flush();
    // The queued read and toggle were dropped, not dispatched.
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('settles an active frame when teardown cannot wait for native IPC', async () => {
    const neverSettles = new Promise<unknown>(() => {});
    const invoke = vi.fn<TauriInvoke>(() => neverSettles);
    const host = make(invoke);
    const delta = host.applyDeltas(new Uint8Array([1]).buffer);
    let settlement: number | 'pending' = 'pending';
    void Promise.resolve(delta).then((status) => {
      settlement = status;
    });

    host.render(0, 16);
    host.teardown();
    await flush();

    expect(settlement).toBe(0);
  });

  it.each([
    {
      name: 'layout snapshots',
      start: (host: ReturnType<typeof make>) => host.layoutSnapshot(1),
      result: new Uint8Array([1, 2, 3]),
      read: (host: ReturnType<typeof make>) => host.layoutSnapshot(1),
      empty: null,
    },
    {
      name: 'frame metrics',
      start: (host: ReturnType<typeof make>) => host.readFrameMetrics!(),
      result: (() => {
        const bytes = new ArrayBuffer(FRAME_METRICS_BYTES);
        new DataView(bytes).setUint32(4, 9, true);
        return bytes;
      })(),
      read: (host: ReturnType<typeof make>) =>
        host.readFrameMetrics!().tilesPainted,
      empty: 0,
    },
  ])(
    'ignores late $name results after teardown',
    async ({ start, result, read, empty }) => {
      let resolveRead!: (value: unknown) => void;
      const invoke = vi.fn<TauriInvoke>(
        () =>
          new Promise((resolve) => {
            resolveRead = resolve;
          }),
      );
      const host = make(invoke);

      start(host);
      host.teardown();
      resolveRead(result);
      await flush();

      expect(read(host)).toEqual(empty);
      expect(invoke).toHaveBeenCalledOnce();
    },
  );

  it('does not touch the native layer after explicit teardown', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(undefined);
    const host = make(invoke);

    host.teardown();
    host.setCanvasActive(false);

    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('createTauriRenderCoreHost — layer lifecycle', () => {
  it('releases only its own activation when cleanup crosses a replacement host', async () => {
    let acknowledgeOld!: (owner: string) => void;
    const oldActivation = new Promise<string>((resolve) => {
      acknowledgeOld = resolve;
    });
    const invoke = vi
      .fn<TauriInvoke>()
      .mockReturnValueOnce(oldActivation)
      .mockResolvedValueOnce('2')
      .mockResolvedValue(undefined);
    const oldHost = make(invoke);
    const newHost = make(invoke);
    oldHost.setCanvasActive(true);
    newHost.setCanvasActive(true);
    oldHost.setCanvasActive(false);
    oldHost.teardown();
    await flush();
    expect(invoke).toHaveBeenCalledTimes(2);

    acknowledgeOld('1');
    await flush();
    expect(invoke).toHaveBeenLastCalledWith('set_canvas_active', {
      active: false,
      owner: '1',
    });
    newHost.setCanvasActive(false);
    await flush();
    expect(invoke).toHaveBeenLastCalledWith('set_canvas_active', {
      active: false,
      owner: '2',
    });
    newHost.teardown();
  });

  it('teardown releases a pending activation once, even before its reply', async () => {
    let acknowledge!: (owner: string) => void;
    const activation = new Promise<string>((resolve) => {
      acknowledge = resolve;
    });
    const invoke = vi
      .fn<TauriInvoke>()
      .mockReturnValueOnce(activation)
      .mockResolvedValue(undefined);
    const host = make(invoke);
    host.setCanvasActive(true);
    host.teardown();
    host.teardown();
    expect(invoke).toHaveBeenCalledTimes(1);
    acknowledge('1');
    await flush();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('set_canvas_active', {
      active: false,
      owner: '1',
    });
  });

  it('routes a late side activation ticket to its retired host after output recreation', async () => {
    let acknowledgeOld!: (owner: string) => void;
    const oldActivation = new Promise<string>((resolve) => {
      acknowledgeOld = resolve;
    });
    const oldInvoke = vi
      .fn<TauriInvoke>()
      .mockReturnValueOnce(oldActivation)
      .mockResolvedValue(null);
    const replacementInvoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValueOnce('9:1')
      .mockResolvedValue(null);
    const mainInvoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValueOnce('1')
      .mockResolvedValue(null);
    const create = (outputId: string, invoke: TauriInvoke) =>
      createTauriRenderCoreHost({
        outputId,
        invoke,
        textMeasurement: inertTextMeasurement(),
      });
    const oldSide = create('side-canvas', oldInvoke);
    const main = create('main-canvas', mainInvoke);
    oldSide.setCanvasActive(true);
    main.setCanvasActive(true);
    // The output owner closes this side after teardown and recreates its id.
    // This boundary verifies ticket routing; native rejects the retired lifetime.
    oldSide.teardown();
    const replacement = create('side-canvas', replacementInvoke);
    replacement.setCanvasActive(true);
    await flush();

    expect(oldInvoke).toHaveBeenCalledTimes(1);
    expect(replacementInvoke).toHaveBeenCalledTimes(1);
    expect(mainInvoke).toHaveBeenCalledTimes(1);
    acknowledgeOld('8:1');
    await flush();

    expect(oldInvoke).toHaveBeenCalledTimes(2);
    expect(oldInvoke).toHaveBeenLastCalledWith('set_canvas_active', {
      active: false,
      owner: '8:1',
    });
    expect(replacementInvoke).toHaveBeenCalledTimes(1);
    expect(mainInvoke).toHaveBeenCalledTimes(1);
    replacement.teardown();
    main.teardown();
    await flush();
    expect(replacementInvoke).toHaveBeenLastCalledWith('set_canvas_active', {
      active: false,
      owner: '9:1',
    });
    expect(mainInvoke).toHaveBeenLastCalledWith('set_canvas_active', {
      active: false,
      owner: '1',
    });
  });

  it('setCanvasActive fires set_canvas_active', () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue('1');
    const host = make(invoke);
    host.setCanvasActive(true);
    expect(invoke).toHaveBeenCalledWith('set_canvas_active', { active: true });
  });

  it('setCanvasActive STILL invokes after the host latches dead (other voids do not)', async () => {
    const onHostDead = vi.fn();
    const invoke = vi
      .fn<TauriInvoke>()
      .mockResolvedValueOnce('1')
      .mockRejectedValue(new Error('ipc down'));
    const host = make(invoke, onHostDead);
    host.setCanvasActive(true);
    await flush();

    // Latch dead via the first frame rejection.
    host.setBackground(0x111111, 0x222222, 1);
    host.render(0, 16);
    await flush();
    expect(onHostDead).toHaveBeenCalledTimes(1);

    invoke.mockClear();
    // A regular void is a no-op once dead; setCanvasActive is EXEMPT (it only
    // touches the main-thread layer, still valid) — the dispose `false` must
    // reach native or a stale Metal frame remains visible after renderer death.
    host.setViewport(1, 2, 3, 4, 5, 6);
    host.render(0, 16);
    expect(invoke).not.toHaveBeenCalled();
    host.setCanvasActive(false);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('set_canvas_active', {
      active: false,
      owner: '1',
    });
  });
});

describe('createTauriRenderCoreHost — queue coalescing', () => {
  /**
   * `resize_surface` and state-only frames are total-state pushes, so queued
   * state logs can be compacted without changing the final state.
   *
   * A `frame_commit` carrying an incremental delta remains a barrier: dropping
   * or reordering one loses authored edits.
   */
  function withBlockedQueue(onNativeQueueAdmission?: (sample: NativeQueueAdmission) => void) {
    let release!: (value: unknown) => void;
    const blocked = new Promise((resolve) => {
      release = resolve;
    });
    const calls: Array<[string, unknown]> = [];
    let blockedOnce = false;
    const invoke = vi.fn<TauriInvoke>((cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === 'frame_commit' && !blockedOnce) {
        blockedOnce = true;
        return blocked;
      }
      return Promise.resolve(cmd === 'frame_commit' ? 0 : undefined);
    });
    const host = createTauriRenderCoreHost({ invoke, onNativeQueueAdmission, textMeasurement: inertTextMeasurement() });
    // Ship a frame that blocks the queue; everything after it waits behind.
    host.setViewport(0, 0, 1, 800, 600, 2);
    host.render(0, 16);
    return { host, calls, release };
  }

  it('keeps only the latest positive split geometry and camera while a frame is pending', async () => {
    const { host, calls, release } = withBlockedQueue();
    for (const width of [100, 800, 200, 700, 340, 350]) {
      requireCapability(host.resizeSurface)(width * 2, 1128);
      host.setViewport(10, 20, 1.5, width, 564, 2);
      host.render(0, 16);
      requireCapability(host.setCanvasRect)({
        x: 912 - width,
        y: 54,
        width,
        height: 564,
        dpr: 2,
        viewportWidth: 1024,
        viewportHeight: 768,
        contentAnchor: 'right',
      });
      // Individual event tasks arrive while the original native frame remains blocked.
      await flush();
    }
    expect(
      calls.filter(([command]) => command === 'resize_surface'),
    ).toHaveLength(0);
    release(0);
    await flush();
    expect(
      calls
        .filter(([command]) => command === 'resize_surface')
        .map(([, args]) => args),
    ).toEqual([{ width: 700, height: 1128 }]);
    expect(
      calls
        .filter(([command]) => command === 'set_canvas_output_rect')
        .map(([, args]) => args),
    ).toEqual([
      {
        rect: {
          x: 562,
          y: 54,
          width: 350,
          height: 564,
          dpr: 2,
          viewportWidth: 1024,
          viewportHeight: 768,
          contentAnchor: 'right',
        },
      },
    ]);
    host.teardown();
  });

  it.each([
    'delta',
    'chrome',
    'modifier',
    'clean',
    'visibility',
    'font',
    'asset',
    'animation',
    'read',
  ] as const)(
    'preserves the %s barrier between pending geometry segments',
    async (barrier) => {
      const { host, calls, release } = withBlockedQueue();
      const geometry = (width: number) => {
        requireCapability(host.resizeSurface)(width * 2, 1128);
        host.setViewport(10, 20, 1.5, width, 564, 2);
        host.render(0, 16);
        requireCapability(host.setCanvasRect)({
          x: 912 - width,
          y: 54,
          width,
          height: 564,
          dpr: 2,
          viewportWidth: 1024,
          viewportHeight: 768,
        });
      };
      geometry(100);
      let delta: number | Promise<number> | undefined;
      if (barrier === 'delta')
        delta = host.applyDeltas(new Uint8Array([1, 2, 3]).buffer);
      else if (barrier === 'chrome') host.setChrome(new Uint8Array([0, 0]));
      else if (barrier === 'modifier') host.setModifier(7, 1, 2);
      else if (barrier === 'clean') host.cleanModifiers();
      else if (barrier === 'visibility') host.setCanvasActive(false);
      else if (barrier === 'font')
        host.registerFont(1, 1, new Uint8Array([1]), {
          weight: 400,
          italic: false,
        });
      else if (barrier === 'asset') host.registerAsset(1, new Uint8Array([2]));
      else if (barrier === 'animation')
        host.registerAnimationClip(1, new Uint8Array([2]));
      else void host.samplePixel(1, 2);
      if (['delta', 'chrome', 'modifier', 'clean'].includes(barrier))
        host.render(0, 16);
      geometry(200);
      geometry(350);
      release(0);
      await flush();
      await flush();
      if (delta !== undefined) expect(await delta).toBe(0);
      expect(
        calls
          .filter(([command]) => command === 'resize_surface')
          .map(([, args]) => args),
      ).toEqual([
        { width: 200, height: 1128 },
        { width: 700, height: 1128 },
      ]);
      const frames = calls
        .filter(([command]) => command === 'frame_commit')
        .flatMap(([, body]) => decodeFrame(body));
      if (barrier === 'delta')
        expect(
          frames
            .filter((record) => record.tag === FRAME_RECORD.APPLY_DELTAS)
            .map((record) => [...record.body]),
        ).toEqual([[1, 2, 3]]);
      if (barrier === 'clean')
        expect(
          frames.filter(
            (record) => record.tag === FRAME_RECORD.CLEAN_MODIFIERS,
          ),
        ).toHaveLength(1);
      host.teardown();
    },
  );

  it('collapses superseded resize_surface pushes into the newest size', async () => {
    const { host, calls, release } = withBlockedQueue();

    requireCapability(host.resizeSurface)(100, 100);
    requireCapability(host.resizeSurface)(200, 200);
    requireCapability(host.resizeSurface)(300, 300);

    release(0);
    await flush();

    expect(
      calls.filter(([c]) => c === 'resize_surface').map(([, a]) => a),
    ).toEqual([{ width: 300, height: 300 }]);
  });

  it('delivers the latest camera and shader pointer after a stall across mixed camera frames', async () => {
    const admissions: NativeQueueAdmission[] = [];
    const { host, calls, release } = withBlockedQueue(sample => admissions.push(sample));
    // A zoom anchored under the pointer can leave its world position unchanged.
    // Pan, zoom and chrome updates may therefore alternate frame layouts.
    for (let point = 1; point <= 100; point++) {
      host.setViewport(point, 0, 1, 800, 600, 2);
      if (point % 2 === 1) requireCapability(host.setProgramPointer)(point, 0, 1);
      host.render(0, 16);
    }
    expect(admissions.filter(s => s.hasCamera)).toHaveLength(101);
    expect(admissions.filter(s => s.replacedCamera)).toHaveLength(99);
    expect(Math.max(...admissions.map(s => s.depth))).toBe(2);
    expect(calls.filter(([cmd]) => cmd === 'frame_commit')).toHaveLength(1);
    const decodeReply = vi.spyOn(frameCodec, 'decodeFrameCommitReply');
    release(0);
    await flush();
    const frames = calls.filter(([command]) => command === 'frame_commit');
    const replyDecodes = decodeReply.mock.calls.length;
    decodeReply.mockRestore();
    expect(replyDecodes).toBe(frames.length);
    expect(frames).toHaveLength(2);
    const records = decodeFrame(frames[1]![1]);
    expect(f32s(records[0]!)[0]).toBe(100);
    expect(records[1]?.tag).toBe(FRAME_RECORD.SET_PROGRAM_POINTER);
    expect(f32s(records[1]!)[0]).toBe(99);
    host.teardown();
  });

  it('continues delivering camera changes while a 16 ms input stream outruns 17 ms acknowledgements', async () => {
    vi.useFakeTimers();
    try {
      const applied: number[] = [];
      const host = make((cmd, args) => {
        if (cmd !== 'frame_commit') return Promise.resolve(undefined);
        const x = f32s(decodeFrame(args)[0]!)[0]!;
        return new Promise(resolve => setTimeout(() => {
          applied.push(x);
          resolve(0);
        }, 17));
      });
      for (let x = 1; x <= 120; x++) {
        host.setViewport(x, 0, 1, 800, 600, 2);
        host.render(0, 16);
        await vi.advanceTimersByTimeAsync(16);
        if (x % 10 === 0) expect(applied.at(-1)).toBeGreaterThanOrEqual(x - 2);
      }
      await vi.advanceTimersByTimeAsync(34);
      expect(applied.at(-1)).toBe(120);
      expect(applied.length).toBeLessThan(120);
      expect(applied.length).toBeGreaterThan(110);
      expect(applied).toEqual([...new Set(applied)].sort((a, b) => a - b));
      host.teardown();
    } finally {
      vi.useRealTimers();
    }
  });

  it('collapses queued viewport-only frames into the newest camera state', async () => {
    const { host, calls, release } = withBlockedQueue();

    host.setViewport(1, 10, 1, 800, 600, 2);
    host.render(0, 16);
    host.setViewport(2, 20, 1, 800, 600, 2);
    host.render(0, 16);
    host.setViewport(3, 30, 1, 800, 600, 2);
    host.render(0, 16);

    release(0);
    await flush();
    await flush();

    const frames = calls.filter(([c]) => c === 'frame_commit');
    expect(frames).toHaveLength(2);
    const [viewport] = decodeFrame(frames[1]?.[1]);
    expect(viewport?.tag).toBe(FRAME_RECORD.SET_VIEWPORT);
    expect(f32s(viewport!)).toEqual([3, 30, 1, 800, 600, 2]);
  });

  it('compacts queued modifier frames to their equivalent latest state', async () => {
    const { host, calls, release } = withBlockedQueue();

    host.setModifier(7, 1, 2);
    host.setModifier(8, 3, 4);
    host.render(0, 16);
    host.setModifier(7, 5, 6);
    host.setViewport(30, 40, 2, 800, 600, 2);
    host.render(0, 16);

    release(0);
    await flush();
    await flush();

    const frames = calls.filter(([c]) => c === 'frame_commit');
    expect(frames).toHaveLength(2);
    const records = decodeFrame(frames[1]?.[1]);
    expect(records.map((record) => record.tag)).toEqual([
      FRAME_RECORD.SET_VIEWPORT,
      FRAME_RECORD.SET_MODIFIER,
      FRAME_RECORD.SET_MODIFIER,
    ]);
    expect(idAndF32s(records[1]!)).toEqual([7, 5, 6]);
    expect(idAndF32s(records[2]!)).toEqual([8, 3, 4]);
  });

  it('treats cleanModifiers as a reset while compacting queued state', async () => {
    const { host, calls, release } = withBlockedQueue();

    host.setModifier(7, 1, 2);
    host.render(0, 16);
    host.cleanModifiers();
    host.setModifier(8, 3, 4);
    host.render(0, 16);

    release(0);
    await flush();
    await flush();

    const frames = calls.filter(([c]) => c === 'frame_commit');
    expect(frames).toHaveLength(2);
    const records = decodeFrame(frames[1]?.[1]);
    expect(records.map((record) => record.tag)).toEqual([
      FRAME_RECORD.CLEAN_MODIFIERS,
      FRAME_RECORD.SET_MODIFIER,
    ]);
    expect(idAndF32s(records[1]!)).toEqual([8, 3, 4]);
  });

  it('never compacts across incremental delta frames', async () => {
    const { host, calls, release } = withBlockedQueue();

    host.applyDeltas(new Uint8Array([2]).buffer);
    host.render(0, 16);
    host.applyDeltas(new Uint8Array([3]).buffer);
    host.render(0, 16);

    release(0);
    await flush();
    await flush();

    // Three frames issued, three delivered: an incremental delta is a diff, not a
    // snapshot, so a dropped frame loses those edits for good.
    const frames = calls.filter(([c]) => c === 'frame_commit');
    expect(frames).toHaveLength(3);
    expect(decodeFrame(frames[1]?.[1]).map((r) => Array.from(r.body))).toEqual([
      [2],
    ]);
    expect(decodeFrame(frames[2]?.[1]).map((r) => Array.from(r.body))).toEqual([
      [3],
    ]);
  });
});

describe('createTauriRenderCoreHost — frame batching (atomicity)', () => {
  /**
   * THE BUG THIS PINS. Every per-frame command used to be its own IPC message,
   * and the TS queue sends the next one only after the previous round-trip
   * settles. The Rust render loop arms `dirty` on each message individually and
   * paints as soon as its queue is empty — which it is, in every one of those
   * gaps. So it painted a frame between `apply_deltas` and `clean_modifiers`:
   * the committed transform had already advanced to the drop position while the
   * gesture overlay still carried the full drag delta, drawing the node at
   * `target + delta` for one frame before it snapped back. On a long drag the
   * element left its spot entirely — read as "it disappears and reappears".
   *
   * No ordering of two messages fixes this (swapping them jumps to the START
   * position instead). The frame must arrive as ONE message, so no intermediate
   * state is observable at all.
   */
  function frameHost() {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    return { invoke, host: make(invoke) };
  }

  it('buffers the per-frame commands and sends nothing until render', () => {
    const { invoke, host } = frameHost();

    host.applyDeltas(new Uint8Array([1, 2, 3]).buffer);
    host.setViewport(1, 2, 3, 800, 600, 2);
    host.setChrome(new Uint8Array([9, 9]));
    host.setBackground(0x111111, 0x222222, 1);
    host.setModifier(7, 5, 6);
    host.cleanModifiers();

    // Mid-frame there is NOTHING on the wire — that is the whole point: the
    // render thread cannot observe a half-applied frame it never received.
    expect(invoke).not.toHaveBeenCalled();
  });

  it('flushes the whole frame as a single frame_commit on render', () => {
    const { invoke, host } = frameHost();

    host.applyDeltas(new Uint8Array([1, 2, 3]).buffer);
    host.setViewport(1, 2, 3, 800, 600, 2);
    host.setModifier(7, 5, 6);
    host.cleanModifiers();
    host.render(0, 16);

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0]?.[0]).toBe('frame_commit');
  });

  it('sends nothing on a render whose frame pushed no state', () => {
    const { invoke, host } = frameHost();

    // The engine's per-frame dedup means a settled canvas pushes nothing at all.
    // An empty frame must not become an empty IPC round-trip.
    host.render(0, 16);

    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps out-of-band commands off the frame buffer', async () => {
    const { invoke, host } = frameHost();

    // These are NOT part of a TS frame: the surface size is OS-driven (it must
    // repaint DURING a window drag, not wait for a frame), and font/asset bytes
    // must land before any frame whose delta references them.
    requireCapability(host.resizeSurface)(1600, 1200);
    host.registerFont(1, 1, new Uint8Array([1]), {
      weight: 400,
      italic: false,
    });
    await flush();

    expect(invoke.mock.calls.map((c) => c[0])).toEqual([
      'resize_surface',
      'register_font',
    ]);
  });

  it('resolves the applyDeltas status from the flushed frame reply', async () => {
    const invoke = vi.fn<TauriInvoke>().mockResolvedValue(0);
    const host = make(invoke);

    const status = host.applyDeltas(new Uint8Array([1]).buffer);
    host.render(0, 16);

    // The engine tracks this promise for its delta-recovery ladder, so batching
    // must not strand it — the frame reply carries the delta's status code.
    await expect(Promise.resolve(status)).resolves.toBe(0);
  });
});

describe('production resource budget lifecycle', () => {
  it('orders quota intents as barriers and rejects a late owner receipt after teardown', async () => {
    const calls: string[] = [];
    let complete: (value: unknown) => void = () => {};
    const invoke: TauriInvoke = async (command) => {
      calls.push(command);
      if (command === 'claim_canvas_resource_budget')
        return new Promise((resolve) => {
          complete = resolve;
        });
      return null;
    };
    const host = make(invoke);
    const read = host.resourceBudget!.read();
    await flush();
    expect(calls).toContain('claim_canvas_resource_budget');
    host.teardown();
    complete({});
    await expect(read).rejects.toThrow();
  });
});

it('does not enqueue an obsolete hidden-cache discard after returning while native ownership is pending', async () => {
  const calls: Array<{ command: string; args: unknown }> = [];
  let releaseClaim: (value: unknown) => void = () => {};
  const host = make(async (command, args) => {
    calls.push({ command, args });
    if (command === 'claim_canvas_resource_budget')
      return new Promise((resolve) => {
        releaseClaim = resolve;
      });
    return command === 'discard_canvas_derived_resources' ? snapshot : null;
  });
  host.setCanvasActive(false);
  const discard = host.resourceBudget!.discardDerived();
  await flush();
  expect(
    calls.some((call) => call.command === 'claim_canvas_resource_budget'),
  ).toBe(true);
  host.setCanvasActive(true);
  const snapshot = {
    hostInstance: 'owner-1',
    revision: 0,
    referenceTargetBytes: 100,
    representableMinimumBytes: 10,
    configuredTargetBytes: 100,
    cacheLimitBytes: 0,
    tilePoolBytes: 0,
    cpuDecodedLimitBytes: 0,
    retainedTextLimitBytes: 0,
    contextBudgetedBytes: 0,
    contextPurgeableBytes: 0,
    externalEffectBytes: 0,
    cpuEncodedBytesEstimate: 0,
    cpuRgbaBytesEstimate: 0,
    deviceResidentBytes: null,
    pinnedBytes: null,
    inFlightBytes: null,
    reclaimedBytes: null,
    gpuCompleted: null,
  };
  releaseClaim(snapshot);
  await discard;
  expect(
    calls.filter((call) => call.command === 'set_canvas_active').at(-1)?.args,
  ).toEqual({ active: true });
  expect(
    calls.some((call) => call.command === 'discard_canvas_derived_resources'),
  ).toBe(false);
  host.teardown();
});

describe('animation resource ordering', () => {
  it('waits for registration acknowledgment before the dependent frame', async () => {
    let acknowledge!: () => void;
    const calls: string[] = [];
    const invoke: TauriInvoke = async (command) => {
      calls.push(command);
      if (command === 'register_animation_clip')
        await new Promise<void>((resolve) => {
          acknowledge = resolve;
        });
      return 0 as never;
    };
    const host = make(invoke);
    host.registerAnimationClip(9, new Uint8Array([1, 2]));
    host.setChrome(new Uint8Array([3]));
    host.render(0, 16);
    await flush();
    expect(calls).toEqual(['register_animation_clip']);
    acknowledge();
    await flush();
    expect(calls.indexOf('frame_commit')).toBeGreaterThan(
      calls.indexOf('register_animation_clip'),
    );
    host.teardown();
  });
  it('latches host death from animation registration and suppresses later frames', async () => {
    const dead = vi.fn();
    const invoke = vi.fn(async () => {
      throw new Error('render host is dead');
    });
    const host = make(invoke, dead);
    host.registerAnimationClip(9, new Uint8Array([1]));
    await flush();
    host.setChrome(new Uint8Array([3]));
    host.render(0, 16);
    await flush();
    expect(dead).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls).toHaveLength(1);
    host.teardown();
  });
});

describe('tauriRenderCoreHost program definitions', () => {
  it('sends the registration payload raw, ordered before the frame that uses it', async () => {
    const calls: Array<{ command: string; args: unknown }> = [];
    const invoke: TauriInvoke = async (command, args) => {
      calls.push({ command, args });
      return 0 as never;
    };
    const host = make(invoke);
    const payload = new Uint8Array([3, 0, 0, 0, 1, 0, 0, 0]);
    host.registerProgram!(payload);
    host.setChrome(new Uint8Array([3]));
    host.render(0, 16);
    host.unregisterProgram!(3);
    await flush();
    const commands = calls.map((call) => call.command);
    expect(commands.indexOf('register_program')).toBeLessThan(
      commands.indexOf('frame_commit'),
    );
    expect(calls.find((c) => c.command === 'register_program')!.args).toEqual(
      payload,
    );
    expect(calls.find((c) => c.command === 'unregister_program')!.args).toEqual(
      { id: 3 },
    );
    host.teardown();
  });
});
