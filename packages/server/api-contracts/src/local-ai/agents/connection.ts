import { z } from 'zod';
import { AGENT_CATALOG_LIMITS } from './catalog';

/**
 * What an API key pasted for an ACP agent may be: printable ASCII without whitespace, at most
 * `maxLength` characters. The helper stores it under the same rule, so a key it could not store is
 * refused here, before it is sent.
 */
export const AGENT_API_KEY = {
  /** Also the shortest text the helper cuts out of an agent's words, so no stored key is too short to be. */
  minLength: 8,
  pattern: /^[\x21-\x7E]+$/,
  maxLength: 8192,
} as const;

/** An API key pasted for an ACP agent, trimmed: the one rule the product checks and the helper enforces. */
export const AgentApiKeySchema = z
  .string()
  .trim()
  .min(AGENT_API_KEY.minLength)
  .max(AGENT_API_KEY.maxLength)
  .regex(AGENT_API_KEY.pattern);

/**
 * Signing an ACP agent in again from Crystal, carried by the local `agent-connect` /
 * `agent-connection` helper frames only. `start` without a method checks the agent now (the user
 * may have signed in in a terminal) and answers its outcome directly; `start` with an `agent`-type
 * method runs that sign-in and answers `pending` with an attempt to poll by `status`; `start` with
 * a method and an `apiKey` checks the key for an API-key method, stores it when the agent does not
 * reject it, and answers like a check.
 */
export const AgentConnectionRequestSchema = z.union([
  z
    .object({
      action: z.literal('start'),
      methodId: z.string().min(1).max(128).optional(),
    })
    .strict(),
  // Signs in with an API key the user pasted for an agent's API-key method (one whose descriptor
  // carries `_meta['api-key']`). The key goes to the
  // helper only: it is stored there and never traced, logged or echoed back.
  z
    .object({
      action: z.literal('start'),
      methodId: z.string().min(1).max(128),
      apiKey: AgentApiKeySchema,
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
