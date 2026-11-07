import { describe, expect, it } from 'vitest';
import { getOnboardingSteps } from './flow';

describe('account onboarding flow', () => {
  it('asks the role, then where the user found Crystal', () => {
    expect(getOnboardingSteps()).toEqual(['role', 'discovery_source']);
  });
});
