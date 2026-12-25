import { Tooltip } from '@repo/ui-kit/overlays';
import { X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';

interface PageRowProps {
  name: string;
  isActive: boolean;
  isEditing: boolean;
  canDelete: boolean;
  onActivate: () => void;
  onStartRename: () => void;
  onRename: (name: string) => void;
  onEditComplete: () => void;
  onDelete: () => void;
}

export function PageRow({
  name,
  isActive,
  isEditing,
  canDelete,
  onActivate,
  onStartRename,
  onRename,
  onEditComplete,
  onDelete,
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
    <div
      className={cn(
        'group relative flex items-center w-full text-left h-7 rounded-md text-label text-foreground transition-colors',
        isActive ? 'bg-app-control-hover' : 'hover:bg-app-control',
      )}
    >
      <button
        type='button'
        onClick={onActivate}
        onDoubleClick={onStartRename}
        className='flex-1 flex items-center text-left h-full pl-3 pr-1'
      >
        <span className='truncate'>{name}</span>
      </button>
      <span className='flex items-center justify-center w-5 h-5 shrink-0 mr-px'>
        {canDelete && (
          <Tooltip label='Delete page' size='compact'>
            <button
              type='button'
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              aria-label='Delete page'
              className='hidden group-hover:flex items-center justify-center w-5 h-5 rounded-md text-foreground-muted hover:text-foreground hover:bg-foreground/8 cursor-pointer transition-colors'
            >
              <X size={12} />
            </button>
          </Tooltip>
        )}
        {isActive && (
          <span
            className={cn(
              'w-1.5 h-1.5 rounded-full bg-foreground/40',
              canDelete && 'group-hover:hidden',
            )}
          />
        )}
      </span>
    </div>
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
      className={`h-7 w-full rounded-md pl-3 text-label text-foreground outline-none ${FIELD_SURFACE_CLASS}`}
    />
  );
}
