import { create } from 'zustand';

interface InspirationState {
  active: boolean;
  /** All N variant frame ids (incl. the chosen one). */
  proposalIds: string[];
  /** Currently-chosen frame (defaults to base on open). */
  chosenId: string | null;
  /** x of the base/main slot (for teardown reposition). */
  baseX: number;

  open: (set: { proposalIds: string[]; chosenId: string; baseX: number }) => void;
  /** Set the chosen frame; no-op if id is not a proposal. */
  choose: (id: string) => void;
  /** Reset to inactive/empty. */
  close: () => void;
}

export const useInspirationStore = create<InspirationState>((set) => ({
  active: false,
  proposalIds: [],
  chosenId: null,
  baseX: 0,

  open: (next) =>
    set({
      active: true,
      proposalIds: [...next.proposalIds],
      chosenId: next.chosenId,
      baseX: next.baseX,
    }),

  choose: (id) =>
    set((state) => {
      if (!state.proposalIds.includes(id)) return state;
      return { chosenId: id };
    }),

  close: () =>
    set({
      active: false,
      proposalIds: [],
      chosenId: null,
      baseX: 0,
    }),
}));
