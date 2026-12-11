import { ACP_REGISTRY_ID_PATTERN } from '@repo/shared/acp-registry-id';
import { z } from 'zod';
import {
  type ManagedProvider,
  ManagedProviderSchema,
} from '../providers/identity';

export const ACP_AGENT_ID_PREFIX = 'acp:';

/** The ACP registry's agent id pattern, bounded to 64 characters. */
export const AcpRegistryIdSchema = z.string().regex(ACP_REGISTRY_ID_PATTERN);

/**
 * Open agent identity: a native provider or an ACP registry agent. The native
 * enums stay closed because shipped servers parse them; this id never crosses
 * that boundary.
 */
export type AgentId =
  | ManagedProvider
  | `${typeof ACP_AGENT_ID_PREFIX}${string}`;

export type ParsedAgentId =
  | { kind: 'native'; provider: ManagedProvider }
  | { kind: 'acp'; registryId: string };

export function parseAgentId(value: string): ParsedAgentId | null {
  const native = ManagedProviderSchema.safeParse(value);
  if (native.success) return { kind: 'native', provider: native.data };
  if (!value.startsWith(ACP_AGENT_ID_PREFIX)) return null;
  const registryId = AcpRegistryIdSchema.safeParse(
    value.slice(ACP_AGENT_ID_PREFIX.length),
  );
  return registryId.success
    ? { kind: 'acp', registryId: registryId.data }
    : null;
}

export const AgentIdSchema: z.ZodType<AgentId> = z.custom<AgentId>(
  (value) => typeof value === 'string' && parseAgentId(value) !== null,
);

export function acpAgentId(registryId: string): AgentId {
  if (!AcpRegistryIdSchema.safeParse(registryId).success) {
    throw new Error('INVALID_ACP_REGISTRY_ID');
  }
  return `${ACP_AGENT_ID_PREFIX}${registryId}`;
}

export type AcpAgentId = `${typeof ACP_AGENT_ID_PREFIX}${string}`;

/** An ACP registry agent id; native provider ids are never installable. */
export const AcpAgentIdSchema: z.ZodType<AcpAgentId> = z.custom<AcpAgentId>(
  (value) =>
    typeof value === 'string' &&
    value.startsWith(ACP_AGENT_ID_PREFIX) &&
    AgentIdSchema.safeParse(value).success,
);
