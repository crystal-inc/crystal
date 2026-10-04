import { useState } from 'react';
import { ChangeEmailDialog } from '@/features/auth/email-change/ChangeEmailDialog';
import { DeleteAccountDialog } from '@/features/auth/account-deletion/DeleteAccountDialog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useProfileData } from '@/features/profile/queries/useProfile';
import { SettingsGroup, SettingsRow } from './components/SettingsGroup';

export function AccountSettings() {
  const { data: profile, isLoading, error, refetch } = useProfileData();
  const [changingEmail, setChangingEmail] = useState(false);
  const [deleting, setDeleting] = useState(false);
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
        <section
          className='flex flex-col gap-3'
          aria-labelledby='account-settings-heading'
        >
          <h2
            id='account-settings-heading'
            className='text-title font-medium text-foreground'
          >
            Account
          </h2>
          <SettingsGroup>
            <SettingsRow
              label='Email'
              description='Confirm a new address to change your login email.'
            >
              <span className='truncate text-title text-foreground-secondary'>
                {profile.email}
              </span>
              <Button type='button' onClick={() => setChangingEmail(true)}>
                Change email
              </Button>
            </SettingsRow>
          </SettingsGroup>
        </section>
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
            description='Confirm by email. Restore your account within 30 days, or explicitly choose earlier permanent deletion.'
          >
            <Button
              type='button'
              variant='ghost'
              disabled={!profile || isLoading || !!error}
              onClick={() => setDeleting(true)}
              className='text-danger'
            >
              Delete account
            </Button>
          </SettingsRow>
        </SettingsGroup>
      </section>
      {changingEmail && profile ? (
        <ChangeEmailDialog
          currentEmail={profile.email}
          onClose={() => {
            setChangingEmail(false);
            void refetch();
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteAccountDialog onClose={() => setDeleting(false)} />
      ) : null}
    </div>
  );
}
