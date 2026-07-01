import { ChevronDown, PanelLeft } from 'lucide-react';
import { motion } from 'framer-motion';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { useNavigation } from '@/app/router';
import { useWorkspaceIndex } from '@/features/editor/core/hooks';
import { usePrimaryNav } from './PrimaryNavContext';
import { usePanelsCollapsed } from './shell/PanelsCollapsedContext';
import { LEFT_VIEWS, LEFT_TABPANEL_ID, leftTabId } from './leftViews';
import { PanelCard } from './PanelCard';
import { WorkspaceIdentity } from './shell/WorkspaceIdentity';
import { SHELL_LAYOUT_ID, SHELL_LAYOUT_TRANSITION } from './shell/motion';

/**
 * The main left panel. A CONSTANT workspace-name header sits at the top; below
 * it the content swaps wholesale by the rail's active view (File / Assets /
 * Variables). The app logo + back-to-workspaces live on the rail. The header
 * also carries the collapse toggle — collapsing hides this whole cluster and
 * shows the floating `WorkspacePill` instead.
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

/** Constant panel header: the workspace name (inline-editable), a menu chevron,
 *  and the panels-collapse toggle. No logo / back button — those live on the
 *  rail. */
export function WorkspaceNameHeader({ name, onRename }: WorkspaceNameHeaderProps) {
  const { collapsed, toggle } = usePanelsCollapsed();

  return (
    <div
      className='group flex items-center gap-2 px-5 py-5 shrink-0'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <WorkspaceIdentity
        name={name}
        onRename={onRename}
        layoutId={SHELL_LAYOUT_ID.identity}
        nameDisplayClassName='font-display truncate text-[12px] font-[450] text-foreground group-hover:border-b group-hover:border-foreground-muted/20 leading-3'
        nameInputClassName='font-display min-w-0 flex-1 border-none bg-transparent text-[12px] font-[450] text-foreground focus:outline-none'
      />

      <button
        type='button'
        aria-label='Workspace menu'
        className='shrink-0 cursor-pointer text-foreground-muted opacity-50 transition-opacity hover:opacity-100'
      >
        <ChevronDown size={14} />
      </button>

      <motion.div
        layoutId={SHELL_LAYOUT_ID.toggle}
        transition={SHELL_LAYOUT_TRANSITION}
        className='shrink-0'
      >
        <IconButton
          icon={PanelLeft}
          active={collapsed}
          onClick={toggle}
          title='Toggle panels'
          variant='compact'
          className='h-7 w-7 rounded-lg text-foreground-muted hover:bg-foreground/5 hover:text-foreground'
        />
      </motion.div>
    </div>
  );
}
