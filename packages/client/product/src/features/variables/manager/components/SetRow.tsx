import type { ReactNode } from 'react';
import { GripVertical } from '@repo/ui-kit/icons';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { ContextMenu } from '@repo/ui-kit/overlays';
import type { SetStatus } from '@/features/editor/core/variables';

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
   * Per-set status from VariableStore. When undefined, no indicator is shown.
   * Renders a status icon: Check (enabled), horizontal Minus (source),
   * dimmed empty (disabled).
   */
  status?: SetStatus;
  /**
   * Click-to-cycle handler for the status indicator. When omitted the
   * indicator is rendered as a static span instead of a button.
   */
  onStatusChange?: (next: SetStatus) => void;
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
const STATUS_LABEL: Record<SetStatus, string> = {
  enabled: 'Enabled',
  'reference-only': 'Reference only',
  disabled: 'Disabled',
};

const STATUS_TITLE: Record<SetStatus, string> = {
  enabled: 'Enabled — tokens in this set are used on the canvas',
  'reference-only': "Reference only — tokens are available for other sets to reference, but aren't applied to the canvas directly",
  disabled: 'Disabled — this set is ignored completely',
};

interface StatusIndicatorProps {
  status: SetStatus;
  onChange?: (next: SetStatus) => void;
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
            type="button"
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
      <RenameInput
        name={name}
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
  const paddingClass = level > 0 ? 'pr-3 py-1.5' : 'px-3 py-1.5';
  const leftPadStyle = level > 0 ? { paddingLeft: 12 + 5 * level } : undefined;
  const nameButton = (
    <button
      type="button"
      style={leftPadStyle}
      className={`flex items-center gap-2 flex-1 min-w-0 ${paddingClass} text-label text-left ${
        selected ? 'text-[var(--foreground)]' : 'text-[var(--foreground-muted)]'
      }`}
      onClick={onClick}
    >
      {draggable && (
        <span
          className="shrink-0 opacity-0 group-hover:opacity-60 text-[var(--foreground-muted)] -ml-1"
          aria-hidden
        >
          <GripVertical size={11} />
        </span>
      )}
      <span className="truncate flex-1">{name}</span>
      {badge && <span className="text-caption text-[var(--foreground-muted)] shrink-0 mr-1">{badge}</span>}
    </button>
  );
  // Nested form controls inside a <button> are invalid HTML — keep the
  // status dropdown as a sibling positioned over the row's right edge.
  return (
    <div className={`group relative flex items-center w-full rounded-md transition-colors ${
      selected
        ? 'bg-[var(--surface-hover)]'
        : dimmed
          ? 'opacity-60 hover:bg-[var(--surface-hover)]'
          : 'hover:bg-[var(--surface-hover)]'
    }`}>
      {menu ? menu(nameButton) : nameButton}
      {status && (
        <div className="shrink-0 pr-2">
          <StatusIndicator status={status} onChange={onStatusChange} />
        </div>
      )}
    </div>
  );
}

function RenameInput({
  name,
  onCommit,
}: {
  name: string;
  onCommit: (next: string) => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      className="w-full h-7 px-3 py-1.5 text-label rounded-md bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      {...bindings}
    />
  );
}
