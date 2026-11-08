import { Button } from '@repo/ui-kit/buttons/Button';
import { useState, useSyncExternalStore } from 'react';
import { env } from '@/env';
import { AnalyticsPrivacyChoiceRows } from '@/features/settings/AnalyticsPrivacySettings';
import { SettingsGroup } from '@/features/settings/components/SettingsGroup';
import { privacySettings, type PrivacyChoices } from './analyticsPrivacy';

/** A modeless invitation: the application stays mounted and usable while permission is unknown. */
export function AnalyticsPrivacyInvitation({
  accountId,
}: {
  accountId: string;
}) {
  const state = useSyncExternalStore(
    privacySettings.subscribe,
    privacySettings.getSnapshot,
    privacySettings.getSnapshot,
  );
  if (
    env.VITE_ANALYTICS_MODE !== 'remote' ||
    state.accountId !== accountId ||
    state.busy ||
    state.error ||
    !state.policy ||
    state.policy.accountId !== accountId ||
    state.policy.deviceGeneration !== 0 ||
    state.invitationDismissed
  )
    return null;
  return (
    <DeviceInvitation
      key={JSON.stringify([accountId, state.policy.deviceId])}
      accountId={accountId}
    />
  );
}
function DeviceInvitation({ accountId }: { accountId: string }) {
  const [choices, setChoices] = useState<PrivacyChoices>(() => ({
    product: false,
    categories: false,
    replay: false,
    diagnostics: false,
    rawMemory: false,
  }));
  const continueWith = (decision: PrivacyChoices) => {
    // Persist the local dismissal before a possibly offline account update. Neither
    // request completion nor an opt-in is a condition for continuing to create.
    if (!privacySettings.dismissInvitation(accountId)) return;
    // A new device already has server denial. An all-OFF decision must not
    // withdraw the account's existing grants on other devices.
    if (Object.values(decision).some(Boolean))
      void privacySettings.update(decision);
  };
  return (
    <section
      aria-label='Optional sharing invitation'
      className='fixed bottom-4 left-4 right-4 z-40 mx-auto max-h-[70dvh] max-w-[720px] overflow-y-auto rounded-[12px] border border-[var(--panel-border)] bg-app-surface p-4 text-foreground shadow-lg'
    >
      <h2 className='text-label font-medium'>
        Help improve Crystal (optional)
      </h2>
      <p className='mt-1 text-caption text-foreground-muted'>
        Optional sharing is off on this device. Continue without sharing keeps
        it off. Saving selected choices updates account-wide permission and this
        device; other devices may be affected. You can change this later in
        Settings.
      </p>
      <details className='mt-3'>
        <summary className='cursor-pointer text-caption font-medium'>
          Choose optional sharing
        </summary>
        <div className='mt-3'>
          <SettingsGroup>
            <AnalyticsPrivacyChoiceRows
              choices={choices}
              disabled={false}
              onChange={setChoices}
            />
          </SettingsGroup>
        </div>
        <Button onClick={() => continueWith(choices)} className='mt-3'>
          Save sharing choices
        </Button>
      </details>
      <Button
        onClick={() =>
          continueWith({
            product: false,
            categories: false,
            replay: false,
            diagnostics: false,
            rawMemory: false,
          })
        }
        className='mt-3'
      >
        Continue without sharing
      </Button>
    </section>
  );
}
