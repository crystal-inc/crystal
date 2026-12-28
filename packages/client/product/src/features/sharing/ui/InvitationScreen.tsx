import { StatusScreenFrame } from '@/shared/app-shell/layouts/StatusScreenFrame';
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { Button } from '@repo/ui-kit/buttons/Button';
import { type useInvitationLanding } from '../queries/useInvitationLanding';

/** Presentation for the existing authenticated, sanitized-token landing. */
export function InvitationScreen({
  state,
  onBack,
}: {
  state: ReturnType<typeof useInvitationLanding>;
  onBack(): void;
}) {
  const { inspection, acceptance, accept, unavailable } = state;
  const teamRole = inspection.data?.teamRole ?? 'member';
  const administratorInvitation =
    inspection.data?.resource.kind === 'team' && teamRole !== 'member';
  return (
    <StatusScreenFrame onBack={onBack}>
      <main
        className='flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-6 py-12'
        aria-label='Invitation'
      >
        <AccountMenu />
        <h1 className='text-title font-semibold'>You’re invited</h1>
        {unavailable ? (
          <p role='alert'>
            This invitation is unavailable. Sign in and open the complete link
            from your email.
          </p>
        ) : inspection.isPending ? (
          <p role='status'>Checking your invitation…</p>
        ) : inspection.isError ? (
          <>
            <p role='alert'>
              This invitation is unavailable for this account. Check that you
              signed in with the invited, verified email address. It may also
              have expired or been canceled.
            </p>
            <Button onClick={() => void inspection.refetch()}>Try again</Button>
          </>
        ) : (
          <>
            <p className='max-w-md text-center text-label'>
              Invitation for {inspection.data.email} to{' '}
              {inspection.data.resource.kind === 'team'
                ? 'join a team'
                : `access a ${inspection.data.resource.kind === 'workspace' ? 'file' : 'project'}`}{' '}
              with {administratorInvitation ? 'edit' : inspection.data.level}{' '}
              access.
            </p>
            <p className='max-w-md text-center text-caption text-foreground-muted'>
              {inspection.data.resource.kind === 'team'
                ? `Team role: ${teamRole}. ${administratorInvitation ? 'Owners and admins can edit all team projects and files.' : 'Default content access applies to projects and files that inherit team access.'}`
                : 'Accepting shares only this resource. It does not add you to the team or its member directory.'}
            </p>
            {inspection.data.status === 'pending' ||
            inspection.data.status === 'accepted' ? (
              <Button
                variant='primary'
                disabled={inspection.isFetching}
                busy={acceptance.isPending}
                onClick={accept}
              >
                {acceptance.isPending
                  ? 'Accepting…'
                  : inspection.data.status === 'accepted'
                    ? 'Open resource'
                    : 'Accept invitation'}
              </Button>
            ) : (
              <p role='alert'>
                This invitation has {inspection.data.status}. Ask the sender for
                a new invitation.
              </p>
            )}
            {acceptance.isError ? (
              <>
                <p role='alert'>
                  The invitation could not be accepted. Your account or access
                  may have changed.
                </p>
                <Button onClick={() => void inspection.refetch()}>
                  Check invitation again
                </Button>
              </>
            ) : null}
          </>
        )}
      </main>
    </StatusScreenFrame>
  );
}
