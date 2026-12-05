import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Component, Plus } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { useMountEffect } from '@repo/shared/react';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useComponentThumbnail } from '@/features/editor/core/queries/useComponentThumbnail';
import type { DocumentComponentEntry } from '@/features/editor/core/components/documentComponents';
import { useComponentDrag, type ComponentDropTarget } from './useComponentDrag';
import { RenameField } from './RenameField';
import { ROW_ACTIVE_CLASS, ROW_CLASS, ROW_COUNT_CLASS } from './rowStyles';

export interface ComponentItemActions {
  /** Go to the main component. */
  onReveal(entry: DocumentComponentEntry): void;
  /** Place an instance in the middle of the canvas. */
  onInsert(entry: DocumentComponentEntry): void;
  /** A drag of the component ended over `target`. */
  onDrop(entry: DocumentComponentEntry, target: ComponentDropTarget): void;
  onRename(entry: DocumentComponentEntry, label: string): void;
}

export interface ComponentItemProps extends ComponentItemActions {
  readonly entry: DocumentComponentEntry;
  /** How far the row sits in from the tree's edge, in CSS px. */
  readonly indent: number;
  /** Selected on the canvas — the row takes the active page's capsule. */
  readonly active: boolean;
  readonly renaming: boolean;
  onRenamingChange(renaming: boolean): void;
}

/** One component: a row of the Components tree. */
export function ComponentItem({
  entry,
  indent,
  active,
  renaming,
  onRenamingChange,
  onReveal,
  onInsert,
  onDrop,
  onRename,
}: ComponentItemProps) {
  const [onScreenRef, onScreen] = useOnScreen();
  const thumbnail = useComponentThumbnail(entry, onScreen);
  const drag = useComponentDrag((target) => onDrop(entry, target));

  return (
    <li ref={onScreenRef} className='group relative min-w-0'>
      <ContextMenu appearance='inverted'>
        <ContextMenu.Trigger>
          <div
            role='button'
            tabIndex={0}
            aria-current={active || undefined}
            title={`${entry.name} — click to go to it, drag onto the canvas to use it or onto a folder to file it`}
            onPointerDown={renaming ? undefined : drag.onPointerDown}
            onClick={() => {
              if (!drag.consumeDrag() && !renaming) onReveal(entry);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !renaming) onReveal(entry);
            }}
            style={{ paddingLeft: indent }}
            className={cn(
              ROW_CLASS,
              active && ROW_ACTIVE_CLASS,
              drag.ghost && 'opacity-50',
            )}
          >
            <Thumbnail src={thumbnail} />
            {renaming ? (
              <RenameField
                label='Component name'
                value={entry.label}
                onCommit={(label) => {
                  onRenamingChange(false);
                  onRename(entry, label);
                }}
                onCancel={() => onRenamingChange(false)}
              />
            ) : (
              <>
                <span className='min-w-0 flex-1 truncate' {...REPLAY_PRIVATE}>
                  {entry.label}
                </span>
                {/* The use count, like the dashboard's file counts; the +
                 *  takes its place under the pointer. */}
                <span
                  title={componentMeta(entry)}
                  className={cn(ROW_COUNT_CLASS, 'group-hover:invisible')}
                >
                  {entry.usageCount}
                </span>
              </>
            )}
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          {entry.revealable && (
            <ContextMenu.Item onSelect={() => onReveal(entry)}>
              Go to main component
            </ContextMenu.Item>
          )}
          <ContextMenu.Item onSelect={() => onInsert(entry)}>
            Insert instance
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item onSelect={() => onRenamingChange(true)}>
            Rename
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
      {renaming ? null : (
        <div className='absolute right-1.5 top-1/2 -translate-y-1/2'>
          <button
            type='button'
            aria-label={`Insert ${entry.label}`}
            title='Insert instance'
            onClick={() => onInsert(entry)}
            className='flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-[var(--page-tab-resource-icon)] opacity-0 transition hover:bg-app-control-hover hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
          >
            <Plus aria-hidden size={14} strokeWidth={1.5} />
          </button>
        </div>
      )}
      {drag.ghost
        ? createPortal(
            <div
              aria-hidden
              className='pointer-events-none fixed z-[70] flex h-7 max-w-56 items-center gap-2 rounded-[6px] bg-app-surface px-2 opacity-95 shadow-[0_0_1px_rgb(0_0_0/0.16),0_8px_24px_-4px_rgb(0_0_0/0.24)]'
              style={{ left: drag.ghost.x + 8, top: drag.ghost.y + 8 }}
            >
              <Thumbnail src={thumbnail} />
              <span className='truncate text-[13px] font-[450] text-foreground'>
                {entry.label}
              </span>
            </div>,
            document.body,
          )
        : null}
    </li>
  );
}

function componentMeta(entry: DocumentComponentEntry): string {
  const uses =
    entry.usageCount === 0
      ? 'Unused'
      : `${entry.usageCount} ${entry.usageCount === 1 ? 'use' : 'uses'}`;
  return entry.variantCount > 1
    ? `${entry.variantCount} variants · ${uses}`
    : uses;
}

function Thumbnail({ src }: { readonly src: string | null }) {
  return (
    <span className='relative flex h-4 w-5 shrink-0 items-center justify-center overflow-hidden rounded-[3px] bg-[var(--panel-input-bg)]'>
      {src ? (
        <img
          src={src}
          alt=''
          draggable={false}
          className='absolute inset-0 size-full object-contain'
        />
      ) : (
        <Component
          aria-hidden
          size={11}
          strokeWidth={1.5}
          className='text-[var(--page-tab-resource-icon)]'
        />
      )}
    </span>
  );
}

/** Whether the element has been on screen once — previews are drawn lazily. */
function useOnScreen() {
  const ref = useRef<HTMLLIElement>(null);
  const [shown, setShown] = useState(false);
  useMountEffect(() => {
    const target = ref.current;
    if (!target || !('IntersectionObserver' in globalThis)) {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setShown(true);
      observer.disconnect();
    });
    observer.observe(target);
    return () => observer.disconnect();
  });
  return [ref, shown] as const;
}
