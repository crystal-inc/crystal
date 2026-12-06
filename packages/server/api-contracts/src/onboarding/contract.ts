import { oc } from '@orpc/contract';
import { z } from 'zod';

export const OnboardingStepSchema = z.enum([
  'role',
  'discovery_source',
  'work_context',
  'company',
  'tools',
  'goals',
]);
export type OnboardingStep = z.infer<typeof OnboardingStepSchema>;
export const OnboardingRoleSchema = z.enum([
  'product_designer',
  'graphic_designer',
  'design_engineer',
  'frontend_developer',
  'product_manager',
  'founder',
  'other',
]);
// Values no longer offered (`youtube`, `newsletter`, …) stay: answers already stored use them.
export const OnboardingDiscoverySourceSchema = z.enum([
  'twitter',
  'social',
  'chatgpt',
  'google',
  'reddit',
  'friends_colleagues',
  'youtube',
  'product_hunt',
  'newsletter',
  'search',
  'other',
]);
export const OnboardingWorkContextSchema = z.enum([
  'company_employee',
  'company_owner',
  'freelancer',
  'personal',
  'other',
]);
export const OnboardingCompanySizeSchema = z.enum([
  '1',
  '2_10',
  '11_50',
  '51_200',
  '201_1000',
  '1001_plus',
]);
export const OnboardingToolSchema = z.enum([
  'figma',
  'penpot',
  'sketch',
  'paper',
  'other',
]);
export const OnboardingGoalSchema = z.enum([
  'interfaces',
  'prototypes',
  'improve_designs',
  'client_projects',
  'learning',
  'other',
]);
const otherText = z.string().max(500).nullable();
const companyName = z.string().max(255).nullable();
export const OnboardingAnswersSchema = z
  .object({
    role: OnboardingRoleSchema.nullable(),
    roleOther: otherText,
    discoverySource: OnboardingDiscoverySourceSchema.nullable(),
    discoverySourceOther: otherText,
    workContext: OnboardingWorkContextSchema.nullable(),
    workContextOther: otherText,
    companyName,
    companySizeBucket: OnboardingCompanySizeSchema.nullable(),
    tools: z.array(OnboardingToolSchema).max(5).nullable(),
    toolsOther: otherText,
    goals: z.array(OnboardingGoalSchema).max(6).nullable(),
    goalsOther: otherText,
  })
  .strict();
export type OnboardingAnswers = z.infer<typeof OnboardingAnswersSchema>;
const stateFields = {
  version: z.number().int().positive(),
  revision: z.number().int().nonnegative(),
  answers: OnboardingAnswersSchema,
};
export const OnboardingStateSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_required') }).strict(),
  z
    .object({
      status: z.literal('pending'),
      ...stateFields,
      currentStep: OnboardingStepSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal('completed'),
      ...stateFields,
      completedAt: z.string().datetime(),
    })
    .strict(),
]);
export type OnboardingState = z.infer<typeof OnboardingStateSchema>;
export const CompleteOnboardingSchema = z
  .object({
    version: z.number().int().positive(),
    answers: OnboardingAnswersSchema,
  })
  .strict();
export type CompleteOnboarding = z.infer<typeof CompleteOnboardingSchema>;
export const onboardingContract = {
  get: oc.output(OnboardingStateSchema),
  complete: oc.input(CompleteOnboardingSchema).output(OnboardingStateSchema),
};
