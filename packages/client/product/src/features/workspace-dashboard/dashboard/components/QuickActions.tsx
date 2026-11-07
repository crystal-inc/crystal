import { useState } from 'react';
import {
  CreateProjectAction,
  useProjectCreationTeam,
} from '../../projects/create-project/CreateProjectAction';
import { ActionTile } from '../../shared/ActionTile';
import { NewWorkspaceButton } from '../../shell/NewWorkspaceButton';
import { DashboardSection } from './DashboardSection';
import { ImportMenuPopover } from './BarImportMenu';

const HOME_ROUTE = { screen: 'dashboard' } as const;

/**
 * The home screen's ways to start something, under what the person was last working on: each is
 * the same action the bar or the sidebar offers, in the home screen's tile shape, on the file
 * cards' four columns so both rows share their edges.
 */
export function QuickActions() {
  return (
    <DashboardSection title='Start something'>
      <ul
        aria-label='Quick actions'
        className='grid list-none grid-cols-4 gap-4 p-0'
      >
        <li className='min-w-0'>
          <NewWorkspaceButton route={HOME_ROUTE} appearance='tile' />
        </li>
        <NewProjectTile />
        <li className='min-w-0'>
          <ImportTile />
        </li>
      </ul>
    </DashboardSection>
  );
}

function NewProjectTile() {
  const team = useProjectCreationTeam();
  if (!team) return null;
  return (
    <li className='min-w-0'>
      <CreateProjectAction {...team}>
        {(start) => (
          <ActionTile
            label='New project'
            description='Group related files together'
            onClick={start}
          />
        )}
      </CreateProjectAction>
    </li>
  );
}

function ImportTile() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <ActionTile
        label='Import a file'
        description='Figma, Penpot or .crystal'
        aria-haspopup='dialog'
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      />
      {anchor ? (
        <ImportMenuPopover anchor={anchor} onClose={() => setAnchor(null)} />
      ) : null}
    </>
  );
}
