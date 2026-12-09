import { describe, it, expect } from 'vitest';
import { FRAME_METRICS_BYTES, parseFrameMetrics } from '@repo/renderer';
import {
  NATIVE_PRESENT_METRICS_BYTES,
  NATIVE_PRESENT_METRICS_MAGIC,
  parseNativePresentMetrics,
  readDisplayHistory,
} from '../../src/host/render-core/nativePresentMetrics';

/**
 * Build a `read_frame_metrics` reply: the shared fixed-layout block followed by
 * the native present block. Field order mirrors the Rust packer in
 * `native_api/present_metrics.rs`; a test that assembled the bytes through a
 * shared helper would agree with the encoder by construction and pin nothing.
 */
function reply(
  present: {
    presentToPresentUs?: number;
    betweenFramesUs?: number;
    nextDrawableUs?: number;
    renderUs?: number;
    presentUs?: number;
    presentedFrames?: number;
    missedDrawables?: number;
    magic?: number;
  } = {},
): ArrayBuffer {
  const buf = new ArrayBuffer(
    FRAME_METRICS_BYTES + NATIVE_PRESENT_METRICS_BYTES,
  );
  const view = new DataView(buf);
  const fields = [
    present.magic ?? NATIVE_PRESENT_METRICS_MAGIC,
    present.presentToPresentUs ?? 0,
    present.betweenFramesUs ?? 0,
    present.nextDrawableUs ?? 0,
    present.renderUs ?? 0,
    present.presentUs ?? 0,
    present.presentedFrames ?? 0,
    present.missedDrawables ?? 0,
  ];
  fields.forEach((value, index) => {
    view.setUint32(FRAME_METRICS_BYTES + index * 4, value, true);
  });
  return buf;
}

describe('parseNativePresentMetrics', () => {
  it('reads Metal confirmations independently from submissions, including partial drawables', () => {
    const original = new Uint8Array(reply({ presentedFrames: 17 }));
    const out = new Uint8Array(original.length + 24);
    out.set(original.subarray(FRAME_METRICS_BYTES), FRAME_METRICS_BYTES + 24);
    const display = new DataView(out.buffer, FRAME_METRICS_BYTES, 24);
    [0x314d444e, 9, 7, 3].forEach((v, i) => display.setUint32(i * 4, v, true));
    display.setFloat64(16, 1234.567, true);
    const parsed = parseNativePresentMetrics(out.buffer, FRAME_METRICS_BYTES);
    expect(parsed?.presentedFrames).toBe(17);
    expect(parsed?.display).toEqual({
      observed: 9,
      displayed: 7,
      displayedFull: 3,
      latestTimeSeconds: 1234.567,
    });
  });

  it('decodes cumulative render bands without changing the previous display and submission layouts', () => {
    const original = new Uint8Array(reply({ presentedFrames: 23 }));
    const out = new Uint8Array(original.length + 132 + 24);
    const view = new DataView(out.buffer);
    view.setUint32(FRAME_METRICS_BYTES, 0x3148524e, true);
    view.setUint32(FRAME_METRICS_BYTES + 4 + 15 * 4, 17, true);
    view.setUint32(FRAME_METRICS_BYTES + 4 + 16 * 4, 6, true);
    view.setUint32(FRAME_METRICS_BYTES + 132, 0x314d444e, true);
    out.set(
      original.subarray(FRAME_METRICS_BYTES),
      FRAME_METRICS_BYTES + 132 + 24,
    );
    const result = parseNativePresentMetrics(out.buffer, FRAME_METRICS_BYTES);
    expect(result?.presentedFrames).toBe(23);
    expect(result?.renderTimeBands?.slice(15, 17)).toEqual([17, 6]);
  });

  it('decodes the appended block into milliseconds', () => {
    const present = parseNativePresentMetrics(
      reply({
        presentToPresentUs: 16_600,
        betweenFramesUs: 1_100,
        nextDrawableUs: 2_200,
        renderUs: 3_300,
        presentUs: 10_000,
        presentedFrames: 4_242,
        missedDrawables: 7,
      }),
      FRAME_METRICS_BYTES,
    );

    expect(present).toEqual({
      presentToPresentMs: 16.6,
      betweenFramesMs: 1.1,
      nextDrawableMs: 2.2,
      renderMs: 3.3,
      presentMs: 10,
      presentedFrames: 4_242,
      missedDrawables: 7,
    });
  });

  /**
   * The block is appended, so "the bytes after the shared layout" is only a
   * guess at where it starts. The magic is what turns that guess into a fact —
   * if the shared layout ever grows, a positional reader would decode someone
   * else's counters as frame times and there would be nothing odd-looking about
   * the result.
   */
  it('reports absence rather than decoding a block whose magic does not match', () => {
    expect(
      parseNativePresentMetrics(reply({ magic: 0 }), FRAME_METRICS_BYTES),
    ).toBeNull();
    expect(
      parseNativePresentMetrics(
        reply({ magic: 0xdeadbeef }),
        FRAME_METRICS_BYTES,
      ),
    ).toBeNull();
  });

  /**
   * A render-core build that predates the block replies with the shared layout
   * alone. `null` is the honest answer; a zeroed snapshot would claim the canvas
   * presented no frames, which is the exact lie T13 removed from the overlay.
   */
  it('reports absence when the reply carries only the shared block', () => {
    const shared = new ArrayBuffer(FRAME_METRICS_BYTES);
    expect(parseNativePresentMetrics(shared, FRAME_METRICS_BYTES)).toBeNull();
    expect(
      parseNativePresentMetrics(new ArrayBuffer(0), FRAME_METRICS_BYTES),
    ).toBeNull();
  });

  /**
   * The shared layout grows (it grew twice while this was being written), and a
   * decoder can be one build ahead of the native binary that produced the reply.
   * The block is always LAST, so the tail is a second place worth looking —
   * magic-checked, so it can only find the real thing.
   */
  it('finds the block at the tail when the shared layout length disagrees', () => {
    const buf = reply({ presentToPresentUs: 8_333, presentedFrames: 3 });
    const staleExpectation = FRAME_METRICS_BYTES - 24;

    const present = parseNativePresentMetrics(buf, staleExpectation);
    expect(present?.presentToPresentMs).toBe(8.333);
    expect(present?.presentedFrames).toBe(3);
  });

  /**
   * BOTH decoders read the SAME buffer. The shared one is length-tolerant and
   * must ignore what follows its layout — that tolerance is the entire reason
   * this rides on the existing read-back instead of a new command.
   */
  it('leaves the shared frame-metrics decode untouched', () => {
    const withPresent = reply({
      presentToPresentUs: 8_333,
      presentedFrames: 2,
    });
    new DataView(withPresent).setUint32(4, 11, true); // tilesPainted

    const shared = parseFrameMetrics(withPresent);
    expect(shared.tilesPainted).toBe(11);
    expect(parseFrameMetrics(withPresent)).toEqual(
      parseFrameMetrics(withPresent.slice(0, FRAME_METRICS_BYTES)),
    );
  });
});

it('recovers actual Metal timestamps in callback order and recognizes older replies', () => {
  expect(readDisplayHistory(reply(), FRAME_METRICS_BYTES)).toBeNull();
  const buffer = new ArrayBuffer(32);
  const view = new DataView(buffer, 4);
  view.setUint32(0, 0x3148444e, true);
  view.setUint32(4, 140, true);
  view.setUint32(8, 2, true);
  view.setFloat64(12, 1.5, true);
  view.setFloat64(20, 1.25, true);
  expect(readDisplayHistory(buffer, 4)).toEqual({
    total: 140,
    times: [1500, 1250],
  });
  expect(readDisplayHistory(buffer.slice(0, -1), 4)).toBeNull();
});
