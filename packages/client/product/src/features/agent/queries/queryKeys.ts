export const agentQueryKeys = {
  all: ['agent'] as const,
  /** A local document lists the device agent's models; everything else the hosted ones. */
  models: (scope: 'hosted' | 'device' = 'hosted') =>
    ['agent', 'models', scope] as const,
  sessions: (documentId: string) => ['agent', 'sessions', documentId] as const,
  undoableTurns: (sessionId: string) => ['agent', 'undoable-turns', sessionId] as const,
  lookImage: (sessionId: string, assetRef: string) => ['agent', 'look', sessionId, assetRef] as const,
};
