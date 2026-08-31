import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  decodeCompactFrameContextV2,
  type CompactFrameContextV2,
} from '@repo/renderer/render-core/trace';
import {
  encodeFrame,
  FRAME_HEADER_SIZE,
} from '../../src/host/render-core/nativeFrameCodec';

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
});
