import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useState } from 'react';
import { ChangeEmailDialog } from '@/features/auth/email-change/ChangeEmailDialog';
import { DeleteAccountDialog } from '@/features/auth/account-deletion/DeleteAccountDialog';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import { useProfileData } from '@/features/profile/queries/useProfile';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from './components/SettingsGroup';

export function AccountSettings() {
  const { data: profile, isLoading, error, refetch } = useProfileData();
  const [changingEmail, setChangingEmail] = useState(false);
  return (
    <>
      {isLoading ? (
        <InlineNotice appearance='plain' severity='info'>
          Loading account…
        </InlineNotice>
      ) : null}
      {error ? (
        <InlineNotice
          appearance='surface'
          severity='error'
          action={{ label: 'Try again', onClick: () => void refetch() }}
        >
          Couldn&apos;t load your account.
        </InlineNotice>
      ) : null}
      {profile ? (
        <SettingsSection title='Account'>
          <SettingsGroup>
            <SettingsRow label='Email' description={profile.email}>
              <button
                type='button'
                onClick={() => setChangingEmail(true)}
                className={SURFACE_BUTTON_CLASS}
                style={SURFACE_BUTTON_STYLE}
              >
                Change email
              </button>
            </SettingsRow>
          </SettingsGroup>
        </SettingsSection>
      ) : null}
      {changingEmail && profile ? (
        <ChangeEmailDialog
          currentEmail={profile.email}
          onClose={() => {
            setChangingEmail(false);
            void refetch();
          }}
        />
      ) : null}
    </>
  );
}

/** The last block of Settings: deleting the cloud account. */
export function AccountDangerZone() {
  const { data: profile, isLoading, error } = useProfileData();
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <SettingsSection title='Danger zone'>
        <SettingsGroup>
          <SettingsRow
            label='Delete account'
            description='Review and confirm deletion of your account.'
          >
            <button
              type='button'
              disabled={!profile || isLoading || !!error}
              onClick={() => setDeleting(true)}
              className={`${SURFACE_BUTTON_CLASS} !text-[var(--dashboard-danger)]`}
              style={SURFACE_BUTTON_STYLE}
            >
              Delete account
            </button>
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>
      {deleting ? (
        <DeleteAccountDialog onClose={() => setDeleting(false)} />
      ) : null}
    </>
  );
}
