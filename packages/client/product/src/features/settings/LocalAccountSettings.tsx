import { useState } from 'react';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { ChangeEmailDialog } from '@/features/auth/email-change/ChangeEmailDialog';
import { DeleteAccountDialog } from '@/features/auth/account-deletion/DeleteAccountDialog';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from './components/SettingsGroup';

/** Auth controls read the verified session, independently of the cloud profile service. */
export function LocalAccountSettings() {
  const session = useSession();
  const [changing, setChanging] = useState(false);
  if (session.status !== 'authenticated')
    return (
      <p className='text-[13px] text-[var(--dashboard-text-tertiary)]'>
        Sign in to manage your account.
      </p>
    );
  return (
    <>
      <SettingsSection title='Account'>
        <SettingsGroup>
          <SettingsRow label='Email' description={session.principal.email}>
            <button
              type='button'
              onClick={() => setChanging(true)}
              className={SURFACE_BUTTON_CLASS}
              style={SURFACE_BUTTON_STYLE}
            >
              Change email
            </button>
          </SettingsRow>
          <SettingsRow
            label='Storage'
            description='Your files are stored on this device.'
          >
            {null}
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>
      {changing ? (
        <ChangeEmailDialog
          currentEmail={session.principal.email}
          onClose={() => setChanging(false)}
        />
      ) : null}
    </>
  );
}

/** The last block of Settings: deleting the account, whose files stay on this device. */
export function LocalAccountDangerZone() {
  const session = useSession();
  const [deleting, setDeleting] = useState(false);
  if (session.status !== 'authenticated') return null;
  return (
    <>
      <SettingsSection title='Danger zone'>
        <SettingsGroup>
          <SettingsRow
            label='Delete account'
            description='Removes your account. Files on this device stay where they are.'
          >
            <button
              type='button'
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
