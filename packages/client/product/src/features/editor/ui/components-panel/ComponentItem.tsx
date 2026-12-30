import { memo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Component } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { ComponentPreview } from './ComponentPreview';
import type { DocumentComponentEntry } from '@/features/editor/core/components/documentComponents';
import { useComponentDrag, type ComponentDropTarget } from './useComponentDrag';
import { RenameField } from './RenameField';
import { ROW_ACTIVE_CLASS } from './rowStyles';
import {
  FILE_PANEL_ICON_CLASS,
  FILE_PANEL_ROW_CLASS,
  FILE_PANEL_TRAILING_CLASS,
} from '@/shared/app-shell/filePanelRows';

export interface ComponentItemActions {
  /** Go to the main component. */
  onReveal(entry: DocumentComponentEntry): void;
  /** Place an instance in the middle of the canvas. */
  onInsert(entry: DocumentComponentEntry, variantId?: string): void;
  /** A drag of the component ended over `target`. */
  onDrop(entry: DocumentComponentEntry, target: ComponentDropTarget): void;
  onRename(entry: DocumentComponentEntry, label: string): void;
}

export interface ComponentRowActions extends ComponentItemActions {
  onRenamingChange(entry: DocumentComponentEntry, renaming: boolean): void;
}

export interface ComponentItemProps extends ComponentRowActions {
  readonly entry: DocumentComponentEntry;
  /** How far the row sits in from the tree's edge, in CSS px. */
  readonly indent: number;
  /** Selected on the canvas: the row takes the active page's capsule. */
  readonly active: boolean;
  readonly renaming: boolean;
}

/**
 * One component: a row of the Components tree. Drawn again only for a change
 * of its own, so its actions have to stay the same functions.
 */
export const ComponentItem = memo(function ComponentItem({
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
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const drag = useComponentDrag((target) => onDrop(entry, target));

  return (
    <li className='min-w-0'>
      <ContextMenu>
        <ContextMenu.Trigger>
          <div
            role='button'
            tabIndex={0}
            aria-current={active || undefined}
            aria-haspopup='dialog'
            aria-expanded={trigger !== null}
            onPointerDown={renaming ? undefined : drag.onPointerDown}
            onClick={(event) => {
              if (!drag.consumeDrag() && !renaming)
                setTrigger(trigger ? null : event.currentTarget);
            }}
            onKeyDown={(event) => {
              if ((event.key === 'Enter' || event.key === ' ') && !renaming) {
                event.preventDefault();
                setTrigger(trigger ? null : event.currentTarget);
              }
            }}
            style={{ paddingLeft: indent }}
            className={cn(
              FILE_PANEL_ROW_CLASS,
              (active || trigger !== null) && ROW_ACTIVE_CLASS,
              drag.ghost && 'opacity-50',
            )}
          >
            <span className={FILE_PANEL_ICON_CLASS}>
              <Component aria-hidden size={16} strokeWidth={1.5} />
            </span>
            {renaming ? (
              <RenameField
                label='Component name'
                value={entry.label}
                onCommit={(label) => {
                  onRenamingChange(entry, false);
                  onRename(entry, label);
                }}
                onCancel={() => onRenamingChange(entry, false)}
              />
            ) : (
              <>
                <span className='min-w-0 flex-1 truncate' {...REPLAY_PRIVATE}>
                  {entry.label}
                </span>
                <span className={FILE_PANEL_TRAILING_CLASS}>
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
          <ContextMenu.Item onSelect={() => onRenamingChange(entry, true)}>
            Rename
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
      {trigger && !renaming && (
        <ComponentPreview
          entry={entry}
          trigger={trigger}
          onClose={() => setTrigger(null)}
          onReveal={onReveal}
          onInsert={onInsert}
        />
      )}
      {drag.ghost
        ? createPortal(
            <div
              aria-hidden
              className='pointer-events-none fixed z-[70] flex h-7 max-w-56 items-center gap-2 rounded-[6px] bg-app-surface px-2 opacity-95 shadow-[0_0_1px_rgb(0_0_0/0.16),0_8px_24px_-4px_rgb(0_0_0/0.24)]'
              style={{ left: drag.ghost.x + 8, top: drag.ghost.y + 8 }}
            >
              <span className={FILE_PANEL_ICON_CLASS}>
                <Component aria-hidden size={16} strokeWidth={1.5} />
              </span>
              <span className='truncate text-[13px] font-[450] text-foreground'>
                {entry.label}
              </span>
            </div>,
            document.body,
          )
        : null}
    </li>
  );
});
