import { useState } from 'react';
import type { TeamId } from '@repo/workspace';
import { teamDisplayName } from './teamLabels';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import {
  ContextMenu,
  MENU_LABEL_CLASS_NAME,
  MENU_NOTE_CLASS_NAME,
} from '@repo/ui-kit/overlays';
import {
  Check,
  ChevronDown,
  Folder,
  Group,
  Plus,
  User,
} from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  SIDEBAR_ROW_CLASS_NAME,
  SIDEBAR_ROW_ICON_CLASS_NAME,
} from '@/shared/app-shell/sidebar/rowStyles';
import { SidebarNotice } from '@/shared/app-shell/sidebar/SidebarNotice';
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
  const TeamIcon = selectedTeamId ? Group : User;
  const blocked =
    selection.isPending || selection.isError || selection.isSelecting;
  return (
    <div className='min-w-0'>
      <ContextMenu>
        <ContextMenu.ButtonTrigger
          label={`Switch team: ${selection.isPending ? 'Loading teams…' : name}`}
          disabled={selection.isSelecting}
          className={cn(
            SIDEBAR_ROW_CLASS_NAME,
            'aria-expanded:bg-[var(--editor-list-hover)]',
          )}
        >
          <TeamIcon
            aria-hidden='true'
            size={16}
            strokeWidth={1.5}
            className={SIDEBAR_ROW_ICON_CLASS_NAME}
          />
          <span className='min-w-0 flex-1 truncate'>
            {selection.isPending ? 'Loading teams…' : name}
          </span>
          <ChevronDown
            aria-hidden='true'
            size={14}
            className='shrink-0 text-[var(--editor-list-label)]'
          />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content className='w-72 max-w-[calc(100vw-24px)]'>
          <p className={MENU_LABEL_CLASS_NAME}>Switch team</p>
          <ContextMenu.Item
            onSelect={selection.selectPersonalSpace}
            disabled={blocked}
            icon={<Folder strokeWidth={1.5} />}
            shortcut={!selectedTeamId ? <Check size={14} /> : undefined}
          >
            {!selectedTeamId ? 'Personal (current)' : 'Personal'}
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <p className={MENU_LABEL_CLASS_NAME}>
            {shared ? 'Your teams' : hosted ? 'Connected projects' : 'Teams'}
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
            <p className={MENU_NOTE_CLASS_NAME}>
              {shared
                ? 'Create a team to bring your projects and people together.'
                : 'No local projects yet.'}
            </p>
          ) : null}
          <ContextMenu.Separator />
          <ContextMenu.Item
            icon={<Plus strokeWidth={1.5} />}
            onSelect={() =>
              canCreateTeam ? setCreating(true) : setUnavailable(true)
            }
          >
            Create team
          </ContextMenu.Item>
          {!canCreateTeam ? (
            <p className={MENU_NOTE_CLASS_NAME}>
              Team sharing is not enabled for this workspace.
            </p>
          ) : null}
        </ContextMenu.Content>
      </ContextMenu>
      {selection.isSelecting ? (
        <SidebarNotice role='status'>Opening file…</SidebarNotice>
      ) : null}
      {selection.isError ? (
        <SidebarNotice role='alert'>
          Workspaces could not load.{' '}
          <button type='button' className='underline' onClick={selection.retry}>
            Try again
          </button>
        </SidebarNotice>
      ) : null}
      {selection.selectionError ? (
        <SidebarNotice role='alert'>
          Could not open that workspace. Try again.
        </SidebarNotice>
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
