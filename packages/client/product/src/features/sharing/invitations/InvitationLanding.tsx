import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { useNavigation } from '@/navigation/RouterProvider';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useInvitationLanding } from '../core/hooks/useInvitationLanding';
export function InvitationLanding({ token }: { token: string | null }) {
  const { navigate } = useNavigation();
  const { inspection, acceptance, unavailable } = useInvitationLanding(token);
  return (
    <main
      className='flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-6'
      aria-label='Invitation'
    >
      <AccountMenu />
      <h1 className='text-title font-semibold'>You’re invited</h1>
      {unavailable ? (
        <p role='alert'>
          This invitation is unavailable. Open the complete link from your
          email.
        </p>
      ) : inspection.isPending ? (
        <p role='status'>Checking your invitation…</p>
      ) : inspection.isError ? (
        <>
          <p role='alert'>
            This invitation is unavailable for this account. Check that you
            signed in with the invited email address.
          </p>
          <Button onClick={() => void inspection.refetch()}>Try again</Button>
        </>
      ) : (
        <>
          <p className='text-label'>
            Invitation for {inspection.data.email} to{' '}
            {inspection.data.resource.kind === 'team'
              ? 'join a team'
              : `access a ${inspection.data.resource.kind}`}{' '}
            with {inspection.data.level} access.
          </p>
          {inspection.data.status === 'pending' ||
          inspection.data.status === 'accepted' ? (
            <Button
              disabled={acceptance.isPending}
              onClick={() => acceptance.mutate()}
            >
              {acceptance.isPending
                ? 'Accepting…'
                : inspection.data.status === 'accepted'
                  ? 'Open resource'
                  : 'Accept invitation'}
            </Button>
          ) : (
            <p role='alert'>This invitation has {inspection.data.status}.</p>
          )}
          {acceptance.isError ? (
            <p role='alert'>
              The invitation could not be accepted. Check your account and try
              again.
            </p>
          ) : null}
        </>
      )}
      <Button variant='ghost' onClick={() => navigate({ screen: 'dashboard' })}>
        Back to home
      </Button>
    </main>
  );
}
