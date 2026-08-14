import type { WorkspaceSummary } from '@repo/workspace';
import { workspaceDateLabel, workspaceLocationLabel } from './labels';

export function WorkspaceMetadata({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  return (
    <div className='mt-2.5 min-w-0 px-0.5'>
      <p className='truncate font-display text-title font-medium text-foreground'>
        {workspace.name}
      </p>
      <p className='truncate text-label text-foreground-subtle'>
        {`${workspaceLocationLabel(workspace)} · ${workspaceDateLabel(workspace)}`}
      </p>
    </div>
  );
}
