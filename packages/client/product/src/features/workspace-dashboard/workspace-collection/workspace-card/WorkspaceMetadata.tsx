import type { WorkspaceSummary } from '@repo/workspace';
import { workspaceDateLabel } from './labels';

export function WorkspaceMetadata({
  workspace,
}: {
  workspace: WorkspaceSummary;
}) {
  return (
    <div className='mt-2 min-w-0 px-0.5'>
      <p className='truncate text-section-label font-medium text-foreground'>
        {workspace.name}
      </p>
      <p className='truncate text-label text-foreground-subtle'>
        {workspaceDateLabel(workspace)}
      </p>
    </div>
  );
}
