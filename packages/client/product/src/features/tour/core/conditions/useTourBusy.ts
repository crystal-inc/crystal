import { useIsEditing } from '@/features/editor/core/hooks/useEditing';
import { OPEN_OVERLAY_SELECTOR } from '@/shared/overlays/openOverlay';
import { useDocumentQuery } from '../useDocumentQuery';
import { usePointerHeld } from './usePointerHeld';

/**
 * The user is in the middle of something a coach mark would interrupt: a gesture, editing
 * text, or a modal or menu. An agent at work is not one of them. A press only holds back a
 * coach mark not yet `shown`: one on screen stays through a click instead of flickering.
 */
export function useTourBusy(shown: boolean): boolean {
  const editingText = useIsEditing();
  const pointerHeld = usePointerHeld();
  const overlayOpen = useDocumentQuery(
    () => document.querySelector(OPEN_OVERLAY_SELECTOR) !== null,
  );
  return editingText || (pointerHeld && !shown) || overlayOpen;
}
