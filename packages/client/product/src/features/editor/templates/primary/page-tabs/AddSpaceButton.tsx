import { Plus } from '@repo/ui-kit/icons';
import { requestTabPalette } from '@/features/editor/core/editor-tabs/tabPalette';
import { PAGE_STRIP_FOCUS_RING_CLASS_NAME } from './styles';

/**
 * The strip's last control: opens the tab palette, as ⌘T does, to pick a new
 * space — a browser, another document's page. Written like "New page", so the
 * two lists of the strip each end in their own "add".
 */
export function AddSpaceButton() {
  return (
    <button
      type='button'
      title='Add new space (⌘T)'
      onClick={() => requestTabPalette()}
      className={`flex h-[30px] shrink-0 items-center gap-1.5 rounded-[9px] pr-2 pl-px text-label font-[420] whitespace-nowrap text-app-label-faint transition-colors hover:text-foreground ${PAGE_STRIP_FOCUS_RING_CLASS_NAME}`}
    >
      <Plus size={14} strokeWidth={1.75} aria-hidden='true' />
      Add new space
    </button>
  );
}
