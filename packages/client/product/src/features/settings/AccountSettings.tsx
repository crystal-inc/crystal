import { Button } from '@repo/ui-kit/buttons/Button';
import { useProfileData } from '@/features/profile/queries/useProfile';
import { SettingsGroup, SettingsRow } from './components/SettingsGroup';

export function AccountSettings() {
  const { data: profile, isLoading, error, refetch } = useProfileData();
  return (
    <div className='flex flex-col gap-10'>
      {isLoading ? (
        <p role='status' className='text-label text-foreground-muted'>
          Loading account…
        </p>
      ) : null}
      {error ? (
        <div className='flex items-center gap-3'>
          <p role='alert' className='text-label text-foreground-muted'>
            Couldn&apos;t load your account.
          </p>
          <Button type='button' onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : null}
      {profile ? (
        <SettingsGroup>
          <SettingsRow
            label='Email'
            description='Email changes are not available yet.'
          >
            <span className='truncate text-title text-foreground-secondary'>
              {profile.email}
            </span>
            <Button
              type='button'
              disabled
              title='Email changes are not available yet.'
            >
              Change email
            </Button>
          </SettingsRow>
        </SettingsGroup>
      ) : null}
      <section
        className='flex flex-col gap-3'
        aria-labelledby='delete-account-heading'
      >
        <h2
          id='delete-account-heading'
          className='text-title font-medium text-foreground'
        >
          Delete account
        </h2>
        <SettingsGroup>
          <SettingsRow
            label='Permanently delete your account'
            description='Account deletion is not available yet.'
          >
            <Button
              type='button'
              variant='ghost'
              disabled
              className='text-danger'
            >
              Delete account
            </Button>
          </SettingsRow>
        </SettingsGroup>
      </section>
    </div>
  );
}
