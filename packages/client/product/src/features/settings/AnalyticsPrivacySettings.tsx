import { useSyncExternalStore } from 'react';
import {
  privacySettings,
  type PrivacyChoices,
} from '@/features/analytics-privacy/analyticsPrivacy';
import { SettingsGroup, SettingsRow } from './components/SettingsGroup';

const PURPOSES: readonly {
  key: keyof PrivacyChoices;
  label: string;
  description: string;
}[] = [
  {
    key: 'product',
    label: 'Product analytics',
    description:
      'Share product actions and successful work to improve Crystal. Off until you choose to share.',
  },
  {
    key: 'categories',
    label: 'Agent activity categories',
    description:
      'Share short, general task and missing capability labels from your working agent. Requires product analytics. Never includes prompts or output; labels may still describe your activity.',
  },
  {
    key: 'replay',
    label: 'Session replay',
    description:
      'Share masked interface recordings. Independent of product analytics; text, inputs and canvas contents are excluded.',
  },
  {
    key: 'diagnostics',
    label: 'Error diagnostic delivery',
    description:
      'Send sanitized JavaScript errors. Essential local error handling is separate from product analytics.',
  },
  {
    key: 'rawMemory',
    label: 'Native crash memory reports',
    description:
      'Optional crash reports may contain memory and sensitive document data. Separate from sanitized errors; uploading also requires server permission.',
  },
];
export function AnalyticsPrivacyChoiceRows({
  choices,
  disabled,
  onChange,
}: {
  choices: PrivacyChoices;
  disabled: boolean;
  onChange(choices: PrivacyChoices): void;
}) {
  return (
    <>
      {PURPOSES.map((purpose) => (
        <SettingsRow
          key={purpose.key}
          label={purpose.label}
          description={purpose.description}
        >
          <input
            type='checkbox'
            aria-label={purpose.label}
            checked={choices[purpose.key]}
            disabled={disabled}
            onChange={(event) =>
              onChange({
                ...choices,
                [purpose.key]: event.target.checked,
              })
            }
          />
        </SettingsRow>
      ))}
    </>
  );
}
export function AnalyticsPrivacySettings() {
  const state = useSyncExternalStore(
    privacySettings.subscribe,
    privacySettings.getSnapshot,
    privacySettings.getSnapshot,
  );
  return (
    <section aria-label='Analytics privacy' className='flex flex-col gap-4'>
      <h2 className='text-label font-medium text-foreground'>Privacy</h2>
      <p className='text-caption text-foreground-muted'>
        Changing these choices updates account-wide sharing permission and this
        device. Turning sharing off also applies to other devices and clears
        pending data. Previously sent history requires a separate removal
        request.
      </p>
      {!state.accountId ? (
        <p className='text-caption text-foreground-muted'>
          Optional sharing is off. Sign in to manage account and device
          permission.
        </p>
      ) : null}
      <p aria-live='polite' className='text-caption text-foreground-muted'>
        {state.collectionStatus === 'cached'
          ? 'Saving previously approved data only on this device. Uploads are paused until online permission is verified.'
          : state.policy
            ? 'Sharing choices verified online.'
            : state.collectionStatus === 'expired'
              ? 'Offline sharing permission expired. New collection is paused.'
              : 'Optional collection is off until permission is available.'}
      </p>
      <SettingsGroup>
        <AnalyticsPrivacyChoiceRows
          choices={state.choices}
          disabled={
            !state.accountId || (state.busy && !state.collectionAuthority)
          }
          onChange={(choices) => void privacySettings.update(choices)}
        />
        <SettingsRow
          label='Remove analytics history'
          description='Request removal of stored analytics and supplier history. Collection stays off. Removal remains pending until confirmed; some diagnostic records may need operator review.'
        >
          <button
            type='button'
            disabled={
              !state.accountId || (state.busy && !state.collectionAuthority)
            }
            onClick={() => void privacySettings.erase()}
            className='rounded-md border border-[var(--panel-border)] px-3 py-2 text-caption'
          >
            Request history removal
          </button>
        </SettingsRow>
      </SettingsGroup>
      {state.error ? (
        <p role='alert' className='text-caption'>
          {state.error}
        </p>
      ) : null}
      {state.erasureError ? (
        <p role='alert' className='text-caption'>
          {state.erasureError}
        </p>
      ) : null}
      {state.requests.length ? (
        <div role='status' className='text-caption'>
          {state.requests.map((request) => (
            <p key={request.requestId}>
              {request.status === 'completed'
                ? 'Analytics history removal confirmed.'
                : request.status === 'needs_operator'
                  ? 'History removal needs operator review; removal is not yet confirmed.'
                  : 'History removal pending; removal is not yet confirmed.'}
            </p>
          ))}
          <button
            type='button'
            disabled={state.busy}
            onClick={() => void privacySettings.refresh()}
          >
            Refresh removal status
          </button>
        </div>
      ) : null}
    </section>
  );
}
