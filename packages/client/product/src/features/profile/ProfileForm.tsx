import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  type Profile,
  type ProfileUpdate,
} from '@repo/api-contracts';
import { profileSaveErrorMessage } from './core/profileErrors';

const FIELD_CLASSES =
  'rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 py-2 text-title text-foreground outline-none transition-colors focus:border-foreground disabled:opacity-50';

export interface ProfileFormProps {
  readonly profile: Profile;
  readonly onSave: (update: ProfileUpdate) => Promise<Profile>;
  readonly isSaving: boolean;
}

/**
 * Presentation over one loaded profile: a local draft seeded from it and a submit that hands the
 * draft to `onSave`. The parent remounts it with a key derived from the profile, so after a save
 * the draft re-seeds from what the SERVER stored — a locale typed `pl-pl` reads back `pl-PL` —
 * without an effect syncing props into state.
 *
 * The length limits mirror `ProfileUpdateSchema`. They are a courtesy, not the rule: the server
 * validates regardless, but without them an over-long field comes back as a failure the person
 * cannot place.
 */
export function ProfileForm({ profile, onSave, isSaving }: ProfileFormProps) {
  const [displayName, setDisplayName] = useState(profile.displayName ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [locale, setLocale] = useState(profile.locale);
  const [timezone, setTimezone] = useState(profile.timezone ?? '');
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setSaveError(null);
    try {
      // An emptied optional field is sent as `null`, which clears it; `locale` always holds one.
      await onSave({
        displayName: displayName.length > 0 ? displayName : null,
        bio: bio.length > 0 ? bio : null,
        locale,
        timezone: timezone.length > 0 ? timezone : null,
      });
    } catch (error) {
      setSaveError(profileSaveErrorMessage(error));
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      aria-label='Edit profile'
      className='flex flex-col gap-3'
    >
      <label className='flex flex-col gap-1 text-label text-foreground-muted'>
        <span>Display name</span>
        <input
          type='text'
          maxLength={PROFILE_DISPLAY_NAME_MAX_LENGTH}
          autoComplete='name'
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          disabled={isSaving}
          className={FIELD_CLASSES}
        />
      </label>
      <label className='flex flex-col gap-1 text-label text-foreground-muted'>
        <span>Bio</span>
        <textarea
          maxLength={2000}
          rows={3}
          value={bio}
          onChange={(event) => setBio(event.target.value)}
          disabled={isSaving}
          className={FIELD_CLASSES}
        />
      </label>
      <label className='flex flex-col gap-1 text-label text-foreground-muted'>
        <span>Locale</span>
        <input
          type='text'
          required
          minLength={2}
          maxLength={35}
          autoComplete='language'
          value={locale}
          onChange={(event) => setLocale(event.target.value)}
          disabled={isSaving}
          className={FIELD_CLASSES}
        />
      </label>
      <label className='flex flex-col gap-1 text-label text-foreground-muted'>
        <span>Timezone</span>
        <input
          type='text'
          maxLength={64}
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
          disabled={isSaving}
          className={FIELD_CLASSES}
        />
      </label>

      {saveError ? (
        <p role='alert' className='text-section-label text-foreground-muted'>
          {saveError}
        </p>
      ) : null}

      <Button type='submit' variant='primary' disabled={isSaving}>
        {isSaving ? 'Saving…' : 'Save changes'}
      </Button>
    </form>
  );
}
