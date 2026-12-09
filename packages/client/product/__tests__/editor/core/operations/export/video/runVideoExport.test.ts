import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createExportReportBuilder,
  exportError,
  exportOk,
  type ExportResult,
} from '@repo/engine/export';
import type { ExportNodeOptions } from '@repo/renderer';
import {
  runVideoExport,
  VIDEO_FRAME_LIMITS,
  type VideoExportDeps,
  type VideoExportInput,
} from '@/features/editor/core/operations/export/video/runVideoExport';
import type {
  Mp4Encoder,
  Mp4EncoderOptions,
} from '@/features/editor/core/operations/export/video/encodeMp4';

const report = createExportReportBuilder().build();
const BACKGROUND = '#fafafa';

/** A graph holding one frame of the given size, named `Launch`. */
function sceneWith(width: number, height: number) {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('frame', { transform: { x: 0, y: 0, width, height } }),
    id: 'f',
    name: 'Launch',
  });
  return graph;
}

/** Every pixel of frame `i` carries `i` in its red channel and full alpha. */
function frameIndexPixels(width: number, height: number, index: number) {
  const bytes = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    bytes[p * 4] = index;
    bytes[p * 4 + 3] = 255;
  }
  return bytes;
}

/**
 * A channel that answers each timed rgba export with pixels coloured by the
 * frame index it implies (`time · fps`), at a fixed device size.
 */
function fakeChannel(width: number, height: number, fps: number) {
  const calls: ExportNodeOptions[] = [];
  const exportNode = vi.fn(
    async (_nodeId: string, opts: ExportNodeOptions): Promise<ExportResult> => {
      calls.push(opts);
      const time = opts.format === 'pdf' ? 0 : (opts.time ?? 0);
      const index = Math.round(time * fps);
      return exportOk(frameIndexPixels(width, height, index), report, {
        deviceLeft: 0,
        deviceTop: 0,
        deviceWidth: width,
        deviceHeight: height,
      });
    },
  );
  return { channel: { exportNode }, calls, exportNode };
}

interface RecordedFrame {
  rgba: Uint8Array;
  timestampUs: number;
}

/** An encoder that records what it was given. */
function fakeEncoder() {
  const frames: RecordedFrame[] = [];
  const created: Mp4EncoderOptions[] = [];
  let finished = 0;
  let closed = 0;
  const encoder: Mp4Encoder = {
    addFrame: async (rgba, timestampUs) => {
      frames.push({ rgba: rgba.slice(), timestampUs });
    },
    finish: async () => {
      finished++;
      return new Uint8Array([0x6d, 0x70, 0x34]);
    },
    close: () => {
      closed++;
    },
  };
  const createEncoder = vi.fn(async (options: Mp4EncoderOptions) => {
    created.push(options);
    return encoder;
  });
  return {
    createEncoder,
    frames,
    created,
    get finished() {
      return finished;
    },
    get closed() {
      return closed;
    },
  };
}

function input(overrides: Partial<VideoExportInput> = {}): VideoExportInput {
  return { nodeId: 'f', durationS: 1, fps: 24, scale: 1, ...overrides };
}

describe('runVideoExport', () => {
  it('exports round(duration·fps) frames, frame i at time i/fps, timestamps in µs', async () => {
    const { channel, calls } = fakeChannel(4, 4, 30);
    const encoder = fakeEncoder();
    const deps: VideoExportDeps = {
      background: BACKGROUND,
      graph: sceneWith(4, 4),
      channel,
      createEncoder: encoder.createEncoder,
    };

    const result = await runVideoExport(
      input({ durationS: 0.5, fps: 30 }),
      deps,
    );

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(15);
    calls.forEach((opts, i) => {
      expect(opts.format).toBe('rgba');
      expect(opts.format === 'pdf' ? null : opts.time).toBe(i / 30);
    });
    expect(encoder.frames.map((f) => f.timestampUs)).toEqual(
      Array.from({ length: 15 }, (_, i) => Math.round((i * 1e6) / 30)),
    );
    // Each encoded frame is the pixels the channel drew at that frame's time.
    encoder.frames.forEach((frame, i) => expect(frame.rgba[0]).toBe(i));
    expect(encoder.created).toEqual([{ width: 4, height: 4, fps: 30 }]);
    expect(encoder.finished).toBe(1);
  });

  it('returns the named MP4 with exact scale, dimensions, and encoder limits', async () => {
    const { channel, calls } = fakeChannel(2, 2, 24);
    const encoder = fakeEncoder();
    const result = await runVideoExport(input({ scale: 2 }), {
      background: BACKGROUND,
      graph: sceneWith(1, 1),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.ok).toBe(true);
    expect(result.data?.filename).toBe('Launch.mp4');
    expect(result.data?.bytes).toEqual(new Uint8Array([0x6d, 0x70, 0x34]));
    const opts = calls[0]!;
    expect(opts.scale).toBe(2);
    expect(opts.format === 'pdf' ? null : opts.bounds).toEqual({
      width: 1,
      height: 1,
    });
    expect(opts.limits).toBe(VIDEO_FRAME_LIMITS);
    expect(VIDEO_FRAME_LIMITS.maxBytes).toBeGreaterThanOrEqual(3840 * 3840 * 4);
    expect(VIDEO_FRAME_LIMITS.maxPixels).toBeGreaterThanOrEqual(3840 * 3840);
  });

  it('pads an odd frame to even size without stretching its content', async () => {
    const width = 391;
    const height = 845;
    const graph = sceneWith(width, height);
    // A frame whose every pixel encodes its own (x, y), so a stretch would move
    // values and a pad leaves them where they were.
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        pixels[o] = x & 0xff;
        pixels[o + 1] = y & 0xff;
        pixels[o + 2] = (x >> 8) | ((y >> 8) << 4);
        pixels[o + 3] = 255;
      }
    }
    const channel = {
      exportNode: vi.fn(async () =>
        exportOk(pixels, report, {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: width,
          deviceHeight: height,
        }),
      ),
    };
    const encoder = fakeEncoder();

    const result = await runVideoExport(input({ durationS: 0.5, fps: 24 }), {
      background: '#336699',
      graph,
      channel,
      createEncoder: encoder.createEncoder,
    });

    expect(result.ok).toBe(true);
    expect(encoder.created[0]).toEqual({ width: 392, height: 846, fps: 24 });
    const frame = encoder.frames[0]!.rgba;
    expect(frame.length).toBe(392 * 846 * 4);
    for (const [x, y] of [
      [0, 0],
      [390, 0],
      [0, 844],
      [390, 844],
      [195, 422],
    ] as const) {
      const o = (y * 392 + x) * 4;
      expect([frame[o], frame[o + 1], frame[o + 2], frame[o + 3]]).toEqual([
        x & 0xff,
        y & 0xff,
        (x >> 8) | ((y >> 8) << 4),
        255,
      ]);
    }
    // The padding column and row are the page background, not content copies.
    for (const [x, y] of [
      [391, 0],
      [391, 845],
      [0, 845],
    ] as const) {
      const o = (y * 392 + x) * 4;
      expect([frame[o], frame[o + 1], frame[o + 2], frame[o + 3]]).toEqual([
        0x33, 0x66, 0x99, 255,
      ]);
    }
  });

  it('composites every frame over the page background', async () => {
    // One transparent pixel, one half-transparent red, one opaque blue.
    const pixels = new Uint8Array([
      200, 10, 10, 0, 255, 0, 0, 128, 0, 0, 255, 255, 0, 0, 0, 0,
    ]);
    const channel = {
      exportNode: vi.fn(async () =>
        exportOk(pixels, report, {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        }),
      ),
    };
    const encoder = fakeEncoder();
    const result = await runVideoExport(input({ durationS: 0.5 }), {
      background: '#ffffff',
      graph: sceneWith(2, 2),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.ok).toBe(true);
    expect([...encoder.frames[0]!.rgba]).toEqual([
      255, 255, 255, 255, 255, 127, 127, 255, 0, 0, 255, 255, 255, 255, 255,
      255,
    ]);
  });

  it('exports twelve still frames at 24 fps and reports exact progress for each frame', async () => {
    // A channel that ignores time entirely: every frame is the same picture.
    const still = frameIndexPixels(2, 2, 7);
    const channel = {
      exportNode: vi.fn(async () =>
        exportOk(still, report, {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        }),
      ),
    };
    const encoder = fakeEncoder();
    const progress: Array<[number, number]> = [];
    const result = await runVideoExport(
      input({
        durationS: 0.5,
        fps: 24,
        onProgress: (done, total) => progress.push([done, total]),
      }),
      {
        background: BACKGROUND,
        graph: sceneWith(2, 2),
        channel,
        createEncoder: encoder.createEncoder,
      },
    );
    expect(result.ok).toBe(true);
    expect(channel.exportNode).toHaveBeenCalledTimes(12);
    expect(encoder.frames).toHaveLength(12);
    expect(encoder.frames.every((frame) => frame.rgba[0] === 7)).toBe(true);
    expect(progress).toEqual(
      Array.from({ length: 12 }, (_, index) => [index + 1, 12]),
    );
    expect(encoder.finished).toBe(1);
  });

  it.each([0, 2])(
    'refuses an incomplete frame at index %i without saving a partial video',
    async (badIndex) => {
      const { channel, exportNode } = fakeChannel(2, 2, 24);
      const normalExport = exportNode.getMockImplementation()!;
      const omitted = createExportReportBuilder()
        .add({
          kind: 'omitted',
          nodeId: 'f',
          reason: { code: 'effect-rasterization-failed' },
        })
        .build();
      let index = 0;
      exportNode.mockImplementation(async (nodeId, options) => {
        const frame = await normalExport(nodeId, options);
        return frame.ok && index++ === badIndex
          ? { ...frame, report: omitted }
          : frame;
      });
      const encoder = fakeEncoder();
      const result = await runVideoExport(input({ durationS: 0.5 }), {
        background: BACKGROUND,
        graph: sceneWith(2, 2),
        channel,
        createEncoder: encoder.createEncoder,
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'video-frame-failed' },
      });
      expect(result.data).toBeUndefined();
      expect(exportNode).toHaveBeenCalledTimes(badIndex + 1);
      expect(encoder.frames).toHaveLength(badIndex);
      expect(encoder.finished).toBe(0);
      expect(encoder.closed).toBe(badIndex === 0 ? 0 : 1);
    },
  );

  it('cancel stops requesting frames, closes the encoder and returns no bytes', async () => {
    const controller = new AbortController();
    const { channel, exportNode } = fakeChannel(2, 2, 24);
    const encoder = fakeEncoder();
    const progress: number[] = [];

    const result = await runVideoExport(
      input({
        durationS: 1,
        fps: 24,
        signal: controller.signal,
        onProgress: (done) => {
          progress.push(done);
          if (done === 3) controller.abort();
        },
      }),
      {
        background: BACKGROUND,
        graph: sceneWith(2, 2),
        channel,
        createEncoder: encoder.createEncoder,
      },
    );

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('export-cancelled');
    expect(result.data).toBeUndefined();
    expect(exportNode).toHaveBeenCalledTimes(3);
    expect(encoder.finished).toBe(0);
    expect(encoder.closed).toBe(1);
  });

  it.each(['addFrame', 'finish'] as const)(
    'cancel closes an encoder blocked in %s and returns no file',
    async (phase) => {
      const controller = new AbortController();
      const { channel } = fakeChannel(2, 2, 24);
      let entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let release!: () => void;
      const block = () => {
        entered();
        return new Promise<void>((_resolve, reject) => {
          release = () => reject(new Error('encoder was closed'));
        });
      };
      const close = vi.fn(() => release());
      const pending = runVideoExport(
        input({ durationS: 0.5, signal: controller.signal }),
        {
          background: BACKGROUND,
          graph: sceneWith(2, 2),
          channel,
          createEncoder: async () => ({
            addFrame: phase === 'addFrame' ? block : async () => {},
            finish: async () => {
              if (phase === 'finish') await block();
              return new Uint8Array([1]);
            },
            close,
          }),
        },
      );
      await started;
      controller.abort();
      const closedOnAbort = close.mock.calls.length;
      // Release the old implementation too, so a failing test leaves no pending work.
      release();
      const result = await pending;
      expect(closedOnAbort).toBe(1);
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'export-cancelled' },
      });
      expect(result.data).toBeUndefined();
      expect(close).toHaveBeenCalledTimes(1);
    },
  );

  it('closes a late-created encoder after cancellation without encoding or returning a file', async () => {
    const controller = new AbortController();
    const { channel } = fakeChannel(2, 2, 24);
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let complete!: (encoder: Mp4Encoder) => void;
    const encoder: Mp4Encoder = {
      addFrame: vi.fn(async () => {}),
      finish: vi.fn(async () => new Uint8Array([1])),
      close: vi.fn(),
    };
    const pending = runVideoExport(input({ signal: controller.signal }), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: async () => {
        entered();
        return new Promise<Mp4Encoder>((resolve) => {
          complete = resolve;
        });
      },
    });
    await started;
    controller.abort();
    complete(encoder);
    const result = await pending;
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'export-cancelled' },
    });
    expect(result.data).toBeUndefined();
    expect(encoder.addFrame).not.toHaveBeenCalled();
    expect(encoder.finish).not.toHaveBeenCalled();
    expect(encoder.close).toHaveBeenCalledTimes(1);
  });

  it('a channel that answers cancelled mid-export is a cancel, not a failure', async () => {
    const controller = new AbortController();
    let n = 0;
    const channel = {
      exportNode: vi.fn(async (): Promise<ExportResult> => {
        n++;
        if (n === 2) {
          controller.abort();
          return exportError({ kind: 'cancelled' }, report);
        }
        return exportOk(frameIndexPixels(2, 2, 0), report, {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        });
      }),
    };
    const encoder = fakeEncoder();
    const result = await runVideoExport(input({ signal: controller.signal }), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.error?.code).toBe('export-cancelled');
    expect(channel.exportNode).toHaveBeenCalledTimes(2);
    expect(encoder.closed).toBe(1);
  });

  it('an already aborted signal requests no frame', async () => {
    const controller = new AbortController();
    controller.abort();
    const { channel, exportNode } = fakeChannel(2, 2, 24);
    const encoder = fakeEncoder();
    const result = await runVideoExport(input({ signal: controller.signal }), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.error?.code).toBe('export-cancelled');
    expect(exportNode).not.toHaveBeenCalled();
    expect(encoder.createEncoder).not.toHaveBeenCalled();
  });

  it('a failed frame export surfaces one error, stops, and closes the encoder', async () => {
    let n = 0;
    const channel = {
      exportNode: vi.fn(async (): Promise<ExportResult> => {
        n++;
        if (n === 4)
          return exportError({ kind: 'failed', detail: 'boom' }, report);
        return exportOk(frameIndexPixels(2, 2, 0), report, {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        });
      }),
    };
    const encoder = fakeEncoder();
    const result = await runVideoExport(input(), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('video-frame-failed');
    expect(result.data).toBeUndefined();
    expect(channel.exportNode).toHaveBeenCalledTimes(4);
    expect(encoder.finished).toBe(0);
    expect(encoder.closed).toBe(1);
  });

  it('an encoder that throws while encoding fails once and is closed', async () => {
    const { channel, exportNode } = fakeChannel(2, 2, 24);
    const encoder = fakeEncoder();
    let added = 0;
    const throwing = vi.fn(async () => {
      const inner = await encoder.createEncoder({
        width: 2,
        height: 2,
        fps: 24,
      });
      return {
        ...inner,
        addFrame: async (rgba: Uint8Array, ts: number) => {
          if (++added === 2) throw new Error('encoder broke');
          await inner.addFrame(rgba, ts);
        },
      };
    });
    const result = await runVideoExport(input(), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: throwing,
    });
    expect(result.error?.code).toBe('video-encode-failed');
    expect(exportNode).toHaveBeenCalledTimes(2);
    expect(encoder.closed).toBe(1);
  });

  it('a frame whose size changes mid-export fails instead of encoding it', async () => {
    let n = 0;
    const channel = {
      exportNode: vi.fn(async (): Promise<ExportResult> => {
        const size = ++n === 3 ? 4 : 2;
        return exportOk(frameIndexPixels(size, size, 0), report, {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: size,
          deviceHeight: size,
        });
      }),
    };
    const encoder = fakeEncoder();
    const result = await runVideoExport(input(), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.error?.code).toBe('video-frame-failed');
    expect(encoder.frames).toHaveLength(2);
    expect(encoder.closed).toBe(1);
  });

  it('refuses a video past 3840 px per side before exporting a frame', async () => {
    const { channel, exportNode } = fakeChannel(2, 2, 24);
    const encoder = fakeEncoder();
    const result = await runVideoExport(input({ scale: 4 }), {
      background: BACKGROUND,
      graph: sceneWith(1000, 500),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('video-too-large');
    expect(result.error?.message).toBe(
      'Video is limited to 4K (3840×2160) — lower the scale.',
    );
    expect(exportNode).not.toHaveBeenCalled();
    expect(encoder.createEncoder).not.toHaveBeenCalled();
  });

  it('refuses when the rendered frame, rounded up to even, passes 3840 px', async () => {
    // Bounds suggest it fits; the device grid the renderer produced does not.
    const { channel } = fakeChannel(3841, 2, 24);
    const encoder = fakeEncoder();
    const result = await runVideoExport(input(), {
      background: BACKGROUND,
      graph: sceneWith(3839, 2),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.error?.code).toBe('video-too-large');
    expect(encoder.createEncoder).not.toHaveBeenCalled();
  });

  it('refuses a frame within 3840 px per side but past 3840×2160 pixels', async () => {
    const { channel, exportNode } = fakeChannel(2, 2, 24);
    const encoder = fakeEncoder();
    const result = await runVideoExport(input(), {
      background: BACKGROUND,
      graph: sceneWith(2200, 3840),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.error).toEqual({
      code: 'video-too-large',
      message: 'Video is limited to 4K (3840×2160) — lower the scale.',
    });
    expect(exportNode).not.toHaveBeenCalled();
  });

  it('accepts the exact portrait 2160×3840 limit and completes all twelve frames', async () => {
    const frame = frameIndexPixels(2160, 3840, 7);
    const channel = {
      exportNode: vi.fn(async () =>
        exportOk(frame, report, {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2160,
          deviceHeight: 3840,
        }),
      ),
    };
    const addFrame = vi.fn(async (rgba: Uint8Array) => {
      // Observe the reused production buffer in the call without retaining a
      // separate 32 MiB copy for each frame of this admission test.
      expect(rgba.byteLength).toBe(2160 * 3840 * 4);
      expect(rgba[0]).toBe(7);
    });
    const finish = vi.fn(async () => new Uint8Array([0x6d, 0x70, 0x34]));
    const createEncoder = vi.fn(async (_options: Mp4EncoderOptions) => ({
      addFrame,
      finish,
      close() {},
    }));
    const result = await runVideoExport(input({ durationS: 0.5 }), {
      background: BACKGROUND,
      graph: sceneWith(2160, 3840),
      channel,
      createEncoder,
    });
    expect(result.ok).toBe(true);
    expect(createEncoder).toHaveBeenCalledExactlyOnceWith({
      width: 2160,
      height: 3840,
      fps: 24,
    });
    expect(channel.exportNode).toHaveBeenCalledTimes(12);
    expect(addFrame).toHaveBeenCalledTimes(12);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('accepts exactly 3840 px after even rounding (3839 → 3840)', async () => {
    const { channel } = fakeChannel(3839, 1, 24);
    const encoder = fakeEncoder();
    const result = await runVideoExport(input({ durationS: 0.5 }), {
      background: BACKGROUND,
      graph: sceneWith(3839, 1),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.ok).toBe(true);
    expect(encoder.created[0]).toEqual({ width: 3840, height: 2, fps: 24 });
  });

  it('reports an unsupported encoder with the unsupported-host copy', async () => {
    const { channel } = fakeChannel(2, 2, 24);
    const result = await runVideoExport(input(), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: async () => null,
    });
    expect(result.error).toEqual({
      code: 'video-unsupported',
      message: "Video export isn't supported here.",
    });
  });

  it('refuses every invalid duration, frame rate or scale before rendering or creating an encoder', async () => {
    const { channel, exportNode } = fakeChannel(2, 2, 24);
    const encoder = fakeEncoder();
    const deps = {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: encoder.createEncoder,
    };
    for (const [label, overrides] of [
      ['duration below 0.5 s', { durationS: 0.4 }],
      ['duration above 60 s', { durationS: 60.5 }],
      ['non-finite duration', { durationS: Number.NaN }],
      ['an fps outside 24 / 30 / 60', { fps: 25 }],
      ['scale below 0.25×', { scale: 0.2 }],
      ['scale above 4×', { scale: 4.5 }],
    ] as const) {
      const result = await runVideoExport(input(overrides), deps);
      expect(result.error?.code, label).toBe('invalid-input');
      expect(exportNode, label).not.toHaveBeenCalled();
      expect(encoder.createEncoder, label).not.toHaveBeenCalled();
    }
  });

  it('no channel → renderer-unavailable', async () => {
    const encoder = fakeEncoder();
    const result = await runVideoExport(input(), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel: null,
      createEncoder: encoder.createEncoder,
    });
    expect(result.error?.code).toBe('renderer-unavailable');
  });

  it('a missing node → no-node', async () => {
    const { channel, exportNode } = fakeChannel(2, 2, 24);
    const encoder = fakeEncoder();
    const result = await runVideoExport(input({ nodeId: 'gone' }), {
      background: BACKGROUND,
      graph: sceneWith(2, 2),
      channel,
      createEncoder: encoder.createEncoder,
    });
    expect(result.error?.code).toBe('no-node');
    expect(exportNode).not.toHaveBeenCalled();
  });
});
