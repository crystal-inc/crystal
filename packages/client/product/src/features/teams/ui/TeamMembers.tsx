import { TEAM_MEMBER_SEARCH_MAX_LENGTH } from '@repo/api-contracts';
import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type {
  AccessLevel,
  ManagedTeamMember,
  TeamRole,
} from '@repo/api-contracts';
import type { TeamActions } from '../mutations/useTeamActions';
import type { useTeamMembers } from '../queries/useTeamMembers';

export function TeamMembers({
  query,
  actions,
}: {
  query: ReturnType<typeof useTeamMembers>;
  actions: TeamActions;
}) {
  const [confirmation, setConfirmation] = useState<{
    kind: 'remove' | 'block' | 'unblock';
    id: string;
    name: string;
  } | null>(null);
  return (
    <section aria-label='Team members' className='flex flex-col gap-4'>
      <label className='flex max-w-sm flex-col gap-1 text-label'>
        Search members
        <input
          maxLength={TEAM_MEMBER_SEARCH_MAX_LENGTH}
          type='search'
          value={query.search}
          onChange={(event) => query.setSearch(event.target.value)}
          className='h-9 rounded-lg bg-app-control px-3'
        />
      </label>
      <p className='text-label text-foreground-muted'>
        Owners and admins can edit all team projects and files, including
        private content. Members use their default content access on projects
        and files that inherit team access; separate grants can also allow
        editing. Personal Drafts stay private.
      </p>
      {query.isPending ? (
        <p role='status'>Loading members…</p>
      ) : query.isError ? (
        <p role='alert'>
          Members could not load.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </p>
      ) : (
        <>
          <ul className='flex flex-col divide-y divide-border'>
            {query.data.members.items.map((row) => (
              <MemberRow
                key={`${row.member.userId}:${row.member.role}:${row.member.contentAccess}:${row.commands.allowedRoles.join(',')}:${row.commands.canSetContentAccess}`}
                row={row}
                actions={actions}
                confirm={(kind) =>
                  setConfirmation({
                    kind,
                    id: row.member.userId,
                    name:
                      row.member.displayName ??
                      row.member.email ??
                      row.member.userId,
                  })
                }
              />
            ))}
          </ul>
          {query.data.members.items.length === 0 ? (
            <p className='text-label text-foreground-muted'>
              No members match this search.
            </p>
          ) : null}
          {query.hasPreviousMembers || query.data.members.next ? (
            <div className='flex gap-2'>
              <Button
                disabled={!query.hasPreviousMembers || query.isFetching}
                onClick={query.previousMembers}
              >
                Previous members
              </Button>
              <Button
                disabled={!query.data.members.next || query.isFetching}
                onClick={query.nextMembers}
              >
                Next members
              </Button>
            </div>
          ) : null}
          {query.data.blocked ? (
            <section
              aria-label='Blocked people'
              className='flex flex-col gap-3 border-t border-border pt-4'
            >
              <h2 className='text-label font-semibold'>Blocked people</h2>
              <p className='text-caption text-foreground-muted'>
                Unblocking allows new invitations and shared links. It does not
                restore membership or revoked grants.
              </p>
              {query.data.blocked.items.length === 0 ? (
                <p className='text-label text-foreground-muted'>
                  No blocked people on this page.
                </p>
              ) : (
                <ul>
                  {query.data.blocked.items.map((person) => (
                    <li
                      key={person.userId}
                      className='flex flex-wrap items-center justify-between gap-2 py-2 text-label'
                    >
                      <span>{person.displayName ?? person.userId}</span>
                      {person.canUnblock ? (
                        <Button
                          disabled={actions.isPending}
                          onClick={() =>
                            setConfirmation({
                              kind: 'unblock',
                              id: person.userId,
                              name: person.displayName ?? person.userId,
                            })
                          }
                        >
                          Unblock
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {query.hasPreviousBlocked || query.data.blocked.next ? (
                <div className='flex gap-2'>
                  <Button
                    disabled={!query.hasPreviousBlocked || query.isFetching}
                    onClick={query.previousBlocked}
                  >
                    Previous blocked people
                  </Button>
                  <Button
                    disabled={!query.data.blocked.next || query.isFetching}
                    onClick={query.nextBlocked}
                  >
                    Next blocked people
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      )}
      {confirmation ? (
        <Dialog
          open
          ariaLabel={`${confirmation.kind === 'remove' ? 'Remove member' : confirmation.kind === 'block' ? 'Block member' : 'Unblock person'}`}
          onClose={() => {
            actions.cancel();
            setConfirmation(null);
          }}
          className='w-[440px] max-w-[calc(100vw-32px)] p-5'
        >
          <h2 className='text-title font-medium'>
            {confirmation.kind === 'remove'
              ? 'Remove'
              : confirmation.kind === 'block'
                ? 'Block'
                : 'Unblock'}{' '}
            {confirmation.name}?
          </h2>
          <p className='my-4 text-label text-foreground-muted'>
            {confirmation.kind === 'remove'
              ? 'This removes membership and revokes direct grants in this team. Shared links and future invitations can still provide access.'
              : confirmation.kind === 'block'
                ? 'This removes membership and revokes direct grants. It also prevents access through shared links and new invitations until unblocked.'
                : 'This permits new invitations and shared links. Previous membership and grants stay revoked.'}
          </p>
          {actions.error ? <p role='alert'>{actions.error}</p> : null}
          <div className='mt-4 flex justify-end gap-2'>
            <Button
              onClick={() => {
                actions.cancel();
                setConfirmation(null);
              }}
            >
              Cancel
            </Button>
            <Button
              variant={
                confirmation.kind === 'unblock' ? 'primary' : 'destructive'
              }
              disabled={actions.isPending}
              onClick={() =>
                void actions[confirmation.kind](confirmation.id).then(
                  (result) => {
                    if (result) setConfirmation(null);
                  },
                )
              }
            >
              {actions.isPending ? 'Updating…' : `Confirm ${confirmation.kind}`}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}

function MemberRow({
  row,
  actions,
  confirm,
}: {
  row: ManagedTeamMember;
  actions: TeamActions;
  confirm(kind: 'remove' | 'block'): void;
}) {
  const { member, commands } = row;
  const [role, setRole] = useState<TeamRole>(member.role);
  const [contentAccess, setContentAccess] = useState<AccessLevel>(
    member.contentAccess,
  );
  const dirty = role !== member.role || contentAccess !== member.contentAccess;
  return (
    <li className='py-4'>
      <form
        aria-label={`Manage ${member.displayName ?? member.userId}`}
        className='flex flex-wrap items-end gap-3'
        onSubmit={(event) => {
          event.preventDefault();
          void actions.setMember({
            memberId: member.userId,
            role,
            contentAccess,
          });
        }}
      >
        <div className='min-w-40 flex-1'>
          <p className='text-label font-medium'>
            {member.displayName ?? member.email ?? member.userId}
          </p>
          {member.email ? (
            <p className='text-caption text-foreground-muted'>{member.email}</p>
          ) : null}
        </div>
        <label className='flex flex-col gap-1 text-caption'>
          Role
          {commands.allowedRoles.length > 1 ? (
            <select
              value={role}
              disabled={actions.isPending}
              onChange={(event) => setRole(event.target.value as TeamRole)}
              className='h-8 rounded-md bg-app-control px-2 text-label'
            >
              {commands.allowedRoles.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          ) : (
            <span className='py-1 text-label'>{member.role}</span>
          )}
        </label>
        <label className='flex flex-col gap-1 text-caption'>
          Default content access
          {commands.canSetContentAccess && role === 'member' ? (
            <select
              value={contentAccess}
              disabled={actions.isPending}
              onChange={(event) =>
                setContentAccess(event.target.value as AccessLevel)
              }
              className='h-8 rounded-md bg-app-control px-2 text-label'
            >
              <option value='view'>Can view</option>
              <option value='edit'>Can edit</option>
            </select>
          ) : (
            <span className='py-1 text-label'>
              {role === 'owner'
                ? 'Can edit (owner)'
                : role === 'admin'
                  ? 'Can edit (admin)'
                  : member.contentAccess === 'edit'
                    ? 'Can edit'
                    : 'Can view'}
            </span>
          )}
        </label>
        {(commands.canSetContentAccess && role === 'member') ||
        commands.allowedRoles.length > 1 ? (
          <Button type='submit' disabled={!dirty || actions.isPending}>
            Save member
          </Button>
        ) : null}
        {commands.canRemove ? (
          <Button
            disabled={actions.isPending}
            onClick={() => confirm('remove')}
          >
            Remove
          </Button>
        ) : null}
        {commands.canBlock ? (
          <Button disabled={actions.isPending} onClick={() => confirm('block')}>
            Block
          </Button>
        ) : null}
      </form>
    </li>
  );
}
