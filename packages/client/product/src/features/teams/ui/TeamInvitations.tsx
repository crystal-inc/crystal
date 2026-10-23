import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { AccessLevel, TeamSummary } from '@repo/api-contracts';
import type { TeamActions } from '../mutations/useTeamActions';
import { useTeamInvitations } from '../queries/useTeamMembers';

export function TeamInvitations({
  team,
  actions,
}: {
  team: TeamSummary;
  actions: TeamActions;
}) {
  const query = useTeamInvitations(team.id, team.capabilities.canManageAccess);
  const [email, setEmail] = useState('');
  const [createdEmail, setCreatedEmail] = useState<string | null>(null);
  const [role, setRole] = useState<'member' | 'admin'>('member');
  const [contentAccess, setContentAccess] = useState<AccessLevel>('view');
  if (!team.capabilities.canManageAccess)
    return (
      <p className='text-label text-foreground-muted'>
        Only team administrators can manage invitations.
      </p>
    );
  return (
    <section aria-label='Team invitations' className='flex flex-col gap-5'>
      <div>
        <h2 className='text-title font-semibold'>Invite people to your team</h2>
        <p className='mt-1 text-label text-foreground-muted'>
          Choose who can join and what they can do with shared projects.
        </p>
      </div>
      {createdEmail ? (
        <p
          role='status'
          aria-label='Invitation result'
          className='rounded-lg bg-app-control px-4 py-3 text-label'
        >
          Invitation created for {createdEmail}.
        </p>
      ) : null}
      <form
        className='flex flex-wrap items-end gap-3'
        aria-label='Invite a team member'
        onSubmit={(event) => {
          event.preventDefault();
          void actions
            .invite({
              email: email.trim(),
              role,
              contentAccess: role === 'admin' ? 'edit' : contentAccess,
            })
            .then((result) => {
              if (result) {
                setEmail('');
                setCreatedEmail(result.email);
              }
            });
        }}
      >
        <label className='flex min-w-48 flex-1 flex-col gap-1 text-caption'>
          Email
          <input
            required
            type='email'
            value={email}
            disabled={actions.isPending}
            onChange={(event) => {
              setEmail(event.target.value);
              setCreatedEmail(null);
            }}
            className='h-9 rounded-lg bg-app-control px-3 text-label'
          />
        </label>
        {team.role === 'owner' ? (
          <label className='flex flex-col gap-1 text-caption'>
            Invitation role
            <select
              value={role}
              disabled={actions.isPending}
              onChange={(event) =>
                setRole(event.target.value === 'admin' ? 'admin' : 'member')
              }
              className='h-9 rounded-lg bg-app-control px-2 text-label'
            >
              <option value='member'>Member</option>
              <option value='admin'>Admin</option>
            </select>
          </label>
        ) : null}
        <label className='flex flex-col gap-1 text-caption'>
          Default content access
          {role === 'admin' ? (
            <span className='py-2 text-label'>Can edit all team content</span>
          ) : (
            <select
              value={contentAccess}
              disabled={actions.isPending}
              onChange={(event) =>
                setContentAccess(
                  event.target.value === 'edit' ? 'edit' : 'view',
                )
              }
              className='h-9 rounded-lg bg-app-control px-2 text-label'
            >
              <option value='view'>Can view</option>
              <option value='edit'>Can edit</option>
            </select>
          )}
        </label>
        <Button
          type='submit'
          variant='primary'
          disabled={actions.isPending || !email.trim()}
        >
          {actions.isPending ? 'Updating…' : 'Send invitation'}
        </Button>
      </form>
      <p className='text-label text-foreground-muted'>
        Recipients must sign in with the invited, verified email address.
        Resending replaces the previous invitation link and expiry.
      </p>
      {query.isPending ? (
        <p role='status'>Loading invitations…</p>
      ) : query.isError ? (
        <p role='alert'>
          Invitations could not load.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </p>
      ) : (
        <>
          {query.data.items.length === 0 ? (
            <p className='text-label text-foreground-muted'>
              No invitations yet.
            </p>
          ) : (
            <ul className='divide-y divide-border'>
              {query.data.items.map((invite) => (
                <li
                  key={invite.id}
                  className='flex flex-wrap items-center gap-3 py-3 text-label'
                >
                  <div className='min-w-48 flex-1'>
                    <p>{invite.email}</p>
                    <p className='text-caption text-foreground-muted'>
                      {invite.teamRole} ·{' '}
                      {invite.teamRole === 'admin' ||
                      invite.teamRole === 'owner'
                        ? 'edit'
                        : invite.level}{' '}
                      · {invite.status}
                    </p>
                    <p className='text-caption text-foreground-muted'>
                      Expires {new Date(invite.expiresAt).toLocaleString()}
                    </p>
                  </div>
                  {(team.role === 'owner' || invite.teamRole === 'member') &&
                  (invite.status === 'pending' ||
                    invite.status === 'expired') ? (
                    <Button
                      disabled={actions.isPending}
                      onClick={() => void actions.resendInvite(invite.id)}
                    >
                      Resend invitation
                    </Button>
                  ) : null}
                  {(team.role === 'owner' || invite.teamRole === 'member') &&
                  invite.status === 'pending' ? (
                    <Button
                      disabled={actions.isPending}
                      onClick={() => void actions.cancelInvite(invite.id)}
                    >
                      Cancel invitation
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {query.hasPrevious || query.data.next ? (
            <div className='flex gap-2'>
              <Button
                disabled={!query.hasPrevious || query.isFetching}
                onClick={query.previous}
              >
                Previous invitations
              </Button>
              <Button
                disabled={!query.data.next || query.isFetching}
                onClick={query.next}
              >
                Next invitations
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
