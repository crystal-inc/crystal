import { z } from 'zod';
import { ACP_AGENT_ID_PREFIX, AgentIdSchema } from './identity';

export type AcpAgentId = `${typeof ACP_AGENT_ID_PREFIX}${string}`;

/** An ACP registry agent id; native provider ids are never installable here. */
export const AcpAgentIdSchema: z.ZodType<AcpAgentId> = z.custom<AcpAgentId>(
  (value) =>
    typeof value === 'string' &&
    value.startsWith(ACP_AGENT_ID_PREFIX) &&
    AgentIdSchema.safeParse(value).success,
);

/** A version is a folder name: no leading dot, no `..`, no separators. */
export const AGENT_VERSION_PATTERN = /^(?!\.)(?!.*\.\.)[A-Za-z0-9._+-]{1,64}$/;

export const AGENT_INSTALL_LIMITS = {
  path: 4096,
  archive: 2048,
  cmd: 1024,
  package: 214,
  agents: 256,
} as const;

const AgentVersionSchema = z.string().regex(AGENT_VERSION_PATTERN);
const AbsolutePathSchema = z
  .string()
  .startsWith('/')
  .max(AGENT_INSTALL_LIMITS.path)
  .refine((value) => !value.includes('\0'));

/**
 * What to run for an agent. The helper answers it from the registry; native
 * re-validates every value (https, digest, cmd containment) before use.
 */
export const AgentInstallPlanSchema: z.ZodType<AgentInstallPlan> = z.discriminatedUnion('source', [
  z
    .object({
      source: z.literal('user'),
      agentId: AcpAgentIdSchema,
      path: AbsolutePathSchema,
      version: AgentVersionSchema.optional(),
    })
    .strict(),
  z
    .object({
      source: z.literal('binary'),
      agentId: AcpAgentIdSchema,
      version: AgentVersionSchema,
      // Length only here; native enforces https.
      archive: z.string().min(1).max(AGENT_INSTALL_LIMITS.archive),
      sha256: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      cmd: z.string().min(1).max(AGENT_INSTALL_LIMITS.cmd),
    })
    .strict(),
  z
    .object({
      source: z.literal('npm'),
      agentId: AcpAgentIdSchema,
      version: AgentVersionSchema,
      package: z.string().min(1).max(AGENT_INSTALL_LIMITS.package),
    })
    .strict(),
]);
export type AgentInstallPlan =
  | { source: 'user'; agentId: AcpAgentId; path: string; version?: string }
  | {
      source: 'binary';
      agentId: AcpAgentId;
      version: string;
      archive: string;
      sha256?: string;
      cmd: string;
    }
  | { source: 'npm'; agentId: AcpAgentId; version: string; package: string };

/** A prepared agent runnable, as native reports it to the helper. Local only. */
export const AgentBindingSchema = z
  .object({
    path: AbsolutePathSchema,
    runtime: z.enum(['native', 'node']),
    version: z.string().min(1).max(64),
    source: z.enum(['crystal', 'user']),
    verified: z.boolean(),
  })
  .strict();
export type AgentBinding = z.infer<typeof AgentBindingSchema>;

export const AgentBindingsSchema = z
  .record(AcpAgentIdSchema, AgentBindingSchema)
  .refine((agents) => Object.keys(agents).length <= AGENT_INSTALL_LIMITS.agents);
