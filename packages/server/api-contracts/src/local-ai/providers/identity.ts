import { z } from 'zod';

/** Built-in device integrations. Provider and runtime adapter identities stay paired. */
export const MANAGED_PROVIDER_IDENTITIES = [
  { id: 'codex', adapterId: 'codex-cli', binaryEnvironment: 'CODEX_BINARY' },
  {
    id: 'claude',
    adapterId: 'claude-code-cli',
    binaryEnvironment: 'CLAUDE_BINARY',
  },
] as const;

export const ManagedProviderSchema = z.enum([
  MANAGED_PROVIDER_IDENTITIES[0].id,
  ...MANAGED_PROVIDER_IDENTITIES.slice(1).map((provider) => provider.id),
]);
export const DeviceAgentAdapterIdSchema = z.enum([
  MANAGED_PROVIDER_IDENTITIES[0].adapterId,
  ...MANAGED_PROVIDER_IDENTITIES.slice(1).map((provider) => provider.adapterId),
]);
export type ManagedProvider = z.infer<typeof ManagedProviderSchema>;
export type DeviceAgentAdapterId = z.infer<typeof DeviceAgentAdapterIdSchema>;
