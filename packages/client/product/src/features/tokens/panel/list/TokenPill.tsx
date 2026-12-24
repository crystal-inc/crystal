import { useId, useRef, type MouseEvent } from 'react';
import { X } from '@repo/ui-kit/icons';
import { ContextMenu, Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import type { ApplyMenuNode } from '../../shared/components/buildApplyMenu';
import {
  FILE_PANEL_ICON_CLASS,
  FILE_PANEL_TRAILING_CLASS,
} from '@/shared/app-shell/filePanelRows';
import { getLeafName } from '../../shared/domain/pathUtils';
import type { EffectiveTokenEntry } from '../domain/effectiveTokens';
import { resolvePillPress } from '../domain/pillGesture';
import type { PillPreview } from '../domain/pillPreview';
import { inactiveReasonText } from '../domain/pillTooltip';
import { PillLeading, UNRESOLVED_EDGE_STYLE } from './PillPreviewParts';
import { TokenPillMenu } from './TokenPillMenu';
import type { TokenPillActions, TokenSetOption } from './types';
import { usePillModel } from './usePillModel';

interface TokenPillProps {
  readonly entry: EffectiveTokenEntry;
  readonly editing?: boolean;
  /** Bound somewhere on the current selection. */
  readonly applied: boolean;
  readonly hasSelection: boolean;
  readonly applyMenu: readonly ApplyMenuNode[];
  readonly moveTargets: readonly TokenSetOption[];
  readonly actions: TokenPillActions;
}

const FOCUS_RING_CLASS =
  'outline-none focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-foreground/30';

/** What a screen reader hears after the name: the states the pill shows visually. */
function describePill(
  entry: EffectiveTokenEntry,
  applied: boolean,
  unresolved: boolean,
): string {
  return [
    applied ? 'Applied' : null,
    unresolved ? 'Unresolved' : null,
    inactiveReasonText(entry.inactiveReason, entry.setName),
  ]
    .filter((part) => part !== null)
    .join('. ');
}

/** Scale a radius from the old 24px preview to a 12px square. */
function TokenPreviewIcon({ preview }: { preview: PillPreview }) {
  if (preview.kind === 'radius') {
    return (
      <span
        aria-hidden='true'
        className='size-3 border border-current'
        style={{ borderRadius: preview.radiusPx / 2 }}
      />
    );
  }
  return <PillLeading preview={preview} />;
}

export function TokenPill({
  entry,
  editing = false,
  applied,
  hasSelection,
  applyMenu,
  moveTargets,
  actions,
}: TokenPillProps) {
  const { preview, tooltip, unresolved, colorHex } = usePillModel(entry);
  const value = unresolved
    ? '?'
    : (colorHex ?? ('text' in preview ? preview.text : null));
  const buttonRef = useRef<HTMLButtonElement>(null);
  const anchor = () =>
    buttonRef.current?.getBoundingClientRect() ?? new DOMRect();

  const descriptionId = useId();
  const description = describePill(entry, applied, unresolved);

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail > 1) return;
    const gesture = resolvePillPress({
      hasSelection,
      applicable: entry.applicable,
      modifier: event.metaKey || event.ctrlKey,
    });
    if (gesture === 'apply') {
      actions.apply(entry);
      return;
    }
    actions.edit(
      entry,
      event.currentTarget.getBoundingClientRect(),
      event.currentTarget,
    );
  };

  return (
    <ContextMenu>
      <ContextMenu.Trigger className='flex min-w-0'>
        <span
          className={cn(
            'group/token flex h-[30px] min-w-0 flex-1 items-center rounded-[8px] transition-colors',
            applied || editing
              ? 'bg-[var(--editor-list-control)]'
              : 'hover:bg-[var(--editor-list-hover)]',
            !entry.applicable && 'opacity-40',
          )}
          style={unresolved ? UNRESOLVED_EDGE_STYLE : undefined}
        >
          <Tooltip text={tooltip}>
            <button
              ref={buttonRef}
              type='button'
              aria-description={tooltip}
              aria-describedby={description === '' ? undefined : descriptionId}
              onClick={onClick}
              className={cn(
                'flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[inherit] px-2 text-left',
                FOCUS_RING_CLASS,
              )}
            >
              <span className={FILE_PANEL_ICON_CLASS}>
                <TokenPreviewIcon preview={preview} />
              </span>
              <span className='min-w-0 flex-1 truncate group-hover/token:text-[var(--editor-list-emphasis)]'>
                {getLeafName(entry.token.path)}
              </span>
              {value !== null && (
                <span
                  aria-hidden='true'
                  className={cn(
                    FILE_PANEL_TRAILING_CLASS,
                    'max-w-[45%] truncate text-right',
                    unresolved && 'text-danger',
                  )}
                >
                  {value}
                </span>
              )}
            </button>
          </Tooltip>
          {description === '' ? null : (
            <span id={descriptionId} className='sr-only'>
              {description}
            </span>
          )}
          {applied ? (
            <button
              type='button'
              aria-label={`Unbind ${entry.token.path}`}
              onClick={() => actions.unbind(entry)}
              className={cn(
                'flex h-full items-center rounded-[inherit] pr-1.5 opacity-70 hover:opacity-100 focus-visible:opacity-100',
                FOCUS_RING_CLASS,
              )}
            >
              <X aria-hidden='true' size={10} strokeWidth={1.5} />
            </button>
          ) : null}
        </span>
      </ContextMenu.Trigger>
      <TokenPillMenu
        entry={entry}
        applyMenu={applyMenu}
        moveTargets={moveTargets}
        actions={actions}
        anchor={anchor}
        trigger={() => buttonRef.current}
      />
    </ContextMenu>
  );
}
