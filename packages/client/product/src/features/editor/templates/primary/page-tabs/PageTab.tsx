import type { MouseEvent } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';

interface PageTabProps {
  id: string;
  name: string;
  active: boolean;
  selected: boolean;
  editing: boolean;
  onActivate: (event: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: () => void;
  onStartRename: () => void;
  onRename: (next: string) => void;
  onEditComplete: () => void;
}

export function PageTab({
  id,
  name,
  active,
  selected,
  editing,
  onActivate,
  onContextMenu,
  onStartRename,
  onRename,
  onEditComplete,
}: PageTabProps) {
  if (editing) {
    return (
      <PageTabNameInput
        name={name}
        onRename={onRename}
        onFinish={onEditComplete}
      />
    );
  }

  return (
    <button
      type='button'
      role='tab'
      data-page-tab-id={id}
      data-selected={selected}
      aria-selected={active}
      title={name}
      onClick={onActivate}
      onContextMenu={onContextMenu}
      onDoubleClick={onStartRename}
      className={cn(
        'flex h-[28px] max-w-[168px] shrink-0 items-center justify-center rounded-xl px-3 text-label font-medium leading-[1.25] transition-[color,background-color,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
        active
          ? 'min-w-[72px] bg-[var(--app-toolbar-active-bg)] text-foreground'
          : 'min-w-[52px] text-foreground-secondary hover:bg-app-control-hover hover:text-foreground',
        selected && !active && 'bg-app-control-hover text-foreground',
      )}
    >
      <span className='truncate'>{name}</span>
    </button>
  );
}

function PageTabNameInput({
  name,
  onRename,
  onFinish,
}: {
  name: string;
  onRename: (next: string) => void;
  onFinish: () => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onRename(next.trim()),
  });

  return (
    <div className='h-[28px] min-w-[120px] max-w-[168px] shrink-0'>
      <input
        autoFocus
        type='text'
        aria-label='Page name'
        {...bindings}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => {
          bindings.onBlur();
          onFinish();
        }}
        className='h-full w-full appearance-none rounded-xl border-0 bg-[var(--app-toolbar-active-bg)] px-3 text-label font-medium leading-[1.25] text-foreground outline-none'
      />
    </div>
  );
}
