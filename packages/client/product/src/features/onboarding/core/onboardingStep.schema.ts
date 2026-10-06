import { z } from 'zod';
import {
  OnboardingAnswersSchema,
  type OnboardingAnswers,
  type OnboardingStep,
} from '@repo/api-contracts';
import { onboardingQuestions } from '../onboarding.definition';

const fields = OnboardingAnswersSchema.shape;
const otherDescriptionSchema = fields.roleOther.unwrap().trim().min(1);

function choiceAnswerSchema(value: z.ZodType<string | string[]>) {
  return z
    .object({ value, other: fields.roleOther })
    .refine(({ value, other }) => {
      const hasOther = Array.isArray(value)
        ? value.includes('other')
        : value === 'other';
      return !hasOther || otherDescriptionSchema.safeParse(other).success;
    });
}

const choiceSchemas = {
  role: choiceAnswerSchema(fields.role.unwrap()),
  discoverySource: choiceAnswerSchema(fields.discoverySource.unwrap()),
  workContext: choiceAnswerSchema(fields.workContext.unwrap()),
  tools: choiceAnswerSchema(fields.tools.unwrap().min(1)),
  goals: choiceAnswerSchema(fields.goals.unwrap().min(1)),
};
const companySchema = OnboardingAnswersSchema.pick({
  companyName: true,
  companySizeBucket: true,
}).extend({
  companyName: fields.companyName.unwrap().trim().min(1),
  companySizeBucket: fields.companySizeBucket.unwrap(),
});

/** Validation only controls Continue; Skip permits empty answers. */
export function isOnboardingStepAnswered(
  step: OnboardingStep,
  answers: OnboardingAnswers,
): boolean {
  const definition = onboardingQuestions[step];
  if (definition.kind === 'company') {
    return companySchema.safeParse({
      companyName: answers.companyName,
      companySizeBucket: answers.companySizeBucket,
    }).success;
  }
  return choiceSchemas[definition.valueField].safeParse({
    value: answers[definition.valueField],
    other: answers[definition.otherField],
  }).success;
}
