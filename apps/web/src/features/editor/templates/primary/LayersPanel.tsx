import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useNavigation } from '@/app/router';
import { useWorkspaceIndex } from '@/features/editor/core/hooks';
import { usePrimaryNav } from './PrimaryNavContext';
import { LEFT_VIEWS, LEFT_TABPANEL_ID, leftTabId } from './leftViews';
import { PanelCard } from './PanelCard';

/**
 * The main left panel. A CONSTANT workspace-name header sits at the top; below
 * it the content swaps wholesale by the rail's active view (File / Assets /
 * Variables). The app logo + back-to-workspaces moved to the rail.
 */
export function PrimaryLayersPanel() {
  const { route } = useNavigation();
  const { view } = usePrimaryNav();

  const workspaceId = route.screen === 'editor' ? route.workspaceId : null;
  const { entries, renameWorkspace } = useWorkspaceIndex();
  const workspaceName =
    (workspaceId && entries?.find((e) => e.id === workspaceId)?.name) ||
    'Untitled';

  const active = LEFT_VIEWS.find((v) => v.key === view) ?? LEFT_VIEWS[0];
  const ActiveView = active.View;

  return (
    // The whole panel — constant header + the swappable view — sits on a white
    // card inside the shared left glass (see `LeftGlassTray` / `PanelCard`).
    <PanelCard className='flex flex-col flex-1 min-h-0'>
      <WorkspaceNameHeader
        name={workspaceName}
        onRename={(next) => {
          if (workspaceId) void renameWorkspace(workspaceId, next);
        }}
      />

      <div
        role='tabpanel'
        id={LEFT_TABPANEL_ID}
        aria-labelledby={leftTabId(view)}
        tabIndex={0}
        className='flex flex-col flex-1 min-h-0'
      >
        <ActiveView />
      </div>
    </PanelCard>
  );
}

interface WorkspaceNameHeaderProps {
  name: string;
  onRename: (next: string) => void;
}

/** Constant panel header: the workspace name (inline-editable) + a menu chevron.
 *  No logo / back button — those live on the rail. */
export function WorkspaceNameHeader({ name, onRename }: WorkspaceNameHeaderProps) {
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleStartEdit = () => {
    setIsEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  return (
    <div
      className='group flex items-center gap-3 px-5 py-5 shrink-0'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <div className='flex min-w-0 flex-1 flex-col'>
        {isEditing ? (
          <WorkspaceNameInput
            inputRef={inputRef}
            name={name}
            onCommit={(next) => {
              if (next && next !== name) onRename(next);
              setIsEditing(false);
            }}
          />
        ) : (
          <span
            onClick={handleStartEdit}
            className='font-display cursor-text truncate text-[12px] font-[450] text-foreground group-hover:border-b group-hover:border-foreground-muted/20 leading-3'
          >
            {name}
          </span>
        )}
        <span className='truncate text-[9px] font-[350] text-foreground-subtle'>
          Personal Team
        </span>
      </div>

      <button
        type='button'
        aria-label='Workspace menu'
        className='shrink-0 cursor-pointer text-foreground-muted opacity-50 transition-opacity hover:opacity-100'
      >
        <ChevronDown size={14} />
      </button>
    </div>
  );
}

function WorkspaceNameInput({
  inputRef,
  name,
  onCommit,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  name: string;
  onCommit: (next: string) => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onCommit(next.trim()),
  });

  return (
    <input
      ref={inputRef}
      type='text'
      {...bindings}
      className='font-display text-[12px] font-[450] text-foreground bg-transparent border-none focus:outline-none flex-1 min-w-0'
    />
  );
}
