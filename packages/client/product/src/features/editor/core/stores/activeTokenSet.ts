/**
 * Which Token Set the editor is authoring into.
 *
 * Client-local, like the active page: the document says which Token Sets exist
 * and how they cascade, and nothing in it says which one a given client has
 * open. Two people in the same document sit in different Sets.
 *
 * It is a store rather than one surface's `useState` because more than one
 * surface asks the question. The Tokens panel lists the Sets and shows the
 * chosen one's Tokens; the canvas-side Tokens settings lists the SAME Sets
 * beside the canvas while that panel is closed. Clicking a Set has to mean the
 * same thing on both, and two `useState`s can only ever be LIKELY to agree —
 * the canvas one drove nothing at all, so a click there marked a row in a
 * popover and left the Set the user was authoring into where it was.
 *
 * It holds the id the user PICKED, never a resolved answer. A Set can be
 * deleted and a document can open with none at all, so resolving the pick
 * against the cascade order is `useActiveTokenSet`'s job, not the store's.
 */

import { create } from 'zustand';

interface ActiveTokenSetState {
  /** The Set the user last chose, whether or not it still exists. */
  readonly pickedSetId: string | null;
  /**
   * The Set the Tokens list is narrowed to, whether or not it still exists.
   * `null` is "All sets": the effective list across every Set.
   */
  readonly filterSetId: string | null;
  pick(setId: string | null): void;
  filter(setId: string | null): void;
}

export const useActiveTokenSetStore = create<ActiveTokenSetState>((set) => ({
  pickedSetId: null,
  filterSetId: null,
  pick: (pickedSetId) => set({ pickedSetId }),
  filter: (filterSetId) => set({ filterSetId }),
}));
