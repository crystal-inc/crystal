import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  decodeCompactFrameContextV2,
  type CompactFrameContextV2,
} from '@repo/renderer/render-core/trace';
import {
  encodeFrame,
  FRAME_HEADER_SIZE,
  FRAME_RECORD,
  FRAME_RECORD_TAG_SIZE,
  mergeStateFrameCommits,
  type NativeFrameRecord,
} from '../../src/host/render-core/nativeFrameCodec';

function bodyWithId(id: number, length: number, tail: Uint8Array): Uint8Array {
  const body = new Uint8Array(length);
  new DataView(body.buffer).setUint32(0, id, true);
  body.set(tail.subarray(0, length - 4), 4);
  return body;
}

const bytes = (length: number) =>
  fc.uint8Array({ minLength: length, maxLength: length });

const modifierRecord = (
  tag: number,
  length: number,
): fc.Arbitrary<NativeFrameRecord> =>
  fc
    .tuple(fc.integer({ min: 0, max: 31 }), bytes(length - 4))
    .map(([id, tail]) => ({ tag, body: bodyWithId(id, length, tail) }));

const stateRecord: fc.Arbitrary<NativeFrameRecord> = fc.oneof(
  bytes(24).map((body) => ({ tag: FRAME_RECORD.SET_VIEWPORT, body })),
  fc
    .uint8Array({ maxLength: 48 })
    .map((body) => ({ tag: FRAME_RECORD.SET_CHROME, body })),
  bytes(12).map((body) => ({ tag: FRAME_RECORD.SET_BACKGROUND, body })),
  bytes(12).map((body) => ({ tag: FRAME_RECORD.SET_PROGRAM_POINTER, body })),
  modifierRecord(FRAME_RECORD.SET_MODIFIER, 12),
  modifierRecord(FRAME_RECORD.SET_MODIFIER_BOX, 32),
  modifierRecord(FRAME_RECORD.SET_MODIFIER_CORNER, 20),
  fc.constant({
    tag: FRAME_RECORD.CLEAN_MODIFIERS,
    body: new Uint8Array(),
  }),
);

function decodeRecords(frame: Uint8Array): NativeFrameRecord[] {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let offset = FRAME_HEADER_SIZE + view.getUint32(8, true);
  const records: NativeFrameRecord[] = [];
  for (let index = 0; index < view.getUint16(6, true); index++) {
    const tag = view.getUint8(offset);
    const length = view.getUint32(offset + 4, true);
    const start = offset + FRAME_RECORD_TAG_SIZE;
    const end = start + length;
    records.push({ tag, body: frame.slice(start, end) });
    offset = end;
  }
  return records;
}

interface StateModel {
  readonly globals: Map<number, string>;
  readonly modifiers: Map<string, string>;
}

function hex(body: Uint8Array): string {
  return Array.from(body, (value) => value.toString(16).padStart(2, '0')).join(
    '',
  );
}

function applyRecords(
  state: StateModel,
  records: readonly NativeFrameRecord[],
): void {
  for (const record of records) {
    switch (record.tag) {
      case FRAME_RECORD.SET_VIEWPORT:
      case FRAME_RECORD.SET_CHROME:
      case FRAME_RECORD.SET_BACKGROUND:
      case FRAME_RECORD.SET_PROGRAM_POINTER:
        state.globals.set(record.tag, hex(record.body));
        break;
      case FRAME_RECORD.CLEAN_MODIFIERS:
        state.modifiers.clear();
        break;
      default: {
        const id = new DataView(
          record.body.buffer,
          record.body.byteOffset,
          record.body.byteLength,
        ).getUint32(0, true);
        state.modifiers.set(`${record.tag}:${id}`, hex(record.body));
      }
    }
  }
}

function finalState(
  ...recordGroups: readonly (readonly NativeFrameRecord[])[]
): {
  globals: readonly [number, string][];
  modifiers: readonly [string, string][];
} {
  const state: StateModel = { globals: new Map(), modifiers: new Map() };
  for (const records of recordGroups) applyRecords(state, records);
  return {
    globals: [...state.globals].sort(([left], [right]) => left - right),
    modifiers: [...state.modifiers].sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  };
}

describe('frame-commit compact context invariants', () => {
  it('round-trips every bounded optional context combination', () => {
    const optionalIdentity = fc.option(
      fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
      { nil: undefined },
    );
    const traceRef = fc.record({
      producerId: fc.constantFrom(1, 2, 3, 4, 5),
      producerSeq: fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
    });
    const contextArbitrary = fc.record(
      {
        commitRef: traceRef,
        causeRef: fc.option(traceRef, { nil: undefined }),
        sceneRevision: optionalIdentity,
        viewportRevision: optionalIdentity,
        inputSeq: optionalIdentity,
        gestureSeq: optionalIdentity,
        scenarioStepSeq: optionalIdentity,
      },
      { noNullPrototype: true },
    );

    fc.assert(
      fc.property(contextArbitrary, (context) => {
        const encoded = encodeFrame([], context as CompactFrameContextV2);
        const view = new DataView(
          encoded.bytes.buffer,
          encoded.bytes.byteOffset,
          encoded.bytes.byteLength,
        );
        const contextLength = view.getUint32(8, true);
        expect(
          decodeCompactFrameContextV2(
            encoded.bytes.subarray(
              FRAME_HEADER_SIZE,
              FRAME_HEADER_SIZE + contextLength,
            ),
          ),
        ).toEqual(context);
      }),
      { numRuns: 200 },
    );
  });

  it('state-frame compaction preserves the result of sequential application', () => {
    const records = fc.array(stateRecord, { maxLength: 24 });
    const nonEmptyRecords = fc.array(stateRecord, {
      minLength: 1,
      maxLength: 24,
    });
    fc.assert(
      fc.property(
        records,
        nonEmptyRecords,
        nonEmptyRecords,
        (initial, queued, incoming) => {
          const merged = decodeRecords(
            mergeStateFrameCommits(
              encodeFrame(queued).bytes,
              encodeFrame(incoming).bytes,
            ),
          );
          expect(finalState(initial, merged)).toEqual(
            finalState(initial, queued, incoming),
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});
