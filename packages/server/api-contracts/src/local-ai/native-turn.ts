import { z } from 'zod';
import { AgentActivityReportSchema } from '../agent/activity-report';
import { LocalAiIdSchema } from './id';
import { LocalAiNativeToolActivitySchema } from './native-tool-activity';

const text = z.string().max(1_000_000);
const id = LocalAiIdSchema.max(256);
const counter = z.number().int().nonnegative().safe();
/** Provider-reported reset as Unix seconds, within the JavaScript Date range. */
export const UsageLimitResetsAtSchema = z.number().int().positive().max(8_640_000_000_000);
export const NativeUserContentPartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text }).strict(),
  z
    .object({
      kind: z.literal('image'),
      image: z
        .object({
          mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
          base64: z
            .string()
            .min(1)
            .max(14 * 1024 * 1024),
          mentionId: z.string().max(512).optional(),
        })
        .strict(),
    })
    .strict(),
]);
export type NativeUserContentPart = z.infer<typeof NativeUserContentPartSchema>;
export const NativeTurnEventSchema = z.union([
  // Internal bridge facts, never chat messages or visible tool activity.
  z.object({ kind: z.literal('activity-report'), report: AgentActivityReportSchema }).strict(),
  z.object({ kind: z.literal('activity-report-unavailable'), reason: z.enum(['missing', 'malformed']) }).strict(),
  // Without a message ID this confirms the initial prompt in a relayed CLI turn.
  z.object({ kind: z.literal('input.delivered'), messageId: id.optional() }).strict(),
  z
    .object({ kind: z.literal('text-delta'), messageId: id, delta: text })
    .strict(),
  z.object({ kind: z.literal('text-done'), messageId: id, text }).strict(),
  z
    .object({
      kind: z.literal('crystal-tool'),
      callId: id,
      name: id,
      phase: z.literal('started'),
      arguments: z.unknown().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('crystal-tool'),
      callId: id,
      name: id,
      phase: z.literal('finished'),
      isError: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('native-tool'),
      activity: LocalAiNativeToolActivitySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('compaction'),
      status: z.enum(['running', 'completed']),
    })
    .strict(),
  z
    .object({
      kind: z.literal('usage'),
      usage: z
        .object({
          promptTokens: counter,
          completionTokens: counter,
          totalTokens: counter,
          reasoningTokens: counter.optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({ kind: z.literal('continuity'), conversationId: LocalAiIdSchema })
    .strict(),
  z
    .object({
      kind: z.literal('done'),
      status: z.enum(['completed', 'interrupted', 'failed']),
      reason: z
        .enum([
          'crystal-tools-unavailable',
          'executable-missing',
          'not-authenticated',
          'conversation-unavailable',
          'account-changed',
          'model-rerouted',
          'usage-limit',
          'rate-limited',
          'provider-error',
          'protocol-error',
        ])
        .optional(),
      message: z.string().max(500).optional(),
      usageLimitResetsAt: UsageLimitResetsAtSchema.optional(),
    })
    .strict(),
]);
export type NativeTurnEvent = z.infer<typeof NativeTurnEventSchema>;
