import { describe, expect, it } from 'vitest';
import { FEEDBACK_LIMITS, FeedbackSchema } from './contract';

const image = (bytes = 1) =>
  new File([new Uint8Array(bytes)], 'canvas.png', { type: 'image/png' });

describe('feedback boundary', () => {
  it('takes a message with or without a kind and pictures, and trims it', () => {
    expect(
      FeedbackSchema.parse({ kind: 'bug', message: ' Hi ', images: [] }),
    ).toEqual({ kind: 'bug', message: 'Hi', images: [] });
    expect(
      FeedbackSchema.safeParse({ kind: null, message: 'Hi', images: [image()] })
        .success,
    ).toBe(true);
  });

  it('refuses an unknown kind, an empty or oversized message, oversized pictures and owner claims', () => {
    for (const invalid of [
      { kind: 'praise' },
      { message: '  ' },
      { message: 'a'.repeat(FEEDBACK_LIMITS.messageLength + 1) },
      { images: [image(0)] },
      { images: [image(FEEDBACK_LIMITS.imageBytes + 1)] },
      {
        images: Array.from({ length: FEEDBACK_LIMITS.images + 1 }, () =>
          image(),
        ),
      },
      { userId: 'other-account' },
    ])
      expect(
        FeedbackSchema.safeParse({
          kind: null,
          message: 'Hi',
          images: [],
          ...invalid,
        }).success,
      ).toBe(false);
  });
});
