import type { ReactNode } from 'react';
import { GripVertical } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { InlineRenameInput } from './InlineRenameInput';
import { setRowIndent } from './tokenRowIndent';
import type { TokenSetStatus } from '@repo/engine/tokens';

interface SetRowProps {
  name: string;
  selected: boolean;
  isRenaming: boolean;
  /** Called with the trimmed new name when the user commits the rename.
   *  Empty/whitespace commits a no-op (only `onRenameDone` fires). */
  onRename: (next: string) => Promise<boolean>;
  /** Called after a commit or Escape to close the rename UI. */
  onRenameDone: () => void;
  onClick: () => void;
  /** Optional badge text (e.g., search match count). */
  badge?: string;
  /**
   * Per-set status from TokenStore. When undefined, no indicator is shown.
   * Renders a status icon: Check (enabled), horizontal Minus (source),
   * dimmed empty (disabled).
   */
  status?: TokenSetStatus;
  /**
   * Click-to-cycle handler for the status indicator. When omitted the
   * indicator is rendered as a static span instead of a button.
   */
  onStatusChange?: (next: TokenSetStatus) => void;
  /** When true, render a hover-revealed grip icon to hint drag handle. */
  draggable?: boolean;
  /**
   * Wraps the row's NAME button — where a row-level context menu belongs.
   *
   * It has to go HERE rather than around the whole row: the status control
   * carries its own context menu, and a `ContextMenu` rendered inside another
   * one's trigger is treated as a SUBMENU by the floating tree, so it never
   * opens on right-click. Wrapping only the name button keeps the two menus
   * siblings, so each opens over the target the user actually right-clicked.
   */
  menu?: (nameButton: ReactNode) => ReactNode;
  /**
   * Nesting depth (0 for root). Adds 5px of left padding per level on top of
   * the base 12px (`px-3`). Used by the folder-tree sidebar layout.
   */
  level?: number;
}

/**
 * User-facing labels for the three set statuses. Designer-friendly terms
 * that describe the behaviour rather than internal state:
 *
 *   Enabled        — tokens in this set are used on the canvas
 *   Reference only — tokens exist as a reference source for OTHER sets but
 *              aren't applied directly (e.g. a primitives palette)
 *   Disabled       — set is ignored entirely
 */
const STATUS_LABEL: Record<TokenSetStatus, string> = {
  enabled: 'Enabled',
  'reference-only': 'Reference only',
  disabled: 'Disabled',
};

const STATUS_TITLE: Record<TokenSetStatus, string> = {
  enabled: 'Enabled — tokens in this set are used on the canvas',
  'reference-only':
    "Reference only — tokens are available for other sets to reference, but aren't applied to the canvas directly",
  disabled: 'Disabled — this set is ignored completely',
};

interface StatusIndicatorProps {
  status: TokenSetStatus;
  onChange?: (next: TokenSetStatus) => void;
}

/**
 * Inline status control. A normal click toggles Enabled / Disabled; the
 * deliberate Reference-only state lives in the control's context menu.
 *
 * `onChange` is optional; when omitted the label renders as a read-only
 * pill (useful for previews).
 */
function StatusIndicator({ status, onChange }: StatusIndicatorProps) {
  const base =
    'inline-flex items-center gap-1 h-5 px-1.5 rounded text-caption font-medium shrink-0 leading-none';

  const tone =
    status === 'enabled'
      ? 'text-[var(--primary)] bg-transparent'
      : status === 'reference-only'
        ? 'border border-[var(--foreground-muted)] text-[var(--foreground-muted)] bg-transparent'
        : 'border border-[var(--panel-separator)] text-[var(--foreground-muted)] opacity-60 bg-transparent';

  if (!onChange) {
    return (
      <span className={`${base} ${tone}`} title={STATUS_TITLE[status]}>
        {STATUS_LABEL[status]}
      </span>
    );
  }

  const toggled = status === 'enabled' ? 'disabled' : 'enabled';
  return (
    <div onContextMenu={(event) => event.stopPropagation()}>
      <ContextMenu>
        <ContextMenu.Trigger>
          <button
            type='button'
            className={`${base} ${tone} cursor-pointer`}
            title={STATUS_TITLE[status]}
            aria-label={`Set status: ${STATUS_LABEL[status]}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onChange(toggled);
            }}
          >
            {STATUS_LABEL[status]}
          </button>
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item
            disabled={status === 'reference-only'}
            onSelect={() => onChange('reference-only')}
          >
            Reference only
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}

export function SetRow({
  name,
  selected,
  isRenaming,
  onRename,
  onRenameDone,
  onClick,
  badge,
  status,
  onStatusChange,
  draggable,
  level = 0,
  menu,
}: SetRowProps) {
  if (isRenaming) {
    return (
      <InlineRenameInput
        name={name}
        className='px-3 py-1.5'
        onCommit={(next) => {
          if (!next) {
            onRenameDone();
            return;
          }
          void onRename(next).then((ok) => {
            if (ok) onRenameDone();
          });
        }}
      />
    );
  }

  const dimmed = status === 'disabled';
  const nameButton = (
    <button
      type='button'
      aria-pressed={selected}
      style={{ paddingLeft: setRowIndent(level) }}
      // Its own row, not a menu item: a Set carries a drag handle and a status
      // control beside its name, which is not the shape a menu entry has. Only
      // the TYPE SCALE and the ink are shared, so the column reads as one.
      className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5 pr-3 text-left text-menu-item transition-colors ${
        selected ? 'text-foreground' : 'text-app-menu hover:text-foreground'
      }`}
      onClick={onClick}
    >
      {draggable && (
        <span
          className='shrink-0 opacity-0 group-hover:opacity-60 text-[var(--foreground-muted)] -ml-1'
          aria-hidden
        >
          <GripVertical size={11} />
        </span>
      )}
      <span className='truncate flex-1'>{name}</span>
      {badge && (
        <span className='text-caption text-[var(--foreground-muted)] shrink-0 mr-1'>
          {badge}
        </span>
      )}
    </button>
  );
  // Nested form controls inside a <button> are invalid HTML — keep the
  // status dropdown as a sibling positioned over the row's right edge.
  return (
    // Both surfaces come from the chrome vocabulary the row already speaks in
    // its scale and its ink — the same pair the Token rows below it hover and
    // select with, so one column answers "under the pointer" and "the one you
    // chose" the same way twice.
    //
    // They used to be a single colour, which is why selection read as nothing:
    // the chosen Set looked exactly like whichever Set the pointer was over,
    // and moving away took the mark with it.
    //
    // Hover is dropped while selected: it is the lighter of the two, so
    // pointing at the selected row would have wiped the very mark it carries.
    // Dimming stays independent of both — a disabled Set reads as disabled
    // whether or not it happens to be the one selected.
    <div
      className={`group relative flex items-center w-full rounded-md transition-colors ${
        selected ? 'bg-app-menu-selected' : 'hover:bg-app-control-hover'
      } ${dimmed ? 'opacity-60' : ''}`}
    >
      {menu ? menu(nameButton) : nameButton}
      {status && (
        <div className='shrink-0 pr-2'>
          <StatusIndicator status={status} onChange={onStatusChange} />
        </div>
      )}
    </div>
  );
}
