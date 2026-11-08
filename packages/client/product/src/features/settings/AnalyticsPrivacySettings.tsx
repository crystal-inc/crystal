import { useSyncExternalStore } from 'react';
import {
  privacySettings,
  sharingChoices,
  type PrivacyChoices,
} from '@/features/analytics-privacy/analyticsPrivacy';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from './components/SettingsGroup';
import { SettingsSwitch } from './components/SettingsSwitch';

/** Whether the account shares, read as the one switch shows it. */
export function isSharing(choices: PrivacyChoices): boolean {
  return choices.product && choices.replay && choices.diagnostics;
}

export function AnalyticsPrivacySettings() {
  const state = useSyncExternalStore(
    privacySettings.subscribe,
    privacySettings.getSnapshot,
    privacySettings.getSnapshot,
  );
  const disabled =
    !state.accountId || (state.busy && !state.collectionAuthority);
  const removal = state.requests.at(-1);
  return (
    <div aria-label='Analytics privacy' role='region'>
      <SettingsSection title='Privacy'>
        <SettingsGroup>
          <SettingsRow
            label='Share usage data'
            description='Send usage data and error reports to help improve Crystal.'
          >
            <SettingsSwitch
              label='Share usage data'
              checked={isSharing(state.choices)}
              disabled={disabled}
              onChange={(share) =>
                void privacySettings.update(sharingChoices(share))
              }
            />
          </SettingsRow>
          <SettingsRow
            label='Delete shared data'
            description={
              removal
                ? removal.status === 'completed'
                  ? 'Your shared data was deleted.'
                  : 'Deletion requested. It can take a few days to finish.'
                : 'Remove the usage data this account has already sent.'
            }
          >
            <button
              type='button'
              disabled={disabled}
              onClick={() => void privacySettings.erase()}
              className={SURFACE_BUTTON_CLASS}
              style={SURFACE_BUTTON_STYLE}
            >
              Delete data
            </button>
          </SettingsRow>
        </SettingsGroup>
        {state.error || state.erasureError ? (
          <p
            role='alert'
            className='px-0.5 text-[12px] leading-4 text-[var(--dashboard-danger)]'
          >
            {state.error ?? state.erasureError}
          </p>
        ) : null}
      </SettingsSection>
    </div>
  );
}
