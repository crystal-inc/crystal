export type E2EResetParticipant = () => void | Promise<void>;

export interface E2EResetRegistry {
  register(participant: E2EResetParticipant): () => void;
  reset(): Promise<void>;
}

export function createResetRegistry(): E2EResetRegistry {
  const participants = new Set<E2EResetParticipant>();
  return {
    register(participant) {
      participants.add(participant);
      return () => participants.delete(participant);
    },
    async reset() {
      for (const participant of [...participants]) await participant();
    },
  };
}

export const e2eResetRegistry = createResetRegistry();
