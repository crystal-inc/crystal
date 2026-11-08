import type { WorkspaceSummary } from '@repo/workspace';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { workspaceDateLabel, workspaceLocationLabel } from './labels';

export function WorkspaceMetadata({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  return (
    <div className='mt-2 flex min-w-0 flex-col gap-0.5 px-0.5'>
      <p
        className='truncate text-[13px] font-medium leading-5 text-[var(--dashboard-text,var(--foreground))]'
        {...REPLAY_PRIVATE}
      >
        {workspace.name}
      </p>
      <p className='truncate text-[12px] leading-4 text-[var(--dashboard-text-tertiary,var(--foreground-subtle))]'>
        {workspaceLocationLabel(workspace)} · {workspaceDateLabel(workspace)}
      </p>
    </div>
  );
}
