import {
  getOnboardingSteps,
  type OnboardingAnswers,
} from '@repo/api-contracts';
import { Link, Sparks, GraphUp, type IconComponent } from '@repo/ui-kit/icons';
import type { PendingOnboarding } from './onboardingDraftStore';
import {
  onboardingAnswerOf,
  onboardingQuestions,
  type OnboardingQuestionStep,
} from '../onboarding.definition';

/** The device's own steps: sign in to its agents, then add Crystal to its agent apps. */
export type DeviceSetupStep = 'connect_ai' | 'mcp';

/** A new account's last step: whether it shares usage data. */
export type ShareUsageStep = 'share_usage';

/**
 * The steps the editor walks through: the server's questions, the device's setup, then a new
 * account's usage-data choice.
 */
export type OnboardingFlowStep =
  OnboardingQuestionStep | DeviceSetupStep | ShareUsageStep;

export function isQuestionStep(
  step: OnboardingFlowStep,
): step is OnboardingQuestionStep {
  return step !== 'connect_ai' && step !== 'mcp' && step !== 'share_usage';
}

export function isAgentStep(step: OnboardingFlowStep): step is DeviceSetupStep {
  return step === 'connect_ai' || step === 'mcp';
}

/**
 * Whether this device still has its setup to do. `unavailable`: the shell cannot add Crystal to
 * agent apps, so an account onboarding keeps its plain Connect AI step where the host has one.
 */
export type DeviceSetupStatus = 'pending' | 'done' | 'unavailable';

export function onboardingFlowSteps({
  questions,
  connect,
  device,
}: {
  /** The account has its questionnaire to answer. */
  readonly questions: boolean;
  /** The host can sign in device agents. */
  readonly connect: boolean;
  readonly device: DeviceSetupStatus;
}): readonly OnboardingFlowStep[] {
  const asked = questions
    ? getOnboardingSteps().filter(
        (step): step is OnboardingQuestionStep => step in onboardingQuestions,
      )
    : [];
  const share: readonly ShareUsageStep[] = questions ? ['share_usage'] : [];
  if (device === 'pending')
    return [
      ...asked,
      ...(connect ? (['connect_ai'] as const) : []),
      'mcp',
      ...share,
    ];
  // The device is set up once, whichever account does it.
  if (device === 'done') return [...asked, ...share];
  return questions && connect
    ? [...asked, 'connect_ai', ...share]
    : [...asked, ...share];
}

/**
 * A pending state the editor can show. An account that started under an older questionnaire can
 * be parked on a step that is no longer asked; it resumes at the first unanswered question.
 */
export function resumablePending(state: PendingOnboarding): PendingOnboarding {
  const questions = onboardingFlowSteps({
    questions: true,
    connect: false,
    device: 'done',
  }) as readonly OnboardingQuestionStep[];
  if ((questions as readonly string[]).includes(state.currentStep))
    return state;
  const next =
    questions.find(
      (step) => onboardingAnswerOf(step, state.answers) === null,
    ) ?? questions[questions.length - 1]!;
  return { ...state, currentStep: next };
}

export function withAnswer(
  answers: OnboardingAnswers,
  step: OnboardingQuestionStep,
  value: string | null,
): OnboardingAnswers {
  const field = onboardingQuestions[step].valueField;
  const otherField = field === 'role' ? 'roleOther' : 'discoverySourceOther';
  return {
    ...answers,
    [field]: value,
    [otherField]: null,
  } as OnboardingAnswers;
}

/** A step's name where steps are listed: the Tasks card and the editor's tabs. */
export function onboardingStepLabel(step: OnboardingFlowStep): string {
  if (step === 'connect_ai') return 'Connect agents';
  if (step === 'mcp') return 'Connect MCP';
  if (step === 'share_usage') return 'Usage data';
  return onboardingQuestions[step].taskLabel;
}

/** A step's glyph in the Tasks card, where a layer shows its type. */
export function onboardingStepIcon(step: OnboardingFlowStep): IconComponent {
  if (step === 'connect_ai') return Sparks;
  if (step === 'mcp') return Link;
  if (step === 'share_usage') return GraphUp;
  return onboardingQuestions[step].taskIcon;
}
