import { describe, expect, it } from 'vitest';
import { EMPTY_ONBOARDING_ANSWERS, getOnboardingSteps } from './flow';

describe('account onboarding flow', () => {
  it('asks discovery second and includes company only for company contexts', () => {
    expect(getOnboardingSteps(EMPTY_ONBOARDING_ANSWERS)).toEqual([
      'role',
      'discovery_source',
      'work_context',
      'tools',
      'goals',
    ]);
    expect(
      getOnboardingSteps({
        ...EMPTY_ONBOARDING_ANSWERS,
        workContext: 'company_owner',
      }),
    ).toEqual([
      'role',
      'discovery_source',
      'work_context',
      'company',
      'tools',
      'goals',
    ]);
  });
});
