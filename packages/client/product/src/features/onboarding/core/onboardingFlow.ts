import { getOnboardingSteps, type OnboardingAnswers } from '@repo/api-contracts';
import type { PendingOnboarding } from './onboardingDraftStore';
import {
  onboardingAnswerOf,
  onboardingQuestions,
  type OnboardingQuestionStep,
} from '../onboarding.definition';

/** The steps the editor walks through: the server's questions, then optionally Connect AI. */
export type OnboardingFlowStep = OnboardingQuestionStep | 'connect_ai';

export function isQuestionStep(
  step: OnboardingFlowStep,
): step is OnboardingQuestionStep {
  return step !== 'connect_ai';
}

export function onboardingFlowSteps(
  connectAvailable: boolean,
): readonly OnboardingFlowStep[] {
  const questions = getOnboardingSteps().filter(
    (step): step is OnboardingQuestionStep => step in onboardingQuestions,
  );
  return connectAvailable ? [...questions, 'connect_ai'] : questions;
}

/**
 * A pending state the editor can show. An account that started under an older questionnaire can
 * be parked on a step that is no longer asked; it resumes at the first unanswered question.
 */
export function resumablePending(state: PendingOnboarding): PendingOnboarding {
  const questions = onboardingFlowSteps(false) as readonly OnboardingQuestionStep[];
  if ((questions as readonly string[]).includes(state.currentStep)) return state;
  const next =
    questions.find((step) => onboardingAnswerOf(step, state.answers) === null) ??
    questions[questions.length - 1]!;
  return { ...state, currentStep: next };
}

export function withAnswer(
  answers: OnboardingAnswers,
  step: OnboardingQuestionStep,
  value: string | null,
): OnboardingAnswers {
  const field = onboardingQuestions[step].valueField;
  const otherField = field === 'role' ? 'roleOther' : 'discoverySourceOther';
  return { ...answers, [field]: value, [otherField]: null } as OnboardingAnswers;
}

/** A step's name where steps are listed: the Tasks card and the editor's tabs. */
export function onboardingStepLabel(step: OnboardingFlowStep): string {
  return isQuestionStep(step) ? onboardingQuestions[step].taskLabel : 'Connect AI';
}
