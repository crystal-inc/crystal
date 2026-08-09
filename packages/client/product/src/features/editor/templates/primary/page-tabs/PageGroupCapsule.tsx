import type { ReactNode } from 'react';
import type { PageGroupColor } from '@repo/workspace';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useSingleOrDoubleClick } from './useSingleOrDoubleClick';

export function pageGroupColorVar(color: PageGroupColor): string {
  return `var(--page-group-${color})`;
}

interface PageGroupCapsuleProps {
  groupId: string;
  name: string;
  color: PageGroupColor;
  editing: boolean;
  onCollapse: () => void;
  onStartRename: () => void;
  onRename: (next: string) => void;
  onEditComplete: () => void;
  children: ReactNode;
}

export function PageGroupCapsule({
  groupId,
  name,
  color,
  editing,
  onCollapse,
  onStartRename,
  onRename,
  onEditComplete,
  children,
}: PageGroupCapsuleProps) {
  const hue = pageGroupColorVar(color);
  const click = useSingleOrDoubleClick(onCollapse, onStartRename);

  return (
    <div
      role='group'
      aria-label={name}
      id={`page-group-${groupId}`}
      data-page-group-id={groupId}
      className='flex h-[28px] shrink-0 items-center gap-0.5 rounded-xl px-1'
      style={{
        backgroundColor: `color-mix(in srgb, ${hue} 12%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${hue} 24%, transparent)`,
      }}
    >
      {editing ? (
        <GroupNameInput
          name={name}
          onRename={onRename}
          onFinish={onEditComplete}
        />
      ) : (
        <button
          type='button'
          aria-label={`Collapse ${name}`}
          {...click}
          className='flex h-[24px] shrink-0 items-center gap-1.5 rounded-lg px-2 text-label font-medium leading-[1.25] text-foreground-secondary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
        >
          <span
            aria-hidden='true'
            className='size-1.5 shrink-0 rounded-full'
            style={{ backgroundColor: hue }}
          />
          <span className='max-w-[120px] truncate'>{name}</span>
        </button>
      )}
      {children}
    </div>
  );
}

function GroupNameInput({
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
    <input
      autoFocus
      type='text'
      aria-label='Group name'
      {...bindings}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => {
        bindings.onBlur();
        onFinish();
      }}
      className='h-[24px] w-[110px] shrink-0 appearance-none rounded-lg border-0 bg-transparent px-2 text-label font-medium leading-[1.25] text-foreground outline-none'
    />
  );
}
