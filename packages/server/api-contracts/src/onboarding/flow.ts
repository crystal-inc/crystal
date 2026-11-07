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
/**
 * The questions the product asks. Work context, company, tools and goals stay in the answer
 * schema (and are stored as null) so existing records and older clients remain valid.
 */
export function getOnboardingSteps(): readonly OnboardingStep[] {
  return ['role', 'discovery_source'];
}
