import { useState, useRef, useEffect, useCallback } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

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
  const inputRef = useRef<HTMLInputElement>(null);
  const [editValue, setEditValue] = useState(name);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      setEditValue(name);
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing, name]);

  const commitRename = useCallback(() => {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== name) {
      onRename(trimmed);
    }
    onEditComplete();
  }, [editValue, name, onRename, onEditComplete]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitRename();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setEditValue(name);
        onEditComplete();
      }
    },
    [commitRename, name, onEditComplete],
  );

  if (isEditing) {
    return (
      <input
        ref={inputRef}
        value={editValue}
        onChange={(e) => setEditValue(e.target.value)}
        onBlur={commitRename}
        onKeyDown={handleKeyDown}
        className="w-full py-1 px-2 rounded-md text-[11px] bg-primary/8 text-foreground font-medium outline-none"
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
