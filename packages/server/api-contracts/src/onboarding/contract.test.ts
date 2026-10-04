import { describe, expect, it } from 'vitest';
import { CompleteOnboardingSchema } from './contract';
import { EMPTY_ONBOARDING_ANSWERS } from './flow';

describe('onboarding completion boundary', () => {
  it('accepts a complete all-skipped snapshot and rejects owner claims, incomplete snapshots, invalid values and unsupported versions', () => {
    const input = { version: 1, answers: { ...EMPTY_ONBOARDING_ANSWERS } };
    expect(CompleteOnboardingSchema.safeParse(input).success).toBe(true);
    expect(
      CompleteOnboardingSchema.safeParse({ ...input, userId: 'other-account' })
        .success,
    ).toBe(false);
    expect(
      CompleteOnboardingSchema.safeParse({
        ...input,
        answers: { ...input.answers, userId: 'other-account' },
      }).success,
    ).toBe(false);
    expect(
      CompleteOnboardingSchema.safeParse({
        version: 1,
        answers: { role: null },
      }).success,
    ).toBe(false);
    expect(
      CompleteOnboardingSchema.safeParse({
        ...input,
        answers: { ...input.answers, role: 'freelancer' },
      }).success,
    ).toBe(false);
    for (const version of [0, -1, 1.5]) {
      expect(
        CompleteOnboardingSchema.safeParse({ ...input, version }).success,
      ).toBe(false);
    }
    expect(
      CompleteOnboardingSchema.safeParse({
        ...input,
        answers: { ...input.answers, roleOther: 'x'.repeat(501) },
      }).success,
    ).toBe(false);
    expect(
      CompleteOnboardingSchema.safeParse({
        ...input,
        answers: {
          ...input.answers,
          tools: ['figma', 'penpot', 'sketch', 'paper', 'other', 'figma'],
        },
      }).success,
    ).toBe(false);
  });
});
