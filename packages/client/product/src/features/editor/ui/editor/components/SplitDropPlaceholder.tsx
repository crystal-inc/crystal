import { PanelLeft, PanelRight } from '@repo/ui-kit/icons';
import type { SplitSide } from '@/features/editor/core/editor-tabs/editorTabs';

/**
 * The room a view dragged over the work area would open in: Main has already
 * moved aside, and this names what releasing does.
 */
export function SplitDropPlaceholder({ side }: { side: SplitSide }) {
  const Icon = side === 'left' ? PanelLeft : PanelRight;
  return (
    // The pane jumps into place (a native canvas cannot follow a CSS slide);
    // the words fade in so they don't land with it.
    <div className='flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center text-app-label-muted transition-opacity duration-150 ease-[var(--motion-ease-out)] starting:opacity-0'>
      <Icon size={20} strokeWidth={1.5} aria-hidden='true' />
      <span className='text-label font-[420]'>
        {side === 'left' ? 'Add left split' : 'Add right split'}
      </span>
    </div>
  );
}
