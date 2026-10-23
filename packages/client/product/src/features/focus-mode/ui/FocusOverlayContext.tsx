import { createContext, use } from 'react';
import type { FocusOverlayModel } from '../core/hooks/useFocusOverlay';

/** `{ state, actions, meta }` of the open Focus overlay; provided by `FocusOverlay.Root`. */
export const FocusOverlayContext = createContext<FocusOverlayModel | null>(
  null,
);

export function useFocusOverlayContext(): FocusOverlayModel {
  const value = use(FocusOverlayContext);
  if (!value) throw new Error('FocusOverlay.Root missing in the tree');
  return value;
}
