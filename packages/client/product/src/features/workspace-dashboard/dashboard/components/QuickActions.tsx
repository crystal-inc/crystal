import { useState } from 'react';
import {
  ImportFromWebButton,
  type WebImportTriggerProps,
} from '@/features/web-import';
import {
  CreateProjectAction,
  useProjectCreationTeam,
} from '../../projects/create-project/CreateProjectAction';
import { Download, Folder, Globe } from '@repo/ui-kit/icons';
import { ActionRow } from '../../shared/ActionRow';
import { NewWorkspaceButton } from '../../shell/NewWorkspaceButton';
import { ImportMenuPopover, useImportDestination } from './BarImportMenu';

const HOME_ROUTE = { screen: 'dashboard' } as const;

/**
 * The home screen's other ways to start something, in one quiet row under the prompt: each is
 * the same action the sidebar or a file list's bar offers. A column of theirs is as wide as a
 * file card's below, so both bands share their edges.
 */
export function QuickActions() {
  return (
    <ul
      aria-label='Quick actions'
      className='grid list-none grid-cols-4 gap-4 p-0'
    >
      <li className='min-w-0'>
        <NewWorkspaceButton route={HOME_ROUTE} appearance='action' />
      </li>
      <li className='min-w-0'>
        <ImportFileAction />
      </li>
      <NewProjectAction />
      <ImportFromWebAction />
    </ul>
  );
}

function NewProjectAction() {
  const team = useProjectCreationTeam();
  if (!team) return null;
  return (
    <li className='min-w-0'>
      <CreateProjectAction {...team}>
        {(start) => (
          <ActionRow
            label='New project'
            icon={<Folder aria-hidden='true' size={16} strokeWidth={1.5} />}
            onClick={start}
          />
        )}
      </CreateProjectAction>
    </li>
  );
}

function ImportFileAction() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <ActionRow
        label='Import a file'
        icon={<Download aria-hidden='true' size={16} strokeWidth={1.5} />}
        aria-haspopup='dialog'
        aria-expanded={anchor !== null}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      />
      {anchor ? (
        <ImportMenuPopover
          anchor={anchor}
          web={false}
          onClose={() => setAnchor(null)}
        />
      ) : null}
    </>
  );
}

/** Web import as an action of its own: it opens the website dialog straight away, into Drafts. */
function ImportFromWebAction() {
  const { target, openEditor } = useImportDestination();
  return (
    <ImportFromWebButton
      location={target.location}
      onImported={openEditor}
      Trigger={ImportFromWebActionButton}
    />
  );
}

function ImportFromWebActionButton(trigger: WebImportTriggerProps) {
  return (
    <li className='min-w-0'>
      <ActionRow
        {...trigger}
        label='Import from web'
        icon={<Globe aria-hidden='true' size={16} strokeWidth={1.5} />}
        aria-haspopup='dialog'
      />
    </li>
  );
}
