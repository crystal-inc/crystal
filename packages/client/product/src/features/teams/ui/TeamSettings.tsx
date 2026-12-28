import { useTeamAvatar } from '../queries/useTeamAvatar';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useState } from 'react';

import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import {
  type AvatarReference,
  type TeamSummary,
  RESOURCE_NAME_MAX_LENGTH,
  RESOURCE_DESCRIPTION_MAX_LENGTH,
} from '@repo/api-contracts';
import { type TeamId } from '@repo/workspace';

import { ImageCropDialog } from '@/shared/images/ImageCropDialog';
import { useImageSource } from '@/shared/images/useImageSource';
import { useTeamDetails, useTeams } from '../queries/useTeams';
import { useTeamMembers } from '../queries/useTeamMembers';
import { useTeamActions, type TeamActions } from '../mutations/useTeamActions';
import { TeamMembers } from './TeamMembers';
import { teamDisplayName } from './teamLabels';
import { TeamNavigation } from './TeamNavigation';
import { TeamInvitations } from './TeamInvitations';
import { TransferTeamOwnershipDialog } from './TransferTeamOwnershipDialog';
import {
  FORM_FIELD_CLASS,
  FORM_TEXT_AREA_CLASS,
  FormField,
} from '@/shared/components/form/fields';

/** Route identity, never the selected personal workspace preference, owns these settings. */
export function TeamSettings({
  teamId,
  section,
}: {
  teamId: TeamId;
  section: string;
}) {
  const { hosted } = useWorkspaceCatalog();
  return hosted?.version === 2 ? (
    <HostedTeamSettings
      key={`${hosted.scope.key}:${teamId}:${section}`}
      teamId={teamId}
      section={section}
    />
  ) : (
    <LocalTeamSettings teamId={teamId} />
  );
}

function LocalTeamSettings({ teamId }: { teamId: TeamId }) {
  const teams = useTeams();
  const team = teams.data?.find((candidate) => candidate.id === teamId);
  if (teams.isPending)
    return (
      <p role='status' className='p-6'>
        Loading team…
      </p>
    );
  if (teams.isError)
    return (
      <p role='alert' className='p-6'>
        Team could not load.{' '}
        <Button onClick={() => void teams.refetch()}>Retry</Button>
      </p>
    );
  if (!team)
    return (
      <p role='alert' className='p-6'>
        This team is unavailable to your account.
      </p>
    );
  return (
    <section aria-label='Team settings' className='flex flex-col gap-4 p-6'>
      <h1 className='text-title font-semibold'>
        {teamDisplayName(team)} settings
      </h1>
      <TeamNavigation teamId={teamId} section='general' local />
      <p className='text-label text-foreground-muted'>
        Team administration is available for hosted teams. Your local projects
        remain available.
      </p>
    </section>
  );
}

function HostedTeamSettings({
  teamId,
  section,
}: {
  teamId: TeamId;
  section: string;
}) {
  const details = useTeamDetails(teamId);
  const members = useTeamMembers(teamId);
  const actions = useTeamActions(teamId);
  const [transferOpen, setTransferOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  if (details.isPending)
    return (
      <p role='status' className='p-6'>
        Loading team…
      </p>
    );
  if (details.isError)
    return (
      <div role='alert' className='p-6'>
        This team could not load or is no longer available to your account.{' '}
        <Button onClick={() => void details.refetch()}>Retry</Button>
      </div>
    );
  const team = details.data;
  return (
    <section
      aria-label='Team settings'
      className='flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6'
    >
      <header>
        <p className='text-caption text-foreground-muted'>Team workspace</p>
        <h1 className='text-title font-semibold'>
          {teamDisplayName(team)} settings
        </h1>
        <p className='mt-1 text-label text-foreground-muted'>
          Your role: {team.role} ·{' '}
          {team.role === 'owner' || team.role === 'admin'
            ? 'Can edit all team content'
            : team.contentAccess === 'edit'
              ? 'Can edit'
              : 'Can view'}
        </p>
      </header>
      <TeamNavigation
        teamId={teamId}
        section={section}
        canManage={team.capabilities.canManageAccess}
      />
      <div className='w-full max-w-4xl'>
        {section === 'general' ? (
          <GeneralSettings
            key={`${team.name}:${team.description}`}
            team={team}
            actions={actions}
          />
        ) : section === 'members' ? (
          <TeamMembers query={members} actions={actions} />
        ) : section === 'invitations' ? (
          <TeamInvitations key={team.role} team={team} actions={actions} />
        ) : (
          <p role='alert'>This settings section does not exist.</p>
        )}
      </div>
      {actions.error ? (
        <p role='alert' className='text-label'>
          {actions.error}
        </p>
      ) : null}
      <section
        aria-label='Team membership'
        className='mt-2 flex w-full max-w-4xl flex-col gap-3 border-t border-border pt-4'
      >
        <h2 className='text-label font-semibold'>Your membership</h2>
        {members.isError ? (
          <p role='alert' className='text-label'>
            Membership requirements could not load.{' '}
            <Button onClick={() => void members.refetch()}>
              Retry membership
            </Button>
          </p>
        ) : members.isPending ? (
          <p role='status' className='text-label'>
            Checking membership requirements…
          </p>
        ) : !members.data.canLeave && team.role === 'owner' ? (
          <p className='text-label text-foreground-muted'>
            You are the last active owner. Transfer ownership to an active
            member before leaving.
          </p>
        ) : (
          <p className='text-label text-foreground-muted'>
            Leaving revokes your membership and direct grants in this team.
          </p>
        )}
        <div className='flex flex-wrap gap-2'>
          {team.role === 'owner' && team.capabilities.canTransfer ? (
            <Button
              disabled={actions.isPending}
              onClick={() => setTransferOpen(true)}
            >
              Transfer ownership
            </Button>
          ) : null}
          <Button
            disabled={
              actions.isPending ||
              !members.data?.canLeave ||
              members.isError ||
              members.isFetching
            }
            onClick={() => setLeaveOpen(true)}
          >
            Leave team
          </Button>
        </div>
      </section>
      {transferOpen ? (
        <TransferTeamOwnershipDialog
          teamId={teamId}
          onClose={() => setTransferOpen(false)}
        />
      ) : null}
      {leaveOpen ? (
        <Dialog
          open
          onClose={() => {
            actions.cancel();
            setLeaveOpen(false);
          }}
          ariaLabel='Leave team'
          className='w-[440px] max-w-[calc(100vw-32px)] p-5'
        >
          <h2 className='text-title font-medium'>Leave {team.name}?</h2>
          <p className='my-4 text-label text-foreground-muted'>
            Your direct grants in this team will be revoked. Your personal
            Drafts stay with you.
          </p>
          {actions.error ? <p role='alert'>{actions.error}</p> : null}
          <div className='flex justify-end gap-2'>
            <Button
              onClick={() => {
                actions.cancel();
                setLeaveOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              variant='destructive'
              disabled={
                actions.isPending ||
                !members.data?.canLeave ||
                members.isFetching
              }
              onClick={() => void actions.leave()}
            >
              Confirm leave
            </Button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}

function GeneralSettings({
  team,
  actions,
}: {
  team: TeamSummary;
  actions: TeamActions;
}) {
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description ?? '');
  const canManage = team.capabilities.canManageAccess;
  const avatar = actions.avatar;
  return (
    <form
      aria-label='Edit team'
      className='flex flex-col gap-4'
      onSubmit={(event) => {
        event.preventDefault();
        void actions.update({
          name: name.trim(),
          description: description || null,
        });
      }}
    >
      <div className='flex items-center gap-3'>
        {team.avatar ? (
          <TeamPhoto key={team.avatar.revision} avatar={team.avatar} />
        ) : (
          <div
            className='flex h-12 w-12 items-center justify-center rounded-lg bg-app-control text-title'
            aria-hidden
          >
            {team.name.slice(0, 1)}
          </div>
        )}
        <div>
          <p className='mb-1 text-label font-medium'>Team photo</p>
          {canManage ? (
            <Button
              disabled={avatar.state.stage !== 'idle'}
              onClick={() => void avatar.changePhoto()}
            >
              Change team photo
            </Button>
          ) : null}
        </div>
      </div>
      <FormField label='Team name' className='max-w-xl'>
        <input
          required
          maxLength={RESOURCE_NAME_MAX_LENGTH}
          disabled={!canManage || actions.isPending}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={FORM_FIELD_CLASS}
        />
      </FormField>
      <FormField label='Description' className='max-w-xl'>
        <textarea
          maxLength={RESOURCE_DESCRIPTION_MAX_LENGTH}
          rows={3}
          disabled={!canManage || actions.isPending}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          className={`${FORM_TEXT_AREA_CLASS} resize-y`}
        />
      </FormField>
      {canManage ? (
        <Button
          type='submit'
          variant='primary'
          className='self-start'
          busy={actions.isPending}
          disabled={
            !name.trim() ||
            (name === team.name && description === (team.description ?? ''))
          }
        >
          {actions.isPending ? 'Saving…' : 'Save changes'}
        </Button>
      ) : (
        <p className='text-label text-foreground-muted'>
          Only team administrators can change team details.
        </p>
      )}
      {avatar.state.error ? (
        <p role='alert' className='text-label'>
          {avatar.state.error}
        </p>
      ) : null}
      {'file' in avatar.state ? (
        <TeamPhotoEditor
          key={avatar.state.generation}
          state={avatar.state}
          confirm={avatar.confirm}
          cancel={avatar.cancel}
        />
      ) : null}
    </form>
  );
}
function TeamPhotoEditor({
  state,
  confirm,
  cancel,
}: {
  state: Extract<TeamActions['avatar']['state'], { file: File }>;
  confirm: TeamActions['avatar']['confirm'];
  cancel: TeamActions['avatar']['cancel'];
}) {
  const url = useImageSource(state.file);
  return url ? (
    <ImageCropDialog
      title='Change team photo'
      sourceUrl={url}
      onConfirm={(crop) => void confirm(crop)}
      onCancel={() => void cancel()}
      isSaving={!['cropping', 'error'].includes(state.stage)}
      locked={state.locked}
      canRetry={state.retryable}
      error={state.error}
    />
  ) : null;
}
function TeamPhotoImage({ src }: { src: string }) {
  return (
    <img
      src={src}
      alt='Team photo'
      className='h-12 w-12 rounded-lg object-cover'
    />
  );
}
function TeamPhotoBlob({ blob }: { blob: Blob }) {
  const url = useImageSource(blob);
  return url ? <TeamPhotoImage src={url} /> : null;
}
function TeamPhoto({ avatar }: { avatar: AvatarReference }) {
  const query = useTeamAvatar(avatar);
  return typeof query.data === 'string' ? (
    <TeamPhotoImage src={query.data} />
  ) : query.data ? (
    <TeamPhotoBlob key={query.dataUpdatedAt} blob={query.data} />
  ) : (
    <span className='text-caption text-foreground-muted'>
      {query.isError ? 'Photo unavailable' : 'Loading photo…'}
    </span>
  );
}
