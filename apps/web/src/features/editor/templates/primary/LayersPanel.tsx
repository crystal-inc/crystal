import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Section } from '@repo/ui-kit/layout/Section';
import { ScrollArea } from '@repo/ui-kit/containers/ScrollArea';
import { Layers } from '@/features/editor/ui/layers';
import { VariablesView } from '@/features/variables/panel';
import { useVariableManagerVisibility } from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { useNavigation } from '@/app/router';
import { useWorkspaceIndex } from '@/features/editor/core/hooks';
import { usePrimaryNav } from './PrimaryNavContext';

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

  return (
    <div className='flex flex-col flex-1 min-h-0'>
      <WorkspaceNameHeader
        name={workspaceName}
        onRename={(next) => {
          if (workspaceId) void renameWorkspace(workspaceId, next);
        }}
      />

      {view === 'file' && <FileView />}
      {view === 'assets' && <AssetsView />}
      {view === 'variables' && <VariablesPanelView />}
    </div>
  );
}

/** File view — Pages + Layers, the editor's default content. */
function FileView() {
  return (
    <Layers.Provider>
      <ScrollArea className='flex-1 min-h-0'>
        <Section
          label='Pages'
          action={<Layers.AddPageButton />}
          bodyClassName='pb-3'
        >
          <Layers.Pages />
        </Section>

        <Section label='Layers'>
          <Layers.Tree />
        </Section>
      </ScrollArea>
    </Layers.Provider>
  );
}

/** Assets view — placeholder until the assets browser ships. */
function AssetsView() {
  return (
    <div className='flex flex-1 min-h-0 items-center justify-center p-6'>
      <span className='text-[11px] text-foreground-muted'>
        Assets — coming soon
      </span>
    </div>
  );
}

/** Variables view — the full in-panel variable list + beside-panel edit. */
function VariablesPanelView() {
  const popoutRef = useRef<HTMLDivElement>(null);
  const { toggle } = useVariableManagerVisibility();
  const { setView } = usePrimaryNav();

  return (
    <div ref={popoutRef} className='flex-1 min-h-0 overflow-y-auto'>
      <VariablesView
        onClose={() => setView('file')}
        onPopOut={() => toggle(popoutRef)}
      />
    </div>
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
