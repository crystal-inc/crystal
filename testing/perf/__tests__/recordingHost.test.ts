import { describe, expect, it } from 'vitest';
import { createRecordingHost } from '../src/host/recordingHost';

/** Header BULK bit: flags u16 at byte offset 10, bit 0. */
function bulkBuffer(bytes = 32): ArrayBuffer {
  const buf = new ArrayBuffer(bytes);
  new DataView(buf).setUint16(10, 0x01, true);
  return buf;
}

/** Header record `count`: u32 at byte offset 6. */
function bufferWithRecordCount(count: number, bytes = 32): ArrayBuffer {
  const buf = new ArrayBuffer(bytes);
  new DataView(buf).setUint32(6, count, true);
  return buf;
}

/** A registration payload: `encodeProgramDefinition` leads with the wire id as a u32. */
function programPayload(wireId: number): Uint8Array {
  const bytes = new Uint8Array(16);
  new DataView(bytes.buffer).setUint32(0, wireId, true);
  return bytes;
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

  it('sums the header record count across buffers, independent of byte length', () => {
    const { host, counts } = createRecordingHost();
    host.applyDeltas(bufferWithRecordCount(5));
    host.applyDeltas(bufferWithRecordCount(3));
    // A buffer too small to hold a header contributes bytes but no records —
    // the same short-buffer guard `bulkCalls` already relies on.
    host.applyDeltas(new ArrayBuffer(4));

    expect(counts.deltaRecords).toBe(8);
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
    host.setModifier(1, 2, 3);
    host.setModifierGroup?.(new Uint32Array([2, 3, 4, 5]), 6, 7);
    host.updateModifierGroup?.(8, 9);
    host.setModifierBox(1, 0, 0, 10, 10, 0, 0, false);
    host.setModifierCorner(1, 1, 1, 1, 1);
    host.cleanModifiers();
    host.registerProgram?.(programPayload(7));
    host.unregisterProgram?.(7);

    expect(counts).toEqual({
      applyCalls: 2,
      bulkCalls: 1,
      deltaBytes: 48,
      deltaRecords: 0,
      chromeBytes: 5,
      renderCalls: 1,
      viewportPushes: 1,
      modifierPushes: 5,
      modifierIds: 7,
      modifierCleans: 1,
      programRegistrations: 1,
      programWireIdsRegistered: 1,
      programUnregistrations: 1,
    });

    reset();

    expect(counts).toEqual({
      applyCalls: 0,
      bulkCalls: 0,
      deltaBytes: 0,
      deltaRecords: 0,
      chromeBytes: 0,
      renderCalls: 0,
      viewportPushes: 0,
      modifierPushes: 0,
      modifierIds: 0,
      modifierCleans: 0,
      programRegistrations: 0,
      programWireIdsRegistered: 0,
      programUnregistrations: 0,
    });
  });

  it('counts program registrations, the distinct wire ids they carry, and unregistrations', () => {
    const { host, counts, reset } = createRecordingHost();
    host.registerProgram?.(programPayload(1));
    host.registerProgram?.(programPayload(2));
    // A re-registration replaces a definition: a second call, the same wire id.
    host.registerProgram?.(programPayload(1));
    host.unregisterProgram?.(2);

    expect(counts.programRegistrations).toBe(3);
    expect(counts.programWireIdsRegistered).toBe(2);
    expect(counts.programUnregistrations).toBe(1);

    // The distinct set restarts with the counters: wire id 1 counts again.
    reset();
    host.registerProgram?.(programPayload(1));
    expect(counts.programWireIdsRegistered).toBe(1);
  });
});
