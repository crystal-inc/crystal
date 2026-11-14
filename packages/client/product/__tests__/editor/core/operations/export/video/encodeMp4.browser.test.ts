import { describe, expect, it } from 'vitest';
import { ALL_FORMATS, BufferSource, Input, VideoSampleSink } from 'mediabunny';
import {
  canEncodeMp4,
  createMp4Encoder,
  createOpaqueFrameWriter,
} from '@/features/editor/core/operations/export/video/encodeMp4';

const WIDTH = 64;
const HEIGHT = 48;
const FPS = 30;

/** Every pixel half-transparent blue: straight (0, 0, 255, 128). */
function halfBlueFrame(): Uint8Array {
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let p = 0; p < WIDTH * HEIGHT; p++) rgba.set([0, 0, 255, 128], p * 4);
  return rgba;
}

describe('createMp4Encoder in a real browser', () => {
  it('encodes frames to an MP4 whose pixels are blended over the background', async (ctx) => {
    if (!(await canEncodeMp4(WIDTH, HEIGHT, FPS))) ctx.skip();

    const frames = createOpaqueFrameWriter(WIDTH, HEIGHT, {
      r: 255,
      g: 255,
      b: 255,
    });
    const encoder = (await createMp4Encoder({
      width: frames.width,
      height: frames.height,
      fps: FPS,
    }))!;
    expect(encoder).not.toBeNull();
    const source = halfBlueFrame();
    for (let i = 0; i < 10; i++) {
      await encoder.addFrame(frames.write(source), Math.round((i * 1e6) / FPS));
    }
    const bytes = await encoder.finish();

    expect(bytes.length).toBeGreaterThan(0);
    expect(new TextDecoder().decode(bytes.subarray(4, 8))).toBe('ftyp');

    // Decode the first frame back: blue at half alpha over white is about
    // (127, 127, 255), never the straight (0, 0, 255) an alpha drop gives.
    const input = new Input({
      source: new BufferSource(bytes),
      formats: ALL_FORMATS,
    });
    const track = (await input.getPrimaryVideoTrack())!;
    const sample = (await new VideoSampleSink(track).getSample(0))!;
    const frame = sample.toVideoFrame();
    const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
    const context = canvas.getContext('2d')!;
    context.drawImage(frame, 0, 0);
    frame.close();
    sample.close();
    const [r, g, b] = context.getImageData(WIDTH / 2, HEIGHT / 2, 1, 1).data;
    expect(Math.abs(r! - 127)).toBeLessThan(12);
    expect(Math.abs(g! - 127)).toBeLessThan(12);
    expect(b!).toBeGreaterThan(240);
  });
});
