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
  sessions: (documentId: string) => ['agent', 'sessions', documentId] as const,
  undoableTurns: (sessionId: string) => ['agent', 'undoable-turns', sessionId] as const,
  lookImage: (sessionId: string, assetRef: string) => ['agent', 'look', sessionId, assetRef] as const,
};
