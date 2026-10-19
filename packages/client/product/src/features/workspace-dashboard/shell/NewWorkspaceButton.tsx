import {
  useCurrentTeam,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useState } from 'react';
import type { DashboardRoute } from '@/navigation/routes';
import {
  NewFileButton,
  PersonalFileButton,
} from '../projects/CreateFileButton';
import { TeamFileDialog } from './TeamFileDialog';

/** Creation always names its location: personal Drafts, the open project, or an explicit project choice in a team. */
export function NewWorkspaceButton({ route }: { route: DashboardRoute }) {
  const current = useCurrentTeam();
  const { identity, hosted } = useWorkspaceCatalog();
  if (route.screen === 'dashboard' && current.isPending)
    return <NewFileButton disabled />;
  if (route.screen === 'dashboard' && current.isError)
    return <NewFileButton disabled />;
  if (route.screen === 'dashboard' && current.data)
    return (
      <TeamFileButton
        key={JSON.stringify([hosted?.scope.key, current.data.id])}
        teamId={current.data.id}
      />
    );
  if (route.screen === 'dashboard' || route.screen === 'drafts')
    return (
      <div
        className='flex items-center gap-2'
        aria-label='Create a personal file in Drafts'
      >
        <span className='text-caption text-foreground-muted'>Drafts</span>
        <PersonalFileButton userId={identity.userId} />
      </div>
    );
  if (route.screen === 'team')
    return (
      <TeamFileButton
        key={JSON.stringify([hosted?.scope.key, route.teamId])}
        teamId={route.teamId}
      />
    );
  return null;
}
function TeamFileButton({
  teamId,
}: {
  teamId: import('@repo/workspace').TeamId;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <NewFileButton onClick={() => setOpen(true)} />
      {open ? (
        <TeamFileDialog teamId={teamId} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
