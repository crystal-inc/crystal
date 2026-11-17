import { codeSyncDesignKey } from '@repo/api-contracts';
import { useCodeSyncDocument } from '@/features/editor/core/code-mode/CodeSyncContext';
import { CodeSyncStatus } from '@/features/editor/ui/editor/components/CodeSyncStatus';
import { useId, useRef, type CSSProperties, type MouseEvent } from 'react';
import { X } from '@repo/ui-kit/icons';
import { ContextMenu, Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import type { ApplyMenuNode } from '../../shared/components/buildApplyMenu';
import { getLeafName } from '../../shared/domain/pathUtils';
import type { EffectiveTokenEntry } from '../domain/effectiveTokens';
import { resolvePillPress } from '../domain/pillGesture';
import type { PillPreview } from '../domain/pillPreview';
import { inactiveReasonText } from '../domain/pillTooltip';
import {
  PillLeading,
  PillTrailing,
  UNRESOLVED_EDGE_STYLE,
} from './PillPreviewParts';
import { TokenPillMenu } from './TokenPillMenu';
import type { TokenPillActions, TokenSetOption } from './types';
import { usePillModel } from './usePillModel';

interface TokenPillProps {
  readonly entry: EffectiveTokenEntry;
  /** Bound somewhere on the current selection. */
  readonly applied: boolean;
  readonly hasSelection: boolean;
  readonly applyMenu: readonly ApplyMenuNode[];
  readonly moveTargets: readonly TokenSetOption[];
  readonly actions: TokenPillActions;
}

const FOCUS_RING_CLASS =
  'outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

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

function surfaceStyle(preview: PillPreview): CSSProperties | undefined {
  if (preview.kind === 'radius') return { borderRadius: preview.radiusPx };
  if (preview.kind === 'unresolved') return UNRESOLVED_EDGE_STYLE;
  return undefined;
}

/**
 * One Token in the List: its leaf name, a per-type preview, and the gestures
 * of spec §4.4. It decides WHICH gesture a press is (`resolvePillPress`) and
 * nothing else — every effect is an injected action.
 */
export function TokenPill({
  entry,
  applied,
  hasSelection,
  applyMenu,
  moveTargets,
  actions,
}: TokenPillProps) {
  const { preview, tooltip, unresolved } = usePillModel(entry);
  const sync = useCodeSyncDocument();
  const design = { kind: 'token', tokenId: entry.token.id } as const;
  const mapping = sync?.entries.get(codeSyncDesignKey(design));
  const buttonRef = useRef<HTMLButtonElement>(null);
  const anchor = () =>
    buttonRef.current?.getBoundingClientRect() ?? new DOMRect();

  const descriptionId = useId();
  const description = describePill(entry, applied, unresolved);

  const pressOf = (event: MouseEvent<HTMLButtonElement>) =>
    resolvePillPress({
      hasSelection,
      applicable: entry.applicable,
      modifier: event.metaKey || event.ctrlKey,
    });

  // A double-click arrives as click (detail 1), click (detail 2), dblclick.
  // Only the first click is a press; the dblclick opens the editor unless that
  // first press already did — so every double-click edits exactly once.
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail > 1) return;
    const gesture = pressOf(event);
    if (gesture === 'apply') actions.apply(entry);
    else if (gesture === 'edit')
      actions.edit(
        entry,
        event.currentTarget.getBoundingClientRect(),
        event.currentTarget,
      );
  };

  const onDoubleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (pressOf(event) === 'edit') return;
    actions.edit(
      entry,
      event.currentTarget.getBoundingClientRect(),
      event.currentTarget,
    );
  };

  return (
    <ContextMenu>
      <ContextMenu.Trigger className='inline-flex max-w-full'>
        <span
          className={cn(
            'inline-flex h-6 max-w-[180px] items-center rounded-md text-label font-medium',
            applied
              ? 'bg-foreground text-primary-foreground'
              : 'bg-[var(--panel-input-bg)] text-foreground',
            !entry.applicable && 'opacity-40',
          )}
          style={surfaceStyle(preview)}
        >
          <Tooltip text={tooltip}>
            <button
              ref={buttonRef}
              type='button'
              // Not a toggle and not disabled — an inert pill still opens the
              // editor — so both states are DESCRIBED rather than asserted.
              aria-describedby={description === '' ? undefined : descriptionId}
              onClick={onClick}
              onDoubleClick={onDoubleClick}
              className={cn(
                'flex h-full min-w-0 items-center gap-1.5 rounded-[inherit] px-2',
                FOCUS_RING_CLASS,
                entry.applicable
                  ? 'cursor-pointer active:scale-95 motion-reduce:active:scale-100'
                  : 'cursor-default',
              )}
            >
              <PillLeading preview={preview} />
              <span className='truncate'>{getLeafName(entry.token.path)}</span>
              <PillTrailing preview={preview} applied={applied} />
            </button>
          </Tooltip>
          {mapping ? <CodeSyncStatus name={entry.token.path} design={design} result={mapping} /> : null}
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
