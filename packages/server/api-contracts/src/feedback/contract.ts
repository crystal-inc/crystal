import { oc } from '@orpc/contract';
import { z } from 'zod';

export const FEEDBACK_LIMITS = {
  messageLength: 10_000,
  images: 4,
  /** The app makes a larger picture smaller before sending it. */
  imageBytes: 2 * 1024 * 1024,
} as const;

export const FeedbackKindSchema = z.enum(['bug', 'idea', 'other']);
export type FeedbackKind = z.infer<typeof FeedbackKindSchema>;

/** What someone tells us about the app, in their own words, with pictures they chose to add. */
export const FeedbackSchema = z
  .object({
    /** What they said it is about; null when they left that open. */
    kind: FeedbackKindSchema.nullable(),
    message: z.string().trim().min(1).max(FEEDBACK_LIMITS.messageLength),
    images: z
      .array(z.file().min(1).max(FEEDBACK_LIMITS.imageBytes))
      .max(FEEDBACK_LIMITS.images),
  })
  .strict();
export type Feedback = z.infer<typeof FeedbackSchema>;

export const feedbackContract = {
  send: oc.input(FeedbackSchema).output(z.object({}).strict()),
};
