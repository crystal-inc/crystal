import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decodeCompactFrameContextV2,
  type CompactFrameContextV2,
} from '@repo/renderer/render-core/trace';
import {
  decodeFrameCommitReply,
  encodeFrame,
  FRAME_HEADER_SIZE,
  FRAME_REPLY_MAGIC,
  FRAME_RECORD,
  f32Body,
  idF32Body,
  mergeStateFrameCommits,
  programPointerBody,
} from '../../src/host/render-core/nativeFrameCodec';

/**
 * GUARD: the frame-commit wire is written in TS and read in Rust, and the two
 * sides agree only by convention — a silently renumbered tag would mis-apply
 * every frame (a chrome buffer decoded as a viewport, say), which no unit test on
 * either side alone can catch.
 *
 * This reads both sources as text and asserts the shared constants line up,
 * mirroring the existing text-comparison guards (`native_api_parity.rs`,
 * `wasm_exports_consistency.rs`) and the cross-package path
 * `wasmFingerprint.test.ts` already uses.
 */

const tsSource = readFileSync(
  resolve(process.cwd(), 'src/host/render-core/nativeFrameCodec.ts'),
  'utf8',
);
const rustSource = readFileSync(
  resolve(
    process.cwd(),
    '../../packages/render-core/src/native_api/frame_commit.rs',
  ),
  'utf8',
);
const rustPackedReplyFixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'fixtures/frame-commit-reply-rust-pack.json'),
    'utf8',
  ),
) as { cases: Array<{ name: string; hex: string }> };

function bytesFromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) =>
    Number.parseInt(byte, 16),
  );
}

/** `APPLY_DELTAS: 1,` → `{ APPLY_DELTAS: 1 }` from the TS `FRAME_RECORD` object. */
function tsTags(): Record<string, number> {
  const block = /const FRAME_RECORD = \{([\s\S]*?)\} as const;/.exec(tsSource);
  expect(
    block,
    'the TS FRAME_RECORD map is still shaped as expected',
  ).not.toBeNull();
  const out: Record<string, number> = {};
  for (const [, name, value] of block![1]!.matchAll(/(\w+):\s*(\d+)/g)) {
    out[name!] = Number(value);
  }
  return out;
}

/** `pub(crate) const TAG_APPLY_DELTAS: u8 = 1;` → `{ APPLY_DELTAS: 1 }`. */
function rustTags(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [, name, value] of rustSource.matchAll(
    /const TAG_(\w+):\s*u8\s*=\s*(\d+);/g,
  )) {
    out[name!] = Number(value);
  }
  return out;
}

/** `MAGIC: -20,` → `{ MAGIC: -20 }` from the TS `FRAME_ERROR` object. */
function tsErrors(): Record<string, number> {
  const block = /const FRAME_ERROR = \{([\s\S]*?)\} as const;/.exec(tsSource);
  expect(
    block,
    'the TS FRAME_ERROR map is still shaped as expected',
  ).not.toBeNull();
  const out: Record<string, number> = {};
  for (const [, name, value] of block![1]!.matchAll(/(\w+):\s*(-?\d+)/g)) {
    out[name!] = Number(value);
  }
  return out;
}

/** `FRAME_ERR_MAGIC: i32 = -20;` → `{ MAGIC: -20 }`. */
function rustErrors(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [, name, value] of rustSource.matchAll(
    /const FRAME_ERR_(\w+):\s*i32\s*=\s*(-?\d+);/g,
  )) {
    out[name!] = Number(value);
  }
  return out;
}

describe('frame-commit wire parity (TS encoder ↔ Rust decoder)', () => {
  it('decodes Rust-packed replies for every outcome and rejects unsafe identities', () => {
    const decoded = Object.fromEntries(
      rustPackedReplyFixture.cases.map(({ name, hex }) => [
        name,
        decodeFrameCommitReply(bytesFromHex(hex)),
      ]),
    );

    expect(decoded['status-only']).toEqual({
      status: -20,
      outcome: 'status-only',
      programPointerLive: false,
    });
    expect(decoded['presented-safe-max']).toEqual({
      status: 0,
      outcome: 'presented',
      programPointerLive: false,
      presented: {
        frameId: Number.MAX_SAFE_INTEGER,
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
        presentedAtMs: 118,
        demand: 'fresh',
        containedInputSeq: 9,
      },
    });
    expect(decoded.superseded).toEqual({
      status: 0,
      outcome: 'superseded',
      programPointerLive: false,
    });
    expect(decoded.unpainted).toEqual({
      status: 0,
      outcome: 'unpainted',
      programPointerLive: false,
    });
    expect(decoded.unsupported).toEqual({
      status: 0,
      outcome: 'unsupported',
      programPointerLive: false,
    });
    expect(decoded['presented-unsafe-frame-id']).toBeNull();
    expect(decoded.pending).toEqual({
      status: 0,
      outcome: 'pending',
      ticket: 42,
      programPointerLive: false,
    });
    expect(decoded['pending-program-pointer-live']).toEqual({
      status: 0,
      outcome: 'pending',
      ticket: 42,
      programPointerLive: true,
    });
  });

  it('rejects v2 composition bytes that cannot describe a presented frame', () => {
    const presented = rustPackedReplyFixture.cases.find(
      (c) => c.name === 'presented-safe-max',
    )!.hex;
    const unknownDemand = bytesFromHex(presented);
    unknownDemand[52] = 4;
    expect(decodeFrameCommitReply(unknownDemand)).toBeNull();
    const olderThanTicket = bytesFromHex(presented);
    new DataView(olderThanTicket.buffer).setBigUint64(56, 6n, true);
    expect(decodeFrameCommitReply(olderThanTicket)).toBeNull();
    const pending = bytesFromHex(
      rustPackedReplyFixture.cases.find((c) => c.name === 'pending')!.hex,
    );
    pending[52] = 1;
    expect(decodeFrameCommitReply(pending)).toBeNull();
  });

  it('rejects a reply carrying flag bits it does not know', () => {
    const bytes = bytesFromHex(
      rustPackedReplyFixture.cases.find((c) => c.name === 'pending')!.hex,
    );
    bytes[7] = 2;
    expect(decodeFrameCommitReply(bytes)).toBeNull();
  });

  it('decodes the exact post-present visual identity independently of timestamps', () => {
    const reply = new Uint8Array(52);
    const view = new DataView(reply.buffer);
    view.setUint32(0, FRAME_REPLY_MAGIC, true);
    view.setUint16(4, 1, true);
    view.setUint8(6, 1);
    view.setInt32(8, 0, true);
    view.setBigUint64(12, 44n, true);
    view.setBigUint64(20, 7n, true);
    view.setBigUint64(28, 12n, true);
    view.setBigUint64(36, 3n, true);
    view.setFloat64(44, 118, true);

    expect(decodeFrameCommitReply(reply)).toEqual({
      status: 0,
      outcome: 'presented',
      programPointerLive: false,
      presented: {
        frameId: 44,
        inputSeq: 7,
        sceneRevision: 12,
        viewportRevision: 3,
        presentedAtMs: 118,
      },
    });
    view.setFloat64(44, 999, true);
    expect(decodeFrameCommitReply(reply)?.presented).toMatchObject({
      frameId: 44,
      inputSeq: 7,
      sceneRevision: 12,
      viewportRevision: 3,
    });
  });

  it.each([
    [1n, 1n, 0n, 1n, true],
    [1n, 1n, 1n, 0n, true],
    [1n, 1n, 0n, 0n, true],
    [0n, 1n, 0n, 0n, false],
    [1n, 0n, 0n, 0n, false],
    [1n, 1n, 9007199254740992n, 0n, false],
    [1n, 1n, 0n, 9007199254740992n, false],
  ])(
    'distinguishes zero-based revisions from positive frame/input IDs (%s, %s, %s, %s)',
    (frameId, inputSeq, sceneRevision, viewportRevision, valid) => {
      const bytes = new Uint8Array(52);
      const view = new DataView(bytes.buffer);
      view.setUint32(0, FRAME_REPLY_MAGIC, true);
      view.setUint16(4, 1, true);
      view.setUint8(6, 1);
      [frameId, inputSeq, sceneRevision, viewportRevision].forEach(
        (value, index) => view.setBigUint64(12 + index * 8, value, true),
      );
      expect(decodeFrameCommitReply(bytes) !== null).toBe(valid);
    },
  );

  it('emits v1 without context and v2 with the exact compact context', () => {
    const record = {
      tag: FRAME_RECORD.CLEAN_MODIFIERS,
      body: new Uint8Array(),
    };
    const v1 = encodeFrame([record]);
    const context: CompactFrameContextV2 = {
      commitRef: { producerId: 1, producerSeq: 101 },
      causeRef: { producerId: 5, producerSeq: 202 },
      sceneRevision: 303,
      viewportRevision: 404,
      inputSeq: 505,
      gestureSeq: 606,
      scenarioStepSeq: 707,
    };
    const v2 = encodeFrame([record], context);
    const v1View = new DataView(
      v1.bytes.buffer,
      v1.bytes.byteOffset,
      v1.bytes.byteLength,
    );
    const v2View = new DataView(
      v2.bytes.buffer,
      v2.bytes.byteOffset,
      v2.bytes.byteLength,
    );

    expect(v1.commitRef).toBeNull();
    expect(v1View.getUint16(4, true)).toBe(1);
    expect(v1View.getUint32(8, true)).toBe(0);
    expect(v2.commitRef).toEqual(context.commitRef);
    expect(v2View.getUint16(4, true)).toBe(2);
    const contextLength = v2View.getUint32(8, true);
    expect(
      decodeCompactFrameContextV2(
        v2.bytes.subarray(FRAME_HEADER_SIZE, FRAME_HEADER_SIZE + contextLength),
      ),
    ).toEqual(context);
  });

  it('merges state frames under the newest causal context and rejects deltas', () => {
    const olderContext: CompactFrameContextV2 = {
      commitRef: { producerId: 1, producerSeq: 10 },
      inputSeq: 10,
    };
    const newerContext: CompactFrameContextV2 = {
      commitRef: { producerId: 1, producerSeq: 11 },
      inputSeq: 11,
    };
    const older = encodeFrame(
      [
        { tag: FRAME_RECORD.SET_VIEWPORT, body: f32Body([1, 2, 3, 4, 5, 6]) },
        { tag: FRAME_RECORD.SET_MODIFIER, body: idF32Body(7, [1, 2]) },
      ],
      olderContext,
    );
    const newer = encodeFrame(
      [{ tag: FRAME_RECORD.SET_MODIFIER, body: idF32Body(7, [3, 4]) }],
      newerContext,
    );
    const merged = mergeStateFrameCommits(older.bytes, newer.bytes);
    const view = new DataView(
      merged.buffer,
      merged.byteOffset,
      merged.byteLength,
    );
    const contextLength = view.getUint32(8, true);
    expect(
      decodeCompactFrameContextV2(
        merged.subarray(FRAME_HEADER_SIZE, FRAME_HEADER_SIZE + contextLength),
      ),
    ).toEqual(newerContext);
    expect(view.getUint16(6, true)).toBe(2);

    const delta = encodeFrame([
      { tag: FRAME_RECORD.APPLY_DELTAS, body: new Uint8Array([1]) },
    ]);
    expect(() => mergeStateFrameCommits(older.bytes, delta.bytes)).toThrow(
      'only state frame commits can be merged',
    );
  });

  it('writes the program-pointer body the Rust decoder reads', () => {
    // `a_program_pointer_record_carries_world_xy_and_flags` in
    // `native_api/frame_commit.rs` decodes exactly these 12 bytes.
    const body = programPointerBody(12.5, -3, 3);
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(body.byteLength).toBe(12);
    expect(view.getFloat32(0, true)).toBe(12.5);
    expect(view.getFloat32(4, true)).toBe(-3);
    expect(view.getUint32(8, true)).toBe(3);
    expect(rustSource).toMatch(
      /TAG_SET_PROGRAM_POINTER => Some\(12\)/,
    );
  });

  it('agrees on every record tag', () => {
    const ts = tsTags();
    const rust = rustTags();

    // Sanity: a broken regex would make this vacuously pass.
    expect(Object.keys(ts).length, 'parsed TS tags').toBeGreaterThan(5);
    expect(ts).toEqual(rust);
  });

  it('agrees on the magic and version', () => {
    const tsMagic = /const FRAME_MAGIC = (0x[0-9a-f]+)/.exec(tsSource)?.[1];
    const rustMagic = /const FRAME_MAGIC: u32 = (0x[0-9a-f_]+)/.exec(
      rustSource,
    )?.[1];
    expect(tsMagic, 'TS magic').toBeDefined();
    expect(rustMagic, 'Rust magic').toBeDefined();
    expect(Number(tsMagic)).toBe(Number(rustMagic!.replaceAll('_', '')));

    const tsVersion = /const FRAME_VERSION = (\d+)/.exec(tsSource)?.[1];
    const rustVersion = /const FRAME_VERSION: u16 = (\d+)/.exec(
      rustSource,
    )?.[1];
    expect(tsVersion, 'TS version').toBeDefined();
    expect(Number(tsVersion)).toBe(Number(rustVersion));
  });

  it('agrees on the header and record-tag sizes', () => {
    const tsHeader = /const FRAME_HEADER_SIZE = (\d+)/.exec(tsSource)?.[1];
    const rustHeader = /const FRAME_HEADER_SIZE: usize = (\d+)/.exec(
      rustSource,
    )?.[1];
    expect(Number(tsHeader)).toBe(Number(rustHeader));

    const tsRecord = /const FRAME_RECORD_TAG_SIZE = (\d+)/.exec(tsSource)?.[1];
    const rustRecord = /const FRAME_RECORD_TAG_SIZE: usize = (\d+)/.exec(
      rustSource,
    )?.[1];
    expect(Number(tsRecord)).toBe(Number(rustRecord));
  });

  it('agrees on every frame-level error status', () => {
    const ts = tsErrors();
    const rust = rustErrors();

    expect(Object.keys(ts).length, 'parsed TS errors').toBeGreaterThan(3);
    expect(ts).toEqual(rust);
  });
});
