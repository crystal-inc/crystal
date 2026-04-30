import { cn } from '@repo/ui-kit/utils/cn';
import { useDraftEditor } from '@repo/ui-kit/hooks';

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
    return (
      <RenameInput
        name={name}
        onCommit={(next) => {
          if (next && next !== name) onRename(next);
          onEditComplete();
        }}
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
  name,
  onCommit,
}: {
  name: string;
  onCommit: (value: string) => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      {...bindings}
      className="w-full py-1 px-2 rounded-md text-[11px] bg-primary/8 text-foreground font-medium outline-none"
    />
  );
}
