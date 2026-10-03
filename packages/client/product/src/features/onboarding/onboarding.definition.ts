import type { OnboardingStep } from '@repo/api-contracts';
import type { OnboardingIconName } from './components/OnboardingIcon';

interface Choice {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
  readonly icon?: OnboardingIconName;
}
interface QuestionBase {
  readonly title: string;
  readonly description: string;
}
interface ChoiceQuestion extends QuestionBase {
  readonly kind: 'single' | 'multiple';
  readonly layout: 'cards' | 'list';
  readonly valueField:
    | 'role'
    | 'discoverySource'
    | 'workContext'
    | 'tools'
    | 'goals';
  readonly otherField:
    | 'roleOther'
    | 'discoverySourceOther'
    | 'workContextOther'
    | 'toolsOther'
    | 'goalsOther';
  readonly options: readonly Choice[];
  readonly other: { readonly label: string; readonly placeholder: string };
}
interface CompanyQuestion extends QuestionBase {
  readonly kind: 'company';
  readonly nameLabel: string;
  readonly namePlaceholder: string;
  readonly sizeLabel: string;
  readonly sizes: readonly Choice[];
}
export type OnboardingQuestion = ChoiceQuestion | CompanyQuestion;

/** Copy and presentation live here; the shared contract owns codes and flow rules. */
export const onboardingQuestions: Readonly<
  Record<OnboardingStep, OnboardingQuestion>
> = {
  role: {
    kind: 'single',
    layout: 'cards',
    valueField: 'role',
    otherField: 'roleOther',
    title: 'What’s your main role?',
    description: 'A little context about the work you do.',
    options: [
      {
        value: 'product_designer',
        label: 'Product designer',
        detail: 'UI / UX design',
        icon: 'layout-template',
      },
      {
        value: 'graphic_designer',
        label: 'Graphic designer',
        detail: 'Visual & brand design',
        icon: 'palette',
      },
      {
        value: 'design_engineer',
        label: 'Design engineer',
        detail: 'Design & code',
        icon: 'component',
      },
      {
        value: 'frontend_developer',
        label: 'Frontend developer',
        detail: 'Interfaces & implementation',
        icon: 'code-xml',
      },
      {
        value: 'product_manager',
        label: 'Product manager',
        detail: 'Strategy & product',
        icon: 'panels-top-left',
      },
      {
        value: 'founder',
        label: 'Founder',
        detail: 'Building a company',
        icon: 'rocket',
      },
      { value: 'other', label: 'Other', icon: 'ellipsis' },
    ],
    other: { label: 'Your role', placeholder: 'e.g. ux researcher' },
  },
  discovery_source: {
    kind: 'single',
    layout: 'cards',
    valueField: 'discoverySource',
    otherField: 'discoverySourceOther',
    title: 'Where did you first hear about Crystal?',
    description: 'Choose where you first discovered us.',
    options: [
      { value: 'twitter', label: 'X (Twitter)', icon: 'at-sign' },
      { value: 'chatgpt', label: 'ChatGPT', icon: 'message-circle' },
      { value: 'google', label: 'Google', icon: 'search' },
      { value: 'reddit', label: 'Reddit', icon: 'messages-square' },
      {
        value: 'friends_colleagues',
        label: 'Friends',
        icon: 'users-round',
      },
      { value: 'youtube', label: 'YouTube', icon: 'play' },
      { value: 'other', label: 'Other', icon: 'ellipsis' },
    ],
    other: {
      label: 'Where did you hear about us? (optional)',
      placeholder: 'e.g. a newsletter or an event',
    },
  },
  work_context: {
    kind: 'single',
    layout: 'list',
    valueField: 'workContext',
    otherField: 'workContextOther',
    title: 'How will you use Crystal?',
    description: 'Choose the main context for your projects.',
    options: [
      {
        value: 'company_employee',
        label: 'At the company I work for',
        icon: 'building-2',
      },
      {
        value: 'company_owner',
        label: 'At my own company',
        icon: 'briefcase-business',
      },
      {
        value: 'freelancer',
        label: 'For clients, as a freelancer',
        icon: 'handshake',
      },
      { value: 'personal', label: 'For personal projects', icon: 'user-round' },
      { value: 'other', label: 'Another context', icon: 'ellipsis' },
    ],
    other: {
      label: 'Your project context',
      placeholder: 'e.g. open-source projects',
    },
  },
  company: {
    kind: 'company',
    title: 'Tell us about your company',
    description: 'A little context about where you create.',
    nameLabel: 'Company name (optional)',
    namePlaceholder: 'e.g. acme',
    sizeLabel: 'How many people work at your company?',
    sizes: [
      { value: '1', label: 'Just me' },
      { value: '2_10', label: '2–10' },
      { value: '11_50', label: '11–50' },
      { value: '51_200', label: '51–200' },
      { value: '201_1000', label: '201–1,000' },
      { value: '1001_plus', label: '1,001+' },
    ],
  },
  tools: {
    kind: 'multiple',
    layout: 'cards',
    valueField: 'tools',
    otherField: 'toolsOther',
    title: 'What have you designed with?',
    description: 'Select all the tools you’ve used so far.',
    options: [
      { value: 'figma', label: 'Figma', icon: 'figma' },
      { value: 'penpot', label: 'Penpot', icon: 'penpot' },
      { value: 'sketch', label: 'Sketch', icon: 'sketch' },
      { value: 'paper', label: 'Paper', icon: 'paper' },
      { value: 'other', label: 'Other tools', icon: 'ellipsis' },
    ],
    other: { label: 'Which tools?', placeholder: 'e.g. framer' },
  },
  goals: {
    kind: 'multiple',
    layout: 'list',
    valueField: 'goals',
    otherField: 'goalsOther',
    title: 'What will you create?',
    description: 'Choose everything you’d like to do with Crystal.',
    options: [
      {
        value: 'interfaces',
        label: 'App & website interfaces',
        icon: 'panels-top-left',
      },
      {
        value: 'prototypes',
        label: 'Prototypes & new ideas',
        icon: 'lightbulb',
      },
      {
        value: 'improve_designs',
        label: 'Improvements to existing designs',
        icon: 'sliders-horizontal',
      },
      {
        value: 'client_projects',
        label: 'Projects for clients',
        icon: 'briefcase-business',
      },
      {
        value: 'learning',
        label: 'Learning & experiments',
        icon: 'flask-conical',
      },
      { value: 'other', label: 'Something else', icon: 'ellipsis' },
    ],
    other: {
      label: 'What else would you like to do?',
      placeholder: 'e.g. building a design system',
    },
  },
};
