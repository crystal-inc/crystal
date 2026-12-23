import type { WorkspaceSummary } from '@repo/workspace';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { workspaceDateLabel, workspaceLocationLabel } from './labels';

export function WorkspaceMetadata({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  return (
    <div className='mt-1.5 flex min-w-0 flex-col px-3'>
      <p
        className='truncate text-[13px] leading-[18px] font-medium text-[var(--editor-list-emphasis)]'
        {...REPLAY_PRIVATE}
      >
        {workspace.name}
      </p>
      <p className='truncate text-[11px] leading-4 text-[var(--editor-list-label)]'>
        {workspaceLocationLabel(workspace)} · {workspaceDateLabel(workspace)}
      </p>
    </div>
  );
}
