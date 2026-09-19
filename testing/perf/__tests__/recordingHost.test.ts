import { describe, expect, it } from 'vitest';
import { createRecordingHost } from '../src/host/recordingHost';

/** Header BULK bit: flags u16 at byte offset 10, bit 0. */
function bulkBuffer(bytes = 32): ArrayBuffer {
  const buf = new ArrayBuffer(bytes);
  new DataView(buf).setUint16(10, 0x01, true);
  return buf;
}

describe('recording host', () => {
  it('counts applies, distinguishes bulk, and sums bytes', () => {
    const { host, counts } = createRecordingHost();
    host.applyDeltas(bulkBuffer(32));
    host.applyDeltas(new ArrayBuffer(16));

    expect(counts.applyCalls).toBe(2);
    expect(counts.bulkCalls).toBe(1);
    expect(counts.deltaBytes).toBe(48);
  });

  it('resets every counter', () => {
    const { host, counts, reset } = createRecordingHost();
    host.applyDeltas(new ArrayBuffer(8));
    reset();
    expect(counts.applyCalls).toBe(0);
    expect(counts.deltaBytes).toBe(0);
  });

  it('resets every field of HostCounts, not only the ones a caller happens to read', () => {
    const { host, counts, reset } = createRecordingHost();

    // Drive every counted field to a non-zero value.
    host.applyDeltas(bulkBuffer(32));
    host.applyDeltas(new ArrayBuffer(16));
    host.setChrome(new Uint8Array(5));
    host.render(0, 8);
    host.setViewport(0, 0, 1, 100, 100, 1);

    expect(counts).toEqual({
      applyCalls: 2,
      bulkCalls: 1,
      deltaBytes: 48,
      chromeBytes: 5,
      renderCalls: 1,
      viewportPushes: 1,
    });

    reset();

    expect(counts).toEqual({
      applyCalls: 0,
      bulkCalls: 0,
      deltaBytes: 0,
      chromeBytes: 0,
      renderCalls: 0,
      viewportPushes: 0,
    });
  });
});
