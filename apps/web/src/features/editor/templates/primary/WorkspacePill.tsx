import { PanelLeft } from 'lucide-react';
import { motion } from 'framer-motion';
import { GlassCard } from '@repo/ui-kit/containers/GlassCard';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { useNavigation } from '@/app/router';
import { useAiMode, useWorkspaceIndex } from '@/features/editor/core/hooks';
import blueLogo from '@/assets/icons/blue_logo.svg';
import pinkLogo from '@/assets/icons/pink_logo.svg';
import { usePanelsCollapsed } from './PanelsCollapsedContext';
import { WorkspaceIdentity } from './WorkspaceIdentity';
import { EDGE_INSET, LEFT_CLUSTER_WIDTH } from './chromeMetrics';
import { CHROME_LAYOUT_ID, CHROME_LAYOUT_TRANSITION } from './chromeMotion';

/**
 * Floating chip pinned top-left, shown ONLY while the left chrome is collapsed
 * (the layout mounts it in that state). It wears the same view-in-view glass
 * border as the rail + panels (via `GlassCard`) and is the same width as the
 * hidden side panel, so collapsing reads as the sidebar folding up into it.
 *
 * It carries the bits the hidden rail + panel header would otherwise show: the
 * app logo (doubling as back-to-workspaces), the workspace identity (inline-
 * editable name + team), and the toggle to expand the panels again. Its width is
 * 80% of the left cluster (rail + panel), derived in CSS so it tracks the cluster
 * geometry — wide enough to echo the sidebar without filling its whole footprint.
 */
export function WorkspacePill() {
  const { navigate, route } = useNavigation();
  const { aiActive } = useAiMode();
  const { toggle } = usePanelsCollapsed();

  const workspaceId = route.screen === 'editor' ? route.workspaceId : null;
  const { entries, renameWorkspace } = useWorkspaceIndex();
  const workspaceName =
    (workspaceId && entries?.find((e) => e.id === workspaceId)?.name) ||
    'Untitled';

  return (
    <GlassCard
      className='fixed z-40'
      style={{ top: EDGE_INSET, left: EDGE_INSET, width: `calc(${LEFT_CLUSTER_WIDTH}px * 0.8)` }}
      innerClassName='flex items-center gap-2 px-2 py-1.5'
    >
      <button
        type='button'
        onClick={() => navigate({ screen: 'picker' })}
        aria-label='Back to workspaces'
        className='shrink-0 cursor-pointer rounded-md transition-opacity hover:opacity-80'
      >
        <motion.img
          layoutId={CHROME_LAYOUT_ID.logo}
          transition={CHROME_LAYOUT_TRANSITION}
          src={aiActive ? pinkLogo : blueLogo}
          alt='Back to workspaces'
          className='block h-[22px] w-auto'
        />
      </button>

      <WorkspaceIdentity
        name={workspaceName}
        onRename={(next) => {
          if (workspaceId) void renameWorkspace(workspaceId, next);
        }}
        layoutId={CHROME_LAYOUT_ID.identity}
        nameDisplayClassName='font-display truncate text-[12px] font-[450] leading-3 text-foreground'
        nameInputClassName='font-display min-w-0 flex-1 border-none bg-transparent text-[12px] font-[450] text-foreground focus:outline-none'
      />

      <motion.div
        layoutId={CHROME_LAYOUT_ID.toggle}
        transition={CHROME_LAYOUT_TRANSITION}
        className='shrink-0'
      >
        <IconButton
          icon={PanelLeft}
          active
          onClick={toggle}
          title='Toggle panels'
          variant='compact'
          className='h-7 w-7 rounded-lg text-foreground-muted hover:bg-foreground/5 hover:text-foreground'
        />
      </motion.div>
    </GlassCard>
  );
}
