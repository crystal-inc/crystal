import { z } from 'zod';

export const ProviderConnectionRequestSchema = z.union([
  z
    .object({ action: z.literal('start'), method: z.literal('subscription') })
    .strict(),
  z
    .object({
      action: z.literal('start'),
      method: z.literal('api'),
      apiKey: z.string().trim().min(1).max(8192),
    })
    .strict(),
  z
    .object({ action: z.literal('status'), attemptId: z.string().uuid() })
    .strict(),
  z
    .object({ action: z.literal('cancel'), attemptId: z.string().uuid() })
    .strict(),
]);
export const ProviderConnectionResultSchema = z.discriminatedUnion('phase', [
  z
    .object({
      phase: z.literal('pending'),
      attemptId: z.string().uuid(),
      authUrl: z.string().url().optional(),
    })
    .strict(),
  z
    .object({
      phase: z.literal('connected'),
      method: z.enum(['subscription', 'api']),
      accountLabel: z.string().max(1024).nullable(),
    })
    .strict(),
  z.object({ phase: z.literal('cancelled') }).strict(),
]);
export type ProviderConnectionRequest = z.infer<
  typeof ProviderConnectionRequestSchema
>;
export type ProviderConnectionResult = z.infer<
  typeof ProviderConnectionResultSchema
>;
