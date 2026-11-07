import { useCallback } from 'react';
import {
  Code,
  File,
  Folder,
  Globe,
  MoreHorizontal,
  Plus,
  ViewColumns2,
} from '@repo/ui-kit/icons';
import type { TabPaletteItem } from '@/features/editor/core/hooks/useTabPalette';
import { cn } from '@repo/ui-kit/utils/cn';
export function TabPaletteRow({
  item,
  active,
  id,
  onSelect,
}: {
  item: TabPaletteItem;
  active: boolean;
  id: string;
  onSelect(): void;
}) {
  const revealActive = useCallback(
    (element: HTMLButtonElement | null) => {
      if (active) element?.scrollIntoView({ block: 'nearest' });
    },
    [active],
  );
  const Icon =
    item.kind === 'code-project'
      ? Code
      : item.kind === 'new-space'
        ? ViewColumns2
        : item.kind === 'new-page'
          ? Plus
          : item.kind === 'new-browser'
            ? Globe
            : item.kind === 'workspace'
              ? Folder
              : item.kind === 'other-workspaces' ||
                  item.kind === 'more-pages' ||
                  item.kind === 'more-code-projects'
                ? MoreHorizontal
                : File;
  // One line, like a Tasks or Layers row: a quiet glyph, the title, and its
  // context trailing in the faint label grey.
  return (
    <button
      ref={revealActive}
      id={id}
      type='button'
      role='option'
      aria-selected={active}
      disabled={item.disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onSelect}
      className={cn(
        // The page strip's hierarchy: the active row in ink, the rest in the
        // muted label grey, and what qualifies them in the faint one.
        'flex h-8 w-full shrink-0 items-center gap-2.5 rounded-[9px] px-2.5 text-left text-[13px] font-normal outline-none transition-colors disabled:opacity-40',
        active
          ? 'bg-app-control-hover text-foreground'
          : 'text-app-label-muted hover:bg-app-control-hover/60 hover:text-foreground',
      )}
    >
      <Icon
        size={14}
        strokeWidth={1.6}
        aria-hidden='true'
        className='shrink-0'
      />
      <span className='min-w-0 shrink truncate'>{item.title}</span>
      {item.detail ? (
        <span className='min-w-0 flex-1 truncate text-label text-app-label-faint'>
          {item.detail}
        </span>
      ) : (
        <span className='flex-1' />
      )}
      {active ? (
        <kbd className='shrink-0 font-sans text-caption text-app-label-faint'>
          ↵
        </kbd>
      ) : null}
    </button>
  );
}
