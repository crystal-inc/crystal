import { z } from 'zod';
import { type AcpAgentId, AcpAgentIdSchema } from './identity';

/** A version is a folder name: no leading dot, no `..`, no separators. */
export const AGENT_VERSION_PATTERN = /^(?!\.)(?!.*\.\.)[A-Za-z0-9._+-]{1,64}$/;

const AGENT_INSTALL_LIMITS = {
  path: 4096,
  archive: 2048,
  cmd: 1024,
  package: 214,
  agents: 256,
} as const;

/** npm package-name grammar: optional lowercase scope, no leading `-`, `.` or `_`. */
const NPM_PACKAGE_NAME_PATTERN =
  /^(?:@[a-z0-9~][a-z0-9-._~]*\/)?[a-z0-9~][a-z0-9-._~]*$/;

/** Native refuses anything but a plain https URL; the helper falls through to the next source instead. */
function isPlainHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      // The URL parser drops the default port, so only an explicit other port remains.
      url.port === ''
    );
  } catch {
    return false;
  }
}

/**
 * A path inside the extracted archive, exactly what the native installer accepts: after an
 * optional `./`, no trailing `/`, a first component that is a normal name, and no `..`.
 * Empty and `.` components after the first are accepted (native stores `a//b` as `a/b`).
 */
function isContainedCommand(value: string): boolean {
  if (value.includes('\0')) return false;
  // Native limits bytes, the schema's `max` limits UTF-16 units.
  if (new TextEncoder().encode(value).length > AGENT_INSTALL_LIMITS.cmd) {
    return false;
  }
  const relative = value.startsWith('./') ? value.slice(2) : value;
  if (relative.endsWith('/')) return false;
  const [first, ...rest] = relative.split('/');
  return (
    first !== '' &&
    first !== '.' &&
    first !== '..' &&
    rest.every((part) => part !== '..')
  );
}

const AgentVersionSchema = z.string().regex(AGENT_VERSION_PATTERN);
const AbsolutePathSchema = z
  .string()
  .startsWith('/')
  .max(AGENT_INSTALL_LIMITS.path)
  .refine((value) => !value.includes('\0'));

const LaunchStringSchema = z.string().refine((value) => !value.includes('\0'));
/** Registry-provided launch settings retained with the installed distribution. */
export const AgentRegistryLaunchSchema = z
  .strictObject({
    args: z.array(LaunchStringSchema),
    env: z.record(
      LaunchStringSchema.refine((key) => key.length > 0 && !key.includes('=')),
      LaunchStringSchema,
    ),
  })
  .refine(
    (launch) => new TextEncoder().encode(JSON.stringify(launch)).length <= 8 * 1024,
  );
export type AgentRegistryLaunch = z.infer<typeof AgentRegistryLaunchSchema>;

/**
 * What to run for an agent. The helper answers it from the registry; native
 * re-validates every value (https, digest, cmd containment) before use.
 */
export const AgentInstallPlanSchema: z.ZodType<AgentInstallPlan> =
  z.discriminatedUnion('source', [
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
        // Native's rules, so a binary it would refuse never leaves the helper.
        archive: z
          .string()
          .min(1)
          .max(AGENT_INSTALL_LIMITS.archive)
          .refine(isPlainHttpsUrl),
        sha256: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
        cmd: z
          .string()
          .min(1)
          .max(AGENT_INSTALL_LIMITS.cmd)
          .refine(isContainedCommand),
        registryLaunch: AgentRegistryLaunchSchema.optional(),
      })
      .strict(),
    z
      .object({
        source: z.literal('npm'),
        agentId: AcpAgentIdSchema,
        version: AgentVersionSchema,
        package: z
          .string()
          .max(AGENT_INSTALL_LIMITS.package)
          .regex(NPM_PACKAGE_NAME_PATTERN),
        registryLaunch: AgentRegistryLaunchSchema.optional(),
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
      registryLaunch?: AgentRegistryLaunch;
    }
  | {
      source: 'npm';
      agentId: AcpAgentId;
      version: string;
      package: string;
      registryLaunch?: AgentRegistryLaunch;
    };

/** A prepared agent runnable, as native reports it to the helper. Local only. */
export const AgentBindingSchema = z
  .object({
    path: AbsolutePathSchema,
    runtime: z.enum(['native', 'node']),
    version: z.string().min(1).max(64),
    source: z.enum(['crystal', 'user']),
    verified: z.boolean(),
    registryLaunch: AgentRegistryLaunchSchema.optional(),
  })
  .strict();
export type AgentBinding = z.infer<typeof AgentBindingSchema>;

export const AgentBindingsSchema = z
  .record(AcpAgentIdSchema, AgentBindingSchema)
  .refine(
    (agents) => Object.keys(agents).length <= AGENT_INSTALL_LIMITS.agents,
  );
