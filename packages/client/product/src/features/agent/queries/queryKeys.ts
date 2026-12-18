export const agentQueryKeys = {
  all: ['agent'] as const,
  /**
   * Hosted models, or a local document's device-agent models. The two never share a key,
   * so a hosted catalog can never be served for a local document.
   */
  models: (localDocumentId?: string) =>
    localDocumentId
      ? (['agent', 'models', 'device', localDocumentId] as const)
      : (['agent', 'models', 'hosted'] as const),
  /** Every models query, hosted and device, for invalidating after a sign-in changes. */
  allModels: () => ['agent', 'models'] as const,
  /** The device's agent catalog: local only, never published. */
  catalog: () => ['agent', 'catalog'] as const,
  userMcpServers: () => ['agent', 'user-mcp-servers'] as const,
  userMcpPreferences: () => ['agent', 'user-mcp-preferences'] as const,
  sessions: (documentId: string) => ['agent', 'sessions', documentId] as const,
  lookImage: (sessionId: string, assetRef: string) =>
    ['agent', 'look', sessionId, assetRef] as const,
};
