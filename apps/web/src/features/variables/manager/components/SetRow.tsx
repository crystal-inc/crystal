import { useEffect, useRef } from 'react';

interface SetRowProps {
  name: string;
  selected: boolean;
  isRenaming: boolean;
  renameValue: string;
  onRenameChange: (value: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
  onClick: () => void;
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

  return (
    <button
      type="button"
      className={`w-full text-left px-3 py-1.5 text-[11px] rounded-md truncate transition-colors ${
        selected
          ? 'bg-[var(--surface-hover)] text-[var(--foreground)]'
          : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
      }`}
      onClick={onClick}
    >
      {name}
    </button>
  );
}
