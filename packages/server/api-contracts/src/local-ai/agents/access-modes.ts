import { z } from 'zod';

/** The agent's own access modes, in menu order. */
export const AGENT_ACCESS_MODES = [
  'ask',
  'accept-edits',
  'approve-for-me',
  'full-access',
] as const;
export const AgentAccessModeSchema = z.enum(AGENT_ACCESS_MODES);
export type AgentAccessMode = z.infer<typeof AgentAccessModeSchema>;

/** Local agent client only; the hosted client never sets it. */
export const AGENT_ACCESS_MODE_HEADER = 'x-crystal-agent-access';

/** Unique, in menu order; unknown values dropped. */
export function orderedAccessModes(
  modes: Iterable<string>,
): readonly AgentAccessMode[] {
  const present = new Set(modes);
  return AGENT_ACCESS_MODES.filter((mode) => present.has(mode));
}

/** Header value → mode, or undefined for a missing or unknown value. */
export function parseAccessModeHeader(
  value: string | null | undefined,
): AgentAccessMode | undefined {
  const parsed = AgentAccessModeSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
