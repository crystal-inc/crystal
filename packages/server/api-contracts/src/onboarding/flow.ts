import type { OnboardingAnswers, OnboardingStep } from './contract';

export const EMPTY_ONBOARDING_ANSWERS: Readonly<OnboardingAnswers> = {
  role: null,
  roleOther: null,
  discoverySource: null,
  discoverySourceOther: null,
  workContext: null,
  workContextOther: null,
  companyName: null,
  companySizeBucket: null,
  tools: null,
  toolsOther: null,
  goals: null,
  goalsOther: null,
};
export function getOnboardingSteps(
  answers: Pick<OnboardingAnswers, 'workContext'>,
): readonly OnboardingStep[] {
  return answers.workContext === 'company_employee' ||
    answers.workContext === 'company_owner'
    ? ['role', 'discovery_source', 'work_context', 'company', 'tools', 'goals']
    : ['role', 'discovery_source', 'work_context', 'tools', 'goals'];
}
