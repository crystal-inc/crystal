import { createPortal } from 'react-dom';
import { cn } from '@repo/ui-kit/utils/cn';
import type { DetachedTab } from '@/features/editor/core/hooks/useEditorTabDrag';
import {
  PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
  PAGE_TAB_RADIUS_CLASS_NAME,
} from './styles';

/**
 * A tab pulled off the strip, carried under the pointer as a lifted capsule.
 * The strip clips its own overflow, so the chip lives in a portal above it.
 */
export function DetachedTabChip({ tab }: { tab: DetachedTab }) {
  return createPortal(
    <div
      aria-hidden='true'
      className={cn(
        'pointer-events-none fixed z-[1000] flex h-[30px] max-w-[160px] items-center px-[14px] text-label font-[420] whitespace-nowrap',
        PAGE_TAB_RADIUS_CLASS_NAME,
        PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
        'editor-tab-detached-chip',
        // Torn off, it eases into existence rather than popping: a slight
        // grow and fade (scale only, as `transform` centres it on the pointer).
        'transition-[opacity,scale] duration-[120ms] ease-[var(--motion-ease-out)] starting:scale-[0.97] starting:opacity-0 motion-reduce:starting:scale-100',
      )}
      style={{ left: tab.x, top: tab.y, transform: 'translate(-50%, -50%)' }}
    >
      <span className='min-w-0 truncate'>{tab.title}</span>
    </div>,
    document.body,
  );
}
