import { useEffect, useRef } from 'react';
import { Check, Minus, GripVertical } from 'lucide-react';
import type { SetStatus } from '../../shared/hooks';

interface SetRowProps {
  name: string;
  selected: boolean;
  isRenaming: boolean;
  renameValue: string;
  onRenameChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onClick: () => void;
  /** Optional badge text (e.g., search match count). */
  badge?: string;
  /**
   * Per-set status from VariableStore. When undefined, no indicator is shown.
   * Renders a Tokens-Studio-style icon: Check (enabled), horizontal Minus
   * (source), dimmed empty (disabled).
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
   * Nesting depth (0 for root). Adds 5px of left padding per level on top of
   * the base 12px (`px-3`). Used by the folder-tree sidebar layout.
   */
  level?: number;
}

const STATUS_CYCLE: Record<SetStatus, SetStatus> = {
  enabled: 'source',
  source: 'disabled',
  disabled: 'enabled',
};

interface StatusIndicatorProps {
  status: SetStatus;
  onChange?: (next: SetStatus) => void;
}

function StatusIndicator({ status, onChange }: StatusIndicatorProps) {
  const base = 'w-3.5 h-3.5 rounded-[3px] flex items-center justify-center shrink-0';

  const classes =
    status === 'enabled'
      ? `${base} bg-[var(--foreground)] text-[var(--panel-bg,#1e1e1e)]`
      : status === 'source'
        ? `${base} border border-[var(--foreground-muted)] text-[var(--foreground-muted)]`
        : `${base} border border-[var(--panel-separator)] opacity-50`;

  const title =
    status === 'enabled'
      ? 'Enabled — values exported by the active mode (click to cycle)'
      : status === 'source'
        ? 'Source — referenced by other sets, not exported directly (click to cycle)'
        : 'Disabled — ignored by the active mode (click to cycle)';

  const content =
    status === 'enabled' ? (
      <Check size={10} strokeWidth={3} />
    ) : status === 'source' ? (
      <Minus size={10} strokeWidth={3} />
    ) : null;

  if (!onChange) {
    return (
      <span className={classes} title={title}>
        {content}
      </span>
    );
  }

  return (
    <span
      role="button"
      tabIndex={0}
      className={`${classes} cursor-pointer`}
      title={title}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onChange(STATUS_CYCLE[status]);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onChange(STATUS_CYCLE[status]);
        }
      }}
    >
      {content}
    </span>
  );
}

export function SetRow({
  name,
  selected,
  isRenaming,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onClick,
  badge,
  status,
  onStatusChange,
  draggable,
  level = 0,
}: SetRowProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isRenaming) inputRef.current?.select();
  }, [isRenaming]);

  if (isRenaming) {
    return (
      <input
        ref={inputRef}
        className="w-full h-7 px-3 py-1.5 text-[11px] rounded-md bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
        value={renameValue}
        onChange={(e) => onRenameChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onRenameCommit();
          if (e.key === 'Escape') onRenameCancel();
        }}
        onBlur={onRenameCommit}
        autoFocus
      />
    );
  }

  const dimmed = status === 'disabled';
  const paddingClass = level > 0 ? 'pr-3 py-1.5' : 'px-3 py-1.5';
  const leftPadStyle = level > 0 ? { paddingLeft: 12 + 5 * level } : undefined;
  return (
    <button
      type="button"
      style={leftPadStyle}
      className={`group flex items-center gap-2 w-full ${paddingClass} text-[11px] rounded-md transition-colors ${
        selected
          ? 'bg-[var(--surface-hover)] text-[var(--foreground)]'
          : dimmed
            ? 'text-[var(--foreground-muted)] opacity-60 hover:bg-[var(--surface-hover)]'
            : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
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
      {status && <StatusIndicator status={status} onChange={onStatusChange} />}
      <span className="truncate flex-1 text-left">{name}</span>
      {badge && <span className="text-[9px] text-[var(--foreground-muted)] shrink-0">{badge}</span>}
    </button>
  );
}
