import { fc } from '@fast-check/vitest';
import {
  TWIN_MESSAGE_LIMITS,
  type TwinToHostMessage,
} from '../../../../src/html-export/twin/bridgeMessages';

const id = fc.string({ minLength: 1, maxLength: TWIN_MESSAGE_LIMITS.id });
const optionalId = fc.string({ maxLength: TWIN_MESSAGE_LIMITS.id });
const message = fc.string({ maxLength: TWIN_MESSAGE_LIMITS.message });
const bounded = fc.double({
  min: -TWIN_MESSAGE_LIMITS.delta,
  max: TWIN_MESSAGE_LIMITS.delta,
  noNaN: true,
});

/** Any value at all, hostile shapes included. */
export const anyData = fc.anything();

const occurrenceQuad = fc.record({
  key: fc.string({ minLength: 1, maxLength: TWIN_MESSAGE_LIMITS.occurrence }),
  nodeId: id,
  quad: fc.tuple(
    bounded,
    bounded,
    bounded,
    bounded,
    bounded,
    bounded,
    bounded,
    bounded,
  ),
});

/** Every valid twin → host message. */
export const twinToHostMessage: fc.Arbitrary<TwinToHostMessage> = fc.oneof(
  fc.constant({ type: 'crystal:ready' } as const),
  fc.constant({ type: 'crystal:back' } as const),
  fc.record({
    type: fc.constant('crystal:navigate' as const),
    frameId: id,
    entryId: optionalId,
  }),
  fc.record({
    type: fc.constant('crystal:diagnostic' as const),
    entryId: optionalId,
    nodeId: optionalId,
    message,
  }),
  fc.record({
    type: fc.constant('crystal:patch-failed' as const),
    message,
  }),
  fc.record({
    type: fc.constant('crystal:select' as const),
    key: fc.string({ minLength: 1, maxLength: TWIN_MESSAGE_LIMITS.occurrence }),
    nodeId: id,
  }),
  fc.record({
    type: fc.constant('crystal:modifier' as const),
    primary: fc.boolean(),
  }),
  fc.record({
    type: fc.constant('crystal:inspect-geometry' as const),
    hover: fc.option(occurrenceQuad, { nil: null }),
    selection: fc.array(occurrenceQuad, { maxLength: 4 }),
  }),
  fc.record({
    type: fc.constant('crystal:input' as const),
    input: fc.oneof(
      fc.record({
        kind: fc.constant('key' as const),
        key: fc.string({ minLength: 1, maxLength: TWIN_MESSAGE_LIMITS.key }),
        code: fc.string({ maxLength: TWIN_MESSAGE_LIMITS.key }),
        metaKey: fc.boolean(),
        ctrlKey: fc.boolean(),
        altKey: fc.boolean(),
        shiftKey: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant('wheel' as const),
        deltaX: bounded,
        deltaY: bounded,
        deltaMode: fc.constantFrom(0 as const, 1 as const, 2 as const),
        clientX: bounded,
        clientY: bounded,
        ctrlKey: fc.boolean(),
        metaKey: fc.boolean(),
        canScrollX: fc.boolean(),
        canScrollY: fc.boolean(),
      }),
    ),
  }),
);
