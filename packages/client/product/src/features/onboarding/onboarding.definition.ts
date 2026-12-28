import type { OnboardingAnswers, OnboardingStep } from '@repo/api-contracts';
import {
  AppWindow,
  Braces,
  Columns3,
  Group,
  LayoutGrid,
  MessageCircle,
  MoreHorizontal,
  Pen,
  Rocket,
  Search,
  Share,
  User,
  BrainElectricity,
  XLogo,
  type IconComponent,
} from '@repo/ui-kit/icons';

export interface OnboardingChoice {
  readonly value: string;
  readonly label: string;
  readonly detail: string;
  readonly icon: IconComponent;
}

export interface OnboardingQuestion {
  /** The step's name where steps are listed (the Tasks card). */
  readonly taskLabel: string;
  readonly taskIcon: IconComponent;
  readonly title: string;
  readonly description: string;
  readonly valueField: 'role' | 'discoverySource';
  readonly options: readonly OnboardingChoice[];
  /** The quiet line under Continue, e.g. "Not sure yet? Skip for now". */
  readonly skip: { readonly prompt: string; readonly action: string };
}

/** Copy and presentation live here; the shared contract owns codes and flow rules. */
export const onboardingQuestions: Readonly<
  Record<OnboardingStep & ('role' | 'discovery_source'), OnboardingQuestion>
> = {
  role: {
    taskLabel: 'Your role',
    taskIcon: User,
    title: 'What do you design most days?',
    description: 'We’ll set up your first file around it.',
    valueField: 'role',
    options: [
      {
        value: 'product_designer',
        label: 'Product designer',
        detail: 'Interfaces and flows',
        icon: LayoutGrid,
      },
      {
        value: 'graphic_designer',
        label: 'Brand designer',
        detail: 'Identity and campaigns',
        icon: Pen,
      },
      {
        value: 'frontend_developer',
        label: 'Frontend developer',
        detail: 'Building the UI',
        icon: AppWindow,
      },
      {
        value: 'product_manager',
        label: 'Product manager',
        detail: 'Specs and reviews',
        icon: Columns3,
      },
      {
        value: 'design_engineer',
        label: 'Design engineer',
        detail: 'Design that ships',
        icon: Braces,
      },
      {
        value: 'founder',
        label: 'Founder',
        detail: 'A bit of everything',
        icon: Rocket,
      },
    ],
    skip: { prompt: 'Not sure yet?', action: 'Skip for now' },
  },
  discovery_source: {
    taskLabel: 'How you found us',
    taskIcon: Search,
    title: 'How did you find Crystal?',
    description: 'One tap. It helps a small team a lot.',
    valueField: 'discoverySource',
    options: [
      {
        value: 'twitter',
        label: 'X / Twitter',
        detail: 'Posts and threads',
        icon: XLogo,
      },
      {
        value: 'reddit',
        label: 'Reddit',
        detail: 'Communities and threads',
        icon: MessageCircle,
      },
      {
        value: 'social',
        label: 'Other social',
        detail: 'LinkedIn, Bluesky',
        icon: Share,
      },
      {
        // The stored value predates agents other than ChatGPT; it now names any of them.
        value: 'chatgpt',
        label: 'Agent',
        detail: 'ChatGPT, Claude or another',
        icon: BrainElectricity,
      },
      {
        value: 'friends_colleagues',
        label: 'Friend or colleague',
        detail: 'Word of mouth',
        icon: Group,
      },
      {
        value: 'search',
        label: 'Search',
        detail: 'Google and others',
        icon: Search,
      },
      {
        value: 'other',
        label: 'Other',
        detail: 'Somewhere else',
        icon: MoreHorizontal,
      },
    ],
    skip: { prompt: 'Rather not say?', action: 'Skip' },
  },
};

export type OnboardingQuestionStep = keyof typeof onboardingQuestions;

/** The answer a question records, or null while it is unanswered. */
export function onboardingAnswerOf(
  step: OnboardingQuestionStep,
  answers: OnboardingAnswers,
): string | null {
  return answers[onboardingQuestions[step].valueField];
}
