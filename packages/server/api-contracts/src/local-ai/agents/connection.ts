import { z } from 'zod';
import { AGENT_CATALOG_LIMITS } from './catalog';

/**
 * Signing an ACP agent in again from Crystal, carried by the local `agent-connect` /
 * `agent-connection` helper frames only. `start` without a method checks the agent now (the user
 * may have signed in in a terminal) and answers its outcome directly; `start` with an `agent`-type
 * method runs that sign-in and answers `pending` with an attempt to poll by `status`.
 */
export const AgentConnectionRequestSchema = z.union([
  z
    .object({
      action: z.literal('start'),
      methodId: z.string().min(1).max(128).optional(),
    })
    .strict(),
  z
    .object({ action: z.literal('status'), attemptId: z.string().uuid() })
    .strict(),
  z
    .object({ action: z.literal('cancel'), attemptId: z.string().uuid() })
    .strict(),
]);
export type AgentConnectionRequest = z.infer<
  typeof AgentConnectionRequestSchema
>;

/** `not-signed-in` carries the terminal command that signs the agent in, when there is one. */
export const AgentConnectionResultSchema = z.discriminatedUnion('phase', [
  z
    .object({ phase: z.literal('pending'), attemptId: z.string().uuid() })
    .strict(),
  z.object({ phase: z.literal('connected') }).strict(),
  z
    .object({
      phase: z.literal('not-signed-in'),
      loginCommand: z
        .string()
        .min(1)
        .max(AGENT_CATALOG_LIMITS.loginCommand)
        .optional(),
    })
    .strict(),
  z.object({ phase: z.literal('cancelled') }).strict(),
]);
export type AgentConnectionResult = z.infer<typeof AgentConnectionResultSchema>;
