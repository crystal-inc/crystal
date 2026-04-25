import { useState, useCallback } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useRenameKeyDown } from '@/features/editor/core/hooks/useRenameKeyDown';

interface PageRowProps {
  name: string;
  isActive: boolean;
  isEditing: boolean;
  onActivate: () => void;
  onStartRename: () => void;
  onRename: (name: string) => void;
  onEditComplete: () => void;
}

export function PageRow({
  name,
  isActive,
  isEditing,
  onActivate,
  onStartRename,
  onRename,
  onEditComplete,
}: PageRowProps) {
  if (isEditing) {
    // `key={name}` forces a fresh mount whenever the upstream name changes
    // so the local input value stays in sync — no useEffect reset needed.
    return (
      <RenameInput
        key={name}
        initialValue={name}
        onCommit={(next) => {
          if (next && next !== name) onRename(next);
          onEditComplete();
        }}
        onCancel={onEditComplete}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={onActivate}
      onDoubleClick={onStartRename}
      className={cn(
        'flex items-center justify-between w-full text-left py-1 px-2 rounded-md text-[11px] cursor-default',
        isActive
          ? 'bg-primary/8 text-primary font-medium'
          : 'text-foreground-muted hover:bg-foreground/4',
      )}
    >
      <span className="truncate">{name}</span>
      {isActive && <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />}
    </button>
  );
}

function RenameInput({
  initialValue,
  onCommit,
  onCancel,
}: {
  initialValue: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);

  const commit = useCallback(() => onCommit(value.trim()), [value, onCommit]);
  const cancel = useCallback(() => {
    setValue(initialValue);
    onCancel();
  }, [initialValue, onCancel]);

  const handleKeyDown = useRenameKeyDown(commit, cancel);

  return (
    <input
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={handleKeyDown}
      className="w-full py-1 px-2 rounded-md text-[11px] bg-primary/8 text-foreground font-medium outline-none"
    />
  );
}
