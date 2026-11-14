/**
 * MP4 (H.264, yuv420, constant frame rate, no audio) encoding of raw RGBA
 * frames, over WebCodecs' `VideoEncoder` and mediabunny's MP4 muxer.
 *
 * An MP4 has no alpha (an encoder simply drops it and keeps the straight RGB),
 * and H.264 in yuv420 needs even dimensions. `createOpaqueFrameWriter` does
 * both before a frame reaches the encoder: it composites the straight-RGBA
 * frame over an opaque background and pads it to even size with that same
 * background — never scaling it — into one buffer reused for every frame.
 */

/** H.264 configs tried in order: High and Main at level 5.2 then 5.1 (4K60
 *  needs 5.2), then Baseline at level 6.2. */
export const MP4_CODEC_CANDIDATES = [
  'avc1.640034',
  'avc1.640033',
  'avc1.4d0034',
  'avc1.4d0033',
  'avc1.42003e',
] as const;

const MIN_BITRATE = 2_000_000;
const MAX_BITRATE = 40_000_000;
/** Encoder queue depth past which `addFrame` waits, so memory stays flat. */
const MAX_ENCODE_QUEUE = 4;
/** How often a waiting `addFrame` re-reads the queue, for hosts whose encoder
 *  dispatches no `dequeue` event (older WebKit). */
const QUEUE_POLL_MS = 16;

export interface Mp4EncoderOptions {
  /** Even output width in pixels. */
  width: number;
  /** Even output height in pixels. */
  height: number;
  fps: number;
}

export interface Mp4Encoder {
  /** Encode one `width·height·4` straight-RGBA frame at `timestampUs`. Resolves
   *  once the encoder and muxer can take the next frame. */
  addFrame(rgba: Uint8Array, timestampUs: number): Promise<void>;
  /** Flush and finalize; the complete MP4 file. */
  finish(): Promise<Uint8Array>;
  /** Release the encoder without producing a file. Idempotent. */
  close(): void;
}

/** Each side rounded UP to even. */
export function evenVideoSize(
  width: number,
  height: number,
): { width: number; height: number } {
  return { width: width + (width % 2), height: height + (height % 2) };
}

/** An opaque background colour, 0–255 per channel. */
export interface OpaqueColor {
  r: number;
  g: number;
  b: number;
}

export interface OpaqueFrameWriter {
  /** Even output width. */
  readonly width: number;
  /** Even output height. */
  readonly height: number;
  /**
   * `rgba` (straight RGBA8, `sourceWidth × sourceHeight`) composited over the
   * background (`c·a + bg·(1 − a)`, alpha 255), padded to the even size with
   * the background. Returns the writer's one buffer: valid until the next
   * `write`.
   */
  write(rgba: Uint8Array): Uint8Array;
}

/** A writer turning `width × height` straight-RGBA frames into opaque,
 *  even-sized frames over `background`, reusing one buffer. */
export function createOpaqueFrameWriter(
  width: number,
  height: number,
  background: OpaqueColor,
): OpaqueFrameWriter {
  const even = evenVideoSize(width, height);
  const out = new Uint8Array(even.width * even.height * 4);
  // The padding is never written by a frame, so it is filled once.
  for (let o = 0; o < out.length; o += 4) {
    out[o] = background.r;
    out[o + 1] = background.g;
    out[o + 2] = background.b;
    out[o + 3] = 255;
  }
  const outStride = even.width * 4;
  return {
    width: even.width,
    height: even.height,
    write(rgba) {
      if (rgba.length !== width * height * 4) {
        throw new RangeError(
          `RGBA frame is ${rgba.length} bytes, expected ${width * height * 4}`,
        );
      }
      for (let y = 0; y < height; y++) {
        let i = y * width * 4;
        let o = y * outStride;
        for (let x = 0; x < width; x++, i += 4, o += 4) {
          const a = rgba[i + 3]!;
          if (a === 255) {
            out[o] = rgba[i]!;
            out[o + 1] = rgba[i + 1]!;
            out[o + 2] = rgba[i + 2]!;
          } else {
            const rest = 255 - a;
            out[o] = Math.round((rgba[i]! * a + background.r * rest) / 255);
            out[o + 1] = Math.round(
              (rgba[i + 1]! * a + background.g * rest) / 255,
            );
            out[o + 2] = Math.round(
              (rgba[i + 2]! * a + background.b * rest) / 255,
            );
          }
        }
      }
      return out;
    },
  };
}

/** `clamp(w·h·fps·0.12, 2 Mbps, 40 Mbps)`. */
export function videoBitrate(
  width: number,
  height: number,
  fps: number,
): number {
  return Math.min(
    MAX_BITRATE,
    Math.max(MIN_BITRATE, Math.round(width * height * fps * 0.12)),
  );
}

/** The first H.264 config this host's `VideoEncoder` accepts, or `null`. */
export async function selectEncoderConfig(
  width: number,
  height: number,
  fps: number,
): Promise<VideoEncoderConfig | null> {
  if (typeof globalThis.VideoEncoder?.isConfigSupported !== 'function') {
    return null;
  }
  for (const codec of MP4_CODEC_CANDIDATES) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      framerate: fps,
      bitrate: videoBitrate(width, height, fps),
      latencyMode: 'quality',
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return config;
    } catch {
      // A config the host cannot even evaluate counts as unsupported.
    }
  }
  return null;
}

/** Whether this host can encode an MP4 of this size and frame rate. */
export async function canEncodeMp4(
  width: number,
  height: number,
  fps: number,
): Promise<boolean> {
  return (await selectEncoderConfig(width, height, fps)) !== null;
}

/**
 * An MP4 encoder for `width × height` (both even) at `fps`, or `null` when this
 * host cannot encode one. Keyframe every `fps` frames; the file is assembled in
 * memory and moov is written up front.
 */
export async function createMp4Encoder(
  options: Mp4EncoderOptions,
): Promise<Mp4Encoder | null> {
  const { width, height, fps } = options;
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new RangeError(`MP4 size must be even, got ${width}×${height}`);
  }
  const config = await selectEncoderConfig(width, height, fps);
  if (!config) return null;

  // Loaded on first use: video export is rare and the muxer is not small.
  const {
    BufferTarget,
    EncodedPacket,
    EncodedVideoPacketSource,
    Mp4OutputFormat,
    Output,
  } = await import('mediabunny');
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  });
  const source = new EncodedVideoPacketSource('avc');
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();

  let failure: unknown = null;
  let wakeQueueWaiter: () => void = () => {};
  let muxed: Promise<void> = Promise.resolve();
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const packet = EncodedPacket.fromEncodedChunk(chunk);
      muxed = muxed
        .then(() => source.add(packet, meta))
        .catch((error: unknown) => {
          failure ??= error;
        });
    },
    error: (error) => {
      failure ??= error;
      // A closed encoder dequeues nothing more: release a waiting addFrame.
      wakeQueueWaiter();
    },
  });
  encoder.configure(config);

  const frameDurationUs = Math.round(1e6 / fps);
  let frameIndex = 0;
  let closed = false;

  const throwIfFailed = (): void => {
    if (failure !== null) {
      throw failure instanceof Error ? failure : new Error(String(failure));
    }
  };

  const waitForQueue = async (): Promise<void> => {
    while (
      encoder.encodeQueueSize > MAX_ENCODE_QUEUE &&
      failure === null &&
      !closed
    ) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, QUEUE_POLL_MS);
        function done(): void {
          clearTimeout(timer);
          encoder.removeEventListener('dequeue', done);
          wakeQueueWaiter = () => {};
          resolve();
        }
        wakeQueueWaiter = done;
        encoder.addEventListener('dequeue', done);
      });
    }
    if (closed) throw new Error('MP4 encoder was closed');
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    wakeQueueWaiter();
    if (encoder.state !== 'closed') encoder.close();
    if (output.state !== 'finalized' && output.state !== 'canceled') {
      void output.cancel().catch(() => {});
    }
  };

  return {
    async addFrame(rgba, timestampUs) {
      throwIfFailed();
      if (rgba.length !== width * height * 4) {
        throw new RangeError(
          `RGBA frame is ${rgba.length} bytes, expected ${width * height * 4}`,
        );
      }
      const frame = new VideoFrame(rgba as Uint8Array<ArrayBuffer>, {
        format: 'RGBA',
        codedWidth: width,
        codedHeight: height,
        timestamp: timestampUs,
        duration: frameDurationUs,
      });
      try {
        encoder.encode(frame, { keyFrame: frameIndex % fps === 0 });
      } finally {
        frame.close();
      }
      frameIndex++;
      await waitForQueue();
      await muxed;
      throwIfFailed();
    },
    async finish() {
      throwIfFailed();
      await encoder.flush();
      await muxed;
      throwIfFailed();
      encoder.close();
      try {
        await output.finalize();
      } catch (error) {
        void output.cancel().catch(() => {});
        throw error;
      }
      closed = true;
      const buffer = target.buffer;
      if (!buffer) throw new Error('MP4 output produced no buffer');
      return new Uint8Array(buffer);
    },
    close,
  };
}
