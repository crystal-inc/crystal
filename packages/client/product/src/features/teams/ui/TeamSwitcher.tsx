import { useState } from 'react';
import type { TeamId } from '@repo/workspace';
import { teamDisplayName } from './teamLabels';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { Check, ChevronDown, Folder, Plus } from '@repo/ui-kit/icons';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { CreateTeamDialog } from './CreateTeamDialog';
import { useTeamSelection } from '../queries/useTeamSelection';

export function TeamSwitcher({ teamId }: { teamId?: TeamId | null } = {}) {
  const { hosted, identity } = useWorkspaceCatalog();
  return (
    <WorkspaceSwitcher
      key={hosted?.scope.key ?? identity.userId}
      teamId={teamId}
    />
  );
}

function WorkspaceSwitcher({ teamId }: { teamId?: TeamId | null }) {
  const selection = useTeamSelection();
  const { hosted } = useWorkspaceCatalog();
  const [creating, setCreating] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const selectedTeamId =
    teamId === undefined ? selection.selectedTeamId : teamId;
  const selected =
    selection.teams.find((team) => team.id === selectedTeamId) ??
    (selection.currentTeam?.id === selectedTeamId
      ? selection.currentTeam
      : null);
  const shared = hosted?.version === 2;
  const canCreateTeam = shared && hosted.teamsEnabled === true;
  const name = selected
    ? teamDisplayName(selected)
    : selectedTeamId
      ? 'Team'
      : 'Personal';
  const blocked =
    selection.isPending || selection.isError || selection.isSelecting;
  return (
    <div className='px-1 pb-3 pt-2'>
      <ContextMenu appearance='toolbar'>
        <ContextMenu.ButtonTrigger
          label={`Switch team: ${selection.isPending ? 'Loading teams…' : name}`}
          disabled={selection.isSelecting}
          className='flex min-h-14 w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-app-control aria-expanded:bg-app-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
        >
          <span
            aria-hidden='true'
            className='flex size-8 shrink-0 items-center justify-center rounded-lg bg-app-control text-label font-semibold text-foreground'
          >
            {selected ? (
              selected.name.slice(0, 1).toUpperCase()
            ) : (
              <Folder size={16} />
            )}
          </span>
          <span className='min-w-0 flex-1'>
            <span className='block truncate text-label font-semibold text-foreground'>
              {selection.isPending ? 'Loading teams…' : name}
            </span>
            <span className='mt-0.5 block text-caption text-foreground-muted'>
              {selected
                ? shared
                  ? 'Team'
                  : hosted
                    ? 'Connected projects'
                    : 'Local projects'
                : selectedTeamId
                  ? 'Team projects'
                  : 'Your personal files'}
            </span>
          </span>
          <ChevronDown
            size={14}
            aria-hidden='true'
            className='shrink-0 text-foreground-muted'
          />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content className='w-72 max-w-[calc(100vw-24px)] max-h-[calc(100dvh-48px)] overflow-y-auto'>
          <p className='px-3 pb-2 pt-1 text-caption font-medium text-foreground-muted'>
            Switch team
          </p>
          <ContextMenu.Item
            onSelect={selection.selectPersonalSpace}
            disabled={blocked}
            icon={<Folder size={14} />}
            shortcut={!selectedTeamId ? <Check size={14} /> : undefined}
          >
            {!selectedTeamId ? 'Personal (current)' : 'Personal'}
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <p className='px-3 py-2 text-caption font-medium text-foreground-muted'>
            {shared
              ? 'Your teams'
              : hosted
                ? 'Connected projects'
                : 'On this device'}
          </p>
          {selection.teams.map((team) => (
            <ContextMenu.Item
              key={team.id}
              onSelect={() => selection.selectTeam(team.id)}
              disabled={blocked}
              shortcut={
                selectedTeamId === team.id ? <Check size={14} /> : undefined
              }
            >
              {selectedTeamId === team.id
                ? `${teamDisplayName(team)} (current)`
                : teamDisplayName(team)}
            </ContextMenu.Item>
          ))}
          {!selection.isPending &&
          !selection.isError &&
          selection.teams.length === 0 ? (
            <p className='px-3 pb-3 text-caption text-foreground-muted'>
              {shared
                ? 'Create a team to bring your projects and people together.'
                : 'No local projects yet.'}
            </p>
          ) : null}
          <ContextMenu.Separator />
          <ContextMenu.Item
            icon={<Plus size={14} />}
            onSelect={() =>
              canCreateTeam ? setCreating(true) : setUnavailable(true)
            }
          >
            Create team
          </ContextMenu.Item>
          {!canCreateTeam ? (
            <p className='px-3 py-2 text-caption text-foreground-muted'>
              Team sharing is not enabled for this workspace.
            </p>
          ) : null}
        </ContextMenu.Content>
      </ContextMenu>
      {selection.isSelecting ? (
        <p role='status' className='px-2 text-caption text-foreground-muted'>
          Opening file…
        </p>
      ) : null}
      {selection.isError ? (
        <p role='alert' className='px-2 text-caption text-foreground-muted'>
          Workspaces could not load.{' '}
          <button type='button' className='underline' onClick={selection.retry}>
            Try again
          </button>
        </p>
      ) : null}
      {selection.selectionError ? (
        <p role='alert' className='px-2 text-caption text-foreground-muted'>
          Could not open that workspace. Try again.
        </p>
      ) : null}
      {creating && canCreateTeam ? (
        <CreateTeamDialog onClose={() => setCreating(false)} />
      ) : null}
      {unavailable ? (
        <Dialog
          open
          ariaLabel='Team sharing unavailable'
          onClose={() => setUnavailable(false)}
          className='w-[440px] max-w-[calc(100vw-32px)] p-6'
        >
          <h2 className='text-title font-semibold'>
            Team sharing is not enabled
          </h2>
          <p className='mt-3 text-label leading-relaxed text-foreground-muted'>
            Team sharing is not enabled for this workspace. Your personal
            projects are still available. The server for this connection needs
            to support shared teams before you can create one.
          </p>
          <p className='mt-3 text-label leading-relaxed text-foreground-muted'>
            Ask the person managing your Crystal connection to enable team
            sharing, then reopen this workspace.
          </p>
          <div className='mt-6 flex justify-end'>
            <Button variant='primary' onClick={() => setUnavailable(false)}>
              Got it
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
