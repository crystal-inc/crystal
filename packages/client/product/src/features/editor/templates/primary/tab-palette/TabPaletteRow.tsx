import { useCallback } from 'react';
import {
  ArrowRight,
  Code,
  File,
  Folder,
  Globe,
  MoreHorizontal,
  Plus,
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
        'flex h-11 w-full shrink-0 items-center gap-3 rounded-[9px] px-3 text-left outline-none transition-colors disabled:opacity-40',
        active ? 'bg-app-control-hover' : 'hover:bg-app-control-hover/60',
      )}
    >
      <span
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-lg text-foreground-secondary',
          active ? 'bg-foreground/10' : 'bg-app-control',
        )}
      >
        <Icon size={16} aria-hidden='true' />
      </span>
      <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <span className='truncate text-[13px] leading-[18px] text-foreground'>
          {item.title}
        </span>
        <span className='truncate text-[11px] leading-[14px] text-foreground-secondary'>
          {item.detail}
        </span>
      </span>
      {active ? (
        <kbd className='flex h-5 shrink-0 items-center rounded-[5px] border border-[var(--panel-border)] px-1.5 text-[10px] font-normal text-foreground-secondary'>
          Enter
        </kbd>
      ) : (
        <ArrowRight
          size={14}
          aria-hidden='true'
          className='shrink-0 text-foreground-secondary opacity-50'
        />
      )}
    </button>
  );
}
