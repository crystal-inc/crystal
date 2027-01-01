import type { WorkspaceSummary } from '@repo/workspace';
import { useAgentFileStatuses } from '@/features/agent/hooks/useAgentFileStatuses';
import { AgentStatusMark } from '@/features/agent/ui/AgentStatusMark';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { workspaceShortDateLabel } from './labels';

/**
 * A card's strip, one low line so the preview keeps the room: the file's name, and when it was
 * last open. The tray's edge takes the strip's last pixel, so the line stands one pixel higher to
 * have the same room above and below.
 */
export function WorkspaceMetadata({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  const status = useAgentFileStatuses()(workspace.id);
  return (
    <div className='flex h-7 min-w-0 items-baseline gap-2 px-3 pt-[3px]'>
      <OverflowFadeText
        className='min-w-0 flex-1 text-[11px] leading-5 text-[var(--editor-list-text)] transition-colors group-hover:text-foreground'
        title={workspace.name}
        {...REPLAY_PRIVATE}
      >
        {workspace.name}
      </OverflowFadeText>
      {status ? (
        <AgentStatusMark
          status={status}
          className='mt-0.5 -mr-[3px] self-start'
        />
      ) : null}
      <span className='shrink-0 text-[11px] leading-5 text-[var(--editor-list-label)]'>
        {workspaceShortDateLabel(workspace)}
      </span>
    </div>
  );
}
