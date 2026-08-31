import { fc, it } from '@fast-check/vitest';
import type { RunStatusV1 } from '@repo/api-contracts';
import { describe, expect } from 'vitest';
import {
  createDesignRunViewState,
  reduceDesignRunEvent,
} from '../../../src/features/design-agent/designRunReducer';
import { digest, snapshot, statusEvent } from './_eventFixtures';

const statuses = [
  'AUTHORIZING',
  'NORMALIZING_INTENT',
  'PLANNING',
  'GENERATING',
  'COMPILING',
  'VALIDATING',
  'PREVIEWING',
] as const satisfies readonly RunStatusV1[];

describe('designRunReducer', () => {
  it.prop(
    [fc.array(fc.constantFrom(...statuses), { minLength: 1, maxLength: 30 })],
    { numRuns: 50 },
  )('reducing an exact replay twice is idempotent', (stages) => {
    const events = stages.map((stage, index) =>
      statusEvent(index + 1, stage),
    );
    const reduce = (input: typeof events) =>
      input.reduce(
        (state, event) => reduceDesignRunEvent(state, event),
        createDesignRunViewState(snapshot()),
      );

    expect(reduce([...events, ...events])).toEqual(reduce(events));
  });

  it('rejects a different durable event under an already observed sequence', () => {
    const first = statusEvent(1);
    const state = reduceDesignRunEvent(
      createDesignRunViewState(snapshot()),
      first,
    );

    expect(() =>
      reduceDesignRunEvent(state, {
        ...first,
        eventId: 'event-conflict',
        eventHash: digest('f'),
      }),
    ).toThrowError(
      expect.objectContaining({ code: 'DURABLE_EVENT_CONFLICT' }),
    );
  });

  it('rejects a durable sequence gap without fabricating intermediate state', () => {
    expect(() =>
      reduceDesignRunEvent(
        createDesignRunViewState(snapshot()),
        statusEvent(2),
      ),
    ).toThrowError(
      expect.objectContaining({
        code: 'DURABLE_SEQUENCE_GAP',
        expectedSequence: 1,
        receivedSequence: 2,
      }),
    );
  });

  it('maps durable status and candidate facts without mutating the snapshot', () => {
    const source = snapshot();
    const state = reduceDesignRunEvent(
      createDesignRunViewState(source),
      statusEvent(1, 'PLANNING'),
    );

    expect(state).toMatchObject({
      status: 'PLANNING',
      lastDurableSequence: 1,
      lastDurableEventId: 'event-1',
      lastDurableEventHash: digest('1'),
    });
    expect(source.status).toBe('CREATED');
    expect(Object.isFrozen(state)).toBe(true);
  });
});
