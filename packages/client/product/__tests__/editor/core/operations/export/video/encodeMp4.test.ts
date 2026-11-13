import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canEncodeMp4,
  createMp4Encoder,
  createOpaqueFrameWriter,
  evenVideoSize,
  MP4_CODEC_CANDIDATES,
  selectEncoderConfig,
  videoBitrate,
} from '@/features/editor/core/operations/export/video/encodeMp4';

// The muxer is irrelevant to the encoder's own queue handling: a stand-in that
// accepts every packet and finalizes to a fixed buffer.
vi.mock('mediabunny', () => {
  class BufferTarget {
    buffer: ArrayBuffer | null = null;
  }
  class Output {
    state = 'pending';
    target: BufferTarget;
    constructor(options: { target: BufferTarget }) {
      this.target = options.target;
    }
    addVideoTrack() {}
    async start() {
      this.state = 'started';
    }
    async finalize() {
      this.target.buffer = new Uint8Array([1, 2, 3]).buffer;
      this.state = 'finalized';
    }
    async cancel() {
      this.state = 'canceled';
    }
  }
  return {
    BufferTarget,
    Output,
    Mp4OutputFormat: class {},
    EncodedVideoPacketSource: class {
      async add() {}
    },
    EncodedPacket: { fromEncodedChunk: () => ({}) },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('evenVideoSize', () => {
  it('rounds each side up to even', () => {
    expect(evenVideoSize(391, 845)).toEqual({ width: 392, height: 846 });
    expect(evenVideoSize(2, 4)).toEqual({ width: 2, height: 4 });
    expect(evenVideoSize(1, 1)).toEqual({ width: 2, height: 2 });
  });
});

const WHITE = { r: 255, g: 255, b: 255 };

describe('createOpaqueFrameWriter', () => {
  it('composites over the background: transparent → bg, half alpha → blend', () => {
    const writer = createOpaqueFrameWriter(2, 2, { r: 10, g: 20, b: 30 });
    const out = writer.write(
      new Uint8Array([200, 200, 200, 0, 255, 0, 100, 128, ...new Array(8)]),
    );
    expect([...out.subarray(0, 8)]).toEqual([
      10, 20, 30, 255,
      // round((255·128 + 10·127)/255), round(20·127/255), round((100·128 + 30·127)/255)
      133,
      10, 65, 255,
    ]);
  });

  it('leaves an opaque pixel exactly as drawn', () => {
    const writer = createOpaqueFrameWriter(2, 2, WHITE);
    const rgba = new Uint8Array(16);
    for (let p = 0; p < 4; p++) rgba.set([p * 40, 7, 250, 255], p * 4);
    expect([...writer.write(rgba)]).toEqual([...rgba]);
  });

  it('pads an odd frame with the background, never stretching it', () => {
    // 3 × 1 opaque pixels R=1,2,3 → a 4 × 2 frame.
    const writer = createOpaqueFrameWriter(3, 1, { r: 9, g: 8, b: 7 });
    expect(writer).toMatchObject({ width: 4, height: 2 });
    const out = writer.write(
      new Uint8Array([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255]),
    );
    expect(out.length).toBe(4 * 2 * 4);
    expect([...out.subarray(0, 12)]).toEqual([
      1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255,
    ]);
    const pad = [...out.subarray(12)];
    for (let i = 0; i < pad.length; i += 4) {
      expect(pad.slice(i, i + 4)).toEqual([9, 8, 7, 255]);
    }
  });

  it('writes every frame into one reused buffer', () => {
    const writer = createOpaqueFrameWriter(1, 1, WHITE);
    const first = writer.write(new Uint8Array([1, 2, 3, 255]));
    const second = writer.write(new Uint8Array([0, 0, 0, 0]));
    expect(second).toBe(first);
    expect([...second.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  it('refuses a buffer that is not width·height·4 bytes', () => {
    expect(() =>
      createOpaqueFrameWriter(3, 1, WHITE).write(new Uint8Array(5)),
    ).toThrow();
  });
});

describe('videoBitrate', () => {
  it('is w·h·fps·0.12 clamped to 2–40 Mbps', () => {
    expect(videoBitrate(1920, 1080, 30)).toBe(
      Math.round(1920 * 1080 * 30 * 0.12),
    );
    expect(videoBitrate(100, 100, 24)).toBe(2_000_000);
    expect(videoBitrate(3840, 3840, 60)).toBe(40_000_000);
  });
});

describe('selectEncoderConfig / canEncodeMp4', () => {
  it('is false when the host has no VideoEncoder', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    expect(await canEncodeMp4(100, 100, 30)).toBe(false);
    expect(await selectEncoderConfig(100, 100, 30)).toBeNull();
  });

  it('takes the first codec the host accepts, in order', async () => {
    const asked: string[] = [];
    vi.stubGlobal('VideoEncoder', {
      isConfigSupported: async (config: VideoEncoderConfig) => {
        asked.push(config.codec);
        return { supported: config.codec === MP4_CODEC_CANDIDATES[1] };
      },
    });
    const config = await selectEncoderConfig(392, 846, 30);
    expect(asked).toEqual([MP4_CODEC_CANDIDATES[0], MP4_CODEC_CANDIDATES[1]]);
    expect(config).toMatchObject({
      codec: 'avc1.4d0033',
      width: 392,
      height: 846,
      framerate: 30,
      bitrate: videoBitrate(392, 846, 30),
      avc: { format: 'avc' },
    });
    expect(await canEncodeMp4(392, 846, 30)).toBe(true);
  });

  it('is false when no config is accepted, or the check throws', async () => {
    vi.stubGlobal('VideoEncoder', {
      isConfigSupported: async () => ({ supported: false }),
    });
    expect(await canEncodeMp4(100, 100, 30)).toBe(false);
    vi.stubGlobal('VideoEncoder', {
      isConfigSupported: async () => {
        throw new TypeError('bad');
      },
    });
    expect(await canEncodeMp4(100, 100, 30)).toBe(false);
  });
});

/** A `VideoEncoder` stand-in whose queue only drains when the test says so,
 *  and that never dispatches `dequeue` (older WebKit). */
function stubEncoderHost() {
  const encoders: FakeEncoder[] = [];
  class FakeEncoder {
    state = 'configured';
    encodeQueueSize = 0;
    constructor() {
      encoders.push(this);
    }
    static async isConfigSupported() {
      return { supported: true };
    }
    configure() {}
    encode() {
      this.encodeQueueSize++;
    }
    addEventListener() {}
    removeEventListener() {}
    async flush() {
      this.encodeQueueSize = 0;
    }
    close() {
      this.state = 'closed';
    }
  }
  vi.stubGlobal('VideoEncoder', FakeEncoder);
  vi.stubGlobal(
    'VideoFrame',
    class {
      close() {}
    },
  );
  return encoders;
}

describe('createMp4Encoder backpressure', () => {
  it('does not hang when dequeue never fires: it polls the queue', async () => {
    const encoders = stubEncoderHost();
    const encoder = (await createMp4Encoder({ width: 2, height: 2, fps: 24 }))!;
    const frame = new Uint8Array(16);
    for (let i = 0; i < 4; i++) await encoder.addFrame(frame, i);
    let done = false;
    const fifth = encoder.addFrame(frame, 4).then(() => {
      done = true;
    });
    // Queue above the limit: the fifth frame waits for it to drain.
    await new Promise((r) => setTimeout(r, 40));
    expect(done).toBe(false);
    encoders[0]!.encodeQueueSize = 0;
    await fifth;
    expect(done).toBe(true);
    expect([...(await encoder.finish())]).toEqual([1, 2, 3]);
  });

  it('close() releases a frame waiting for the queue', async () => {
    stubEncoderHost();
    const encoder = (await createMp4Encoder({ width: 2, height: 2, fps: 24 }))!;
    const frame = new Uint8Array(16);
    for (let i = 0; i < 4; i++) await encoder.addFrame(frame, i);
    const fifth = encoder.addFrame(frame, 4);
    await new Promise((r) => setTimeout(r, 20));
    encoder.close();
    await expect(fifth).rejects.toThrow();
  });
});
