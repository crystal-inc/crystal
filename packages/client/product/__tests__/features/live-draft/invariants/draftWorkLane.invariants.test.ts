import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createDraftWorkLane } from '@/features/live-draft/draftWorkLane';

it.prop([fc.uniqueArray(fc.integer(), { minLength: 0, maxLength: 32 })])(
  'visibly applies every accepted value once in source order within capacity',
  async (values) => {
    const visible: number[] = [];
    let maxRetained = 0;
    const lane = createDraftWorkLane<number>({
      capacity: Math.max(1, values.length),
      process: async (value) => {
        visible.push(value);
        return 'visible';
      },
      onTransition: (state) => {
        maxRetained = Math.max(maxRetained, state.retained);
      },
    });

    for (const value of values) {
      expect(lane.accept(value)).toBe('accepted');
    }
    await lane.whenIdle();

    expect(visible).toEqual(values);
    expect(maxRetained).toBeLessThanOrEqual(Math.max(1, values.length));
    expect(lane.inspect()).toMatchObject({
      accepted: values.length,
      visiblyApplied: values.length,
      rejected: 0,
      retained: 0,
    });
  },
);
