import { createPortal } from 'react-dom';
import type { SplitDropZone } from '@/features/editor/core/editor-space/splitDropZone';
import { WORK_SURFACE_CORNER_RADIUS } from '@/shared/app-shell/metrics';

/**
 * The pane a page dragged out of the strip would open in, drawn where it will
 * be. Portalled to the body and fixed, because the zone is in window
 * coordinates and must sit over the canvas rather than inside the titlebar
 * the drag started in. It never takes the pointer: the drag owns it.
 */
export function SplitDropPreview({ zone }: { zone: SplitDropZone | null }) {
  if (!zone) return null;
  return createPortal(
    <div
      aria-hidden='true'
      data-split-drop-preview={zone.side}
      className='pointer-events-none fixed z-[60] border-2 border-[var(--selection)] bg-[color-mix(in_srgb,var(--selection)_12%,transparent)] transition-[left,top,width,height]'
      style={{
        left: zone.rect.x,
        top: zone.rect.y,
        width: zone.rect.width,
        height: zone.rect.height,
        borderRadius: WORK_SURFACE_CORNER_RADIUS,
      }}
    />,
    document.body,
  );
}
