import { z } from 'zod';

/** Why a turn ended `failed`. Closed: the client's catalogue owns the words. */
export const AGENT_TURN_FAILURE_CODES = [
  'model-unavailable',
  'device-not-bound',
  'device-unreachable',
  'device-recovery-unavailable',
  'model-usage-limit',
  'model-rate-limited',
  'model-overloaded',
  'model-refused',
  'model-context-too-long',
  'model-output-truncated',
  'model-failed',
  'deadline-exceeded',
  'step-limit',
  'token-budget',
  'history-limit',
  'no-progress',
  'document-unavailable',
  'retries-exhausted',
  'interrupted',
  'internal',
] as const;
export const AgentTurnFailureCodeSchema = z.enum(AGENT_TURN_FAILURE_CODES);
export type AgentTurnFailureCode = (typeof AGENT_TURN_FAILURE_CODES)[number];
