import { LoadingStatus } from '@/shared/components/LoadingStatus';
import { TEAM_MEMBER_SEARCH_MAX_LENGTH } from '@repo/api-contracts';
import { useState } from 'react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useTeamMembers } from '../queries/useTeamMembers';
import { useTeamActions } from '../mutations/useTeamActions';
import { FORM_FIELD_CLASS, FormField } from '@/shared/components/form/fields';

export function TransferTeamOwnershipDialog({
  teamId,
  onClose,
}: {
  teamId: string;
  onClose(): void;
}) {
  const members = useTeamMembers(teamId);
  const actions = useTeamActions(teamId);
  const [successor, setSuccessor] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const close = () => {
    actions.cancel();
    onClose();
  };
  return (
    <Dialog
      open
      onClose={close}
      ariaLabel='Transfer ownership'
      className='w-[480px] max-w-[calc(100vw-32px)] p-5'
    >
      <form
        className='flex flex-col gap-4'
        onSubmit={(event) => {
          event.preventDefault();
          if (successor)
            void actions.transferOwnership(successor.id).then((team) => {
              if (team) onClose();
            });
        }}
      >
        <h2 className='text-title font-medium'>Transfer ownership</h2>
        <p className='text-label text-foreground-muted'>
          Choose an active team member. They become an owner and your role
          changes to member. Your content access stays unchanged.
        </p>
        <FormField label='Find a successor'>
          <input
            className={FORM_FIELD_CLASS}
            maxLength={TEAM_MEMBER_SEARCH_MAX_LENGTH}
            value={members.search}
            onChange={(event) => members.setSearch(event.target.value)}
          />
        </FormField>
        {members.isPending ? (
          <LoadingStatus label='Loading eligible members' />
        ) : members.isError ? (
          <p role='alert'>
            Members could not load.{' '}
            <Button onClick={() => void members.refetch()}>Retry</Button>
          </p>
        ) : (
          <fieldset
            disabled={actions.isPending}
            className='flex max-h-64 flex-col gap-2 overflow-auto'
          >
            <legend className='text-label'>Successor</legend>
            {members.data?.members.items
              .filter((row) => row.commands.canTransferOwnership)
              .map(({ member }) => (
                <label
                  key={member.userId}
                  className='flex items-center gap-2 rounded-lg bg-app-control p-2 text-label'
                >
                  <input
                    type='radio'
                    name='successor'
                    checked={successor?.id === member.userId}
                    onChange={() =>
                      setSuccessor({
                        id: member.userId,
                        name:
                          member.displayName ?? member.email ?? member.userId,
                      })
                    }
                  />
                  {member.displayName ?? member.email ?? member.userId}
                </label>
              ))}
            {members.data?.members.items.every(
              (row) => !row.commands.canTransferOwnership,
            ) ? (
              <p className='text-label text-foreground-muted'>
                No eligible members on this page. Invite a member or search
                another page.
              </p>
            ) : null}
          </fieldset>
        )}
        <div className='flex gap-2'>
          <Button
            disabled={!members.hasPreviousMembers || members.isFetching}
            onClick={members.previousMembers}
          >
            Previous members
          </Button>
          <Button
            disabled={!members.data?.members.next || members.isFetching}
            onClick={members.nextMembers}
          >
            Next members
          </Button>
        </div>
        {successor ? (
          <p className='text-label'>Selected successor: {successor.name}</p>
        ) : null}
        {actions.error ? <p role='alert'>{actions.error}</p> : null}
        <div className='flex justify-end gap-2'>
          <Button onClick={close}>Cancel</Button>
          <Button
            type='submit'
            variant='primary'
            disabled={!successor || members.isError || members.isPending}
            busy={actions.isPending}
          >
            {actions.isPending ? 'Transferring…' : 'Confirm transfer'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
