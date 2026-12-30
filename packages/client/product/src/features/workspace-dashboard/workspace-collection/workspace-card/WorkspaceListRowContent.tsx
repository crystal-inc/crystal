import type { WorkspaceSummary } from '@repo/workspace';
import { useAgentFileStatuses } from '@/features/agent/hooks/useAgentFileStatuses';
import { AgentStatusMark } from '@/features/agent/ui/AgentStatusMark';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useAppThemeStore } from '@/shared/stores/theme';
import { workspacePreviewBackgroundColor } from '@/features/workspace-preview/workspacePreviewBackground';
import { workspaceDateLabel, workspaceLocationLabel } from './labels';
import { WorkspacePreviewImage } from './WorkspacePreviewImage';

/** A file as one row of a list: a small preview, its name, where and when. */
export function WorkspaceListRowContent({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  const theme = useAppThemeStore((state) => state.theme);
  const status = useAgentFileStatuses()(workspace.id);
  return (
    <>
      <WorkspacePreviewImage
        key={theme}
        workspaceId={workspace.id}
        className='relative h-8 w-12 shrink-0 overflow-hidden rounded-md [box-shadow:var(--app-card-shadow)]'
        style={{ backgroundColor: workspacePreviewBackgroundColor(theme) }}
        imageClassName='absolute inset-0 size-full object-contain'
      />
      <span
        className='min-w-0 flex-1 truncate text-[13px] leading-5 text-[var(--editor-list-text)]'
        {...REPLAY_PRIVATE}
      >
        {workspace.name}
      </span>
      {status ? <AgentStatusMark status={status} /> : null}
      <span className='shrink-0 truncate text-[11px] leading-4 text-[var(--editor-list-label)]'>
        {workspaceLocationLabel(workspace)} · {workspaceDateLabel(workspace)}
      </span>
    </>
  );
}
