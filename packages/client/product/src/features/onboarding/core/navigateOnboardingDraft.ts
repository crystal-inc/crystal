import {
  getOnboardingSteps,
  type OnboardingAnswers,
  type OnboardingState,
  type OnboardingStep,
} from '@repo/api-contracts';
import { onboardingQuestions } from '../onboarding.definition';

type Pending = Extract<OnboardingState, { status: 'pending' }>;
type NavigationResult = {
  kind: 'question' | 'complete' | 'unchanged';
  state: Pending;
};

/** Skip is the explicit way to leave a question unanswered. */
export function isOnboardingStepAnswered(
  step: OnboardingStep,
  answers: OnboardingAnswers,
): boolean {
  const definition = onboardingQuestions[step];
  if (definition.kind === 'company') {
    return Boolean(answers.companyName?.trim() && answers.companySizeBucket);
  }
  const value = answers[definition.valueField];
  if (!value || value.length === 0) return false;
  const hasOther = Array.isArray(value)
    ? value.includes('other')
    : value === 'other';
  return !hasOther || Boolean(answers[definition.otherField]?.trim());
}

/** Navigation changes a local draft. Only the final step submits the whole questionnaire. */
export function navigateOnboardingDraft(
  state: Pending,
  direction: 'next' | 'back',
  skip = false,
  targetStep?: OnboardingStep,
): NavigationResult {
  if (
    direction === 'next' &&
    !skip &&
    !isOnboardingStepAnswered(state.currentStep, state.answers)
  ) {
    return { kind: 'unchanged', state };
  }
  const answers = { ...state.answers };
  const definition = onboardingQuestions[state.currentStep];
  if (skip) {
    if (definition.kind === 'company') {
      answers.companyName = null;
      answers.companySizeBucket = null;
    } else {
      answers[definition.valueField] = null;
      answers[definition.otherField] = null;
    }
  }
  const steps = getOnboardingSteps(answers);
  if (!steps.includes('company')) {
    answers.companyName = null;
    answers.companySizeBucket = null;
  }
  const index = steps.indexOf(state.currentStep);
  const target =
    targetStep === undefined
      ? index + (direction === 'next' ? 1 : -1)
      : steps.indexOf(targetStep);
  if (
    targetStep !== undefined &&
    (target < 0 ||
      (direction === 'back' ? target >= index : target !== index + 1))
  ) {
    return { kind: 'unchanged', state };
  }
  if (index < 0 || target < 0) return { kind: 'unchanged', state };
  const next = steps[target];
  return next
    ? { kind: 'question', state: { ...state, answers, currentStep: next } }
    : { kind: 'complete', state: { ...state, answers } };
}
