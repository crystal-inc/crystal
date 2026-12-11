import { z } from 'zod';
import { AgentIdSchema } from './identity';

export const AGENT_CATALOG_LIMITS = {
  agents: 256,
  displayName: 128,
  description: 1024,
  version: 64,
  iconUrl: 2048,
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
export type AgentCatalogRegistryState = z.infer<typeof AgentCatalogRegistryStateSchema>;

export const AgentCatalogEntrySchema = z
  .object({
    id: AgentIdSchema,
    displayName: z.string().min(1).max(AGENT_CATALOG_LIMITS.displayName),
    tier: AgentCatalogTierSchema,
    description: z.string().min(1).max(AGENT_CATALOG_LIMITS.description).optional(),
    version: z.string().min(1).max(AGENT_CATALOG_LIMITS.version).optional(),
    iconUrl: z
      .string()
      .startsWith('https://')
      .max(AGENT_CATALOG_LIMITS.iconUrl)
      .url()
      .optional(),
  })
  .strict();
export type AgentCatalogEntry = z.infer<typeof AgentCatalogEntrySchema>;

/** Local helper/native/product data only; never part of `AgentModelDiscovery`. */
export const AgentCatalogSchema = z
  .object({
    agents: z.array(AgentCatalogEntrySchema).max(AGENT_CATALOG_LIMITS.agents).readonly(),
    registry: AgentCatalogRegistryStateSchema,
  })
  .strict();
export type AgentCatalog = z.infer<typeof AgentCatalogSchema>;
