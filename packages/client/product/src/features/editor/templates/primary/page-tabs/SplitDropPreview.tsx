import { createPortal } from 'react-dom';
import type { SplitDropZone } from '@/features/editor/core/editor-space/splitDropZone';
import { WORK_SURFACE_CORNER_RADIUS } from '@/shared/app-shell/metrics';

/**
 * The half of an existing split a view dragged out of the strip would replace,
 * drawn where it is. (Over an unsplit work area the page moves aside instead;
 * see `splitDropPreviewPanes`.) Portalled to the body and fixed, because the
 * zone is in window coordinates and must sit over the canvas rather than
 * inside the titlebar the drag started in. It never takes the pointer.
 */
export function SplitDropPreview({ zone }: { zone: SplitDropZone | null }) {
  if (!zone) return null;
  return createPortal(
    <div
      aria-hidden='true'
      data-split-drop-preview={zone.side}
      className='pointer-events-none fixed z-[60] flex items-center justify-center bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] text-label text-app-label-muted'
      style={{
        left: zone.rect.x,
        top: zone.rect.y,
        width: zone.rect.width,
        height: zone.rect.height,
        borderRadius: WORK_SURFACE_CORNER_RADIUS,
      }}
    >
      {/* Moving between halves is instant: the half it marks is the answer,
          and sliding a box across the canvas would only delay it. */}
      {zone.side === 'left' ? 'Open on the left' : 'Open on the right'}
    </div>,
    document.body,
  );
}
