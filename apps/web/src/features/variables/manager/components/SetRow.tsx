import { useEffect, useRef } from 'react';
import { Check, Minus } from 'lucide-react';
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
   * Mode-driven status for this set. When undefined, no modes are active and
   * no indicator is shown. When set, renders a Tokens-Studio-style icon:
   * Check (enabled), horizontal Minus (source), dimmed empty (disabled).
   */
  status?: SetStatus;
}

function StatusIndicator({ status }: { status: SetStatus }) {
  const base = 'w-3.5 h-3.5 rounded-[3px] flex items-center justify-center shrink-0';
  if (status === 'enabled') {
    return (
      <span
        className={`${base} bg-[var(--foreground)] text-[var(--panel-bg,#1e1e1e)]`}
        title="Enabled — values exported by the active mode"
      >
        <Check size={10} strokeWidth={3} />
      </span>
    );
  }
  if (status === 'source') {
    return (
      <span
        className={`${base} border border-[var(--foreground-muted)] text-[var(--foreground-muted)]`}
        title="Source — referenced by other sets, not exported directly"
      >
        <Minus size={10} strokeWidth={3} />
      </span>
    );
  }
  return (
    <span
      className={`${base} border border-[var(--panel-separator)] opacity-50`}
      title="Disabled — ignored by the active mode"
    />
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
  return (
    <button
      type="button"
      className={`flex items-center gap-2 w-full px-3 py-1.5 text-[11px] rounded-md transition-colors ${
        selected
          ? 'bg-[var(--surface-hover)] text-[var(--foreground)]'
          : dimmed
            ? 'text-[var(--foreground-muted)] opacity-60 hover:bg-[var(--surface-hover)]'
            : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
      }`}
      onClick={onClick}
    >
      {status && <StatusIndicator status={status} />}
      <span className="truncate flex-1 text-left">{name}</span>
      {badge && <span className="text-[9px] text-[var(--foreground-muted)] shrink-0">{badge}</span>}
    </button>
  );
}
