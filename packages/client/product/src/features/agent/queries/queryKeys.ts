export const agentQueryKeys = {
  all: ['agent'] as const,
  models: () => ['agent', 'models'] as const,
  sessions: (documentId: string) => ['agent', 'sessions', documentId] as const,
  undoableTurns: (sessionId: string) => ['agent', 'undoable-turns', sessionId] as const,
  lookImage: (sessionId: string, assetRef: string) => ['agent', 'look', sessionId, assetRef] as const,
};
