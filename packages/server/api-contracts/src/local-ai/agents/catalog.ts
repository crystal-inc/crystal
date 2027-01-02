import { z } from 'zod';
import { AgentAccessModeSchema } from './access-modes';
import { AgentIdSchema } from './identity';

export const AGENT_CATALOG_LIMITS = {
  agents: 256,
  displayName: 128,
  description: 1024,
  version: 64,
  iconUrl: 2048,
  loginCommand: 1024,
  signInMethodId: 128,
  signInMethodName: 128,
  signInMethods: 8,
  unavailableMessage: 500,
} as const;

export const AgentCatalogTierSchema = z.enum(['popular', 'other']);
export type AgentCatalogTier = z.infer<typeof AgentCatalogTierSchema>;

/**
 * Where the catalog came from. `disabled`: flag off, registry never read.
 * `current`: registry read within the hour. `stale`: refresh failed, last
 * registry used. `unavailable`: registry never reached.
 */
export const AgentCatalogRegistryStateSchema = z.enum([
  'disabled',
  'current',
  'stale',
  'unavailable',
]);
export type AgentCatalogRegistryState = z.infer<
  typeof AgentCatalogRegistryStateSchema
>;

export const AgentCatalogEntrySchema = z
  .object({
    id: AgentIdSchema,
    displayName: z.string().min(1).max(AGENT_CATALOG_LIMITS.displayName),
    tier: AgentCatalogTierSchema,
    description: z
      .string()
      .min(1)
      .max(AGENT_CATALOG_LIMITS.description)
      .optional(),
    version: z.string().min(1).max(AGENT_CATALOG_LIMITS.version).optional(),
    iconUrl: z
      .string()
      .startsWith('https://')
      .max(AGENT_CATALOG_LIMITS.iconUrl)
      .url()
      .optional(),
    /** Installation source for agents on this device. Older helpers can omit it for native agents. */
    installed: z.enum(['crystal', 'user']).optional(),
    /** ACP agents with a binding only. */
    signIn: z
      .enum(['signed-in', 'not-signed-in', 'checking', 'failed'])
      .optional(),
    /** Any agent, natives included: it was signed in on this device before. */
    everSignedIn: z.literal(true).optional(),
    /** Any agent: the sign-in method last used. */
    lastSignInMethod: z
      .string()
      .min(1)
      .max(AGENT_CATALOG_LIMITS.signInMethodId)
      .optional(),
    loginCommand: z
      .string()
      .min(1)
      .max(AGENT_CATALOG_LIMITS.loginCommand)
      .optional(),
    /**
     * The agent's own words for why it cannot run (a failed check), never Crystal-written. Present
     * only with `signIn: 'failed'` for ACP agents, or for a native agent whose last check failed
     * (Task 3).
     */
    unavailableMessage: z
      .string()
      .min(1)
      .max(AGENT_CATALOG_LIMITS.unavailableMessage)
      .optional(),
    signInMethods: z
      .array(
        z
          .object({
            id: z.string().min(1).max(AGENT_CATALOG_LIMITS.signInMethodId),
            name: z.string().min(1).max(AGENT_CATALOG_LIMITS.signInMethodName),
            // `api-key`: the method takes an API key (its descriptor carries `_meta['api-key']`).
            kind: z.enum(['agent', 'terminal', 'api-key']),
          })
          .strict(),
      )
      .max(AGENT_CATALOG_LIMITS.signInMethods)
      .optional(),
    /** Access modes available through the agent or through ACP permission requests. */
    accessModes: z.array(AgentAccessModeSchema).min(1).max(4).optional(),
    defaultAccessMode: AgentAccessModeSchema.optional(),
  })
  .strict();
export type AgentCatalogEntry = z.infer<typeof AgentCatalogEntrySchema>;

/** Local helper/native/product data only; never part of `AgentModelDiscovery`. */
export const AgentCatalogSchema = z
  .object({
    agents: z
      .array(AgentCatalogEntrySchema)
      .max(AGENT_CATALOG_LIMITS.agents)
      .readonly(),
    registry: AgentCatalogRegistryStateSchema,
  })
  .strict();
export type AgentCatalog = z.infer<typeof AgentCatalogSchema>;
