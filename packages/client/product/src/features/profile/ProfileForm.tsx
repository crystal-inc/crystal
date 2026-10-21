import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useId, useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  type Profile,
  type ProfileUpdate,
} from '@repo/api-contracts';
import {
  SettingsGroup,
  SettingsRow,
} from '@/features/settings/components/SettingsGroup';
import { profileSaveErrorMessage } from './core/profileErrors';
import { Avatar } from './avatar/Avatar';

export interface ProfileFormProps {
  readonly profile: Profile;
  readonly onSave: (update: ProfileUpdate) => Promise<Profile>;
  readonly isSaving: boolean;
  readonly onDraftChange: () => void;
  readonly onChangePhoto?: () => void;
  readonly isChoosingPhoto?: boolean;
}

export function ProfileForm({
  profile,
  onSave,
  isSaving,
  onDraftChange,
  onChangePhoto,
  isChoosingPhoto = false,
}: ProfileFormProps) {
  const nameId = useId();
  const [displayName, setDisplayName] = useState(profile.displayName ?? '');
  const [saveError, setSaveError] = useState<string | null>(null);
  const dirty = displayName !== (profile.displayName ?? '');
  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving || !dirty) return;
    setSaveError(null);
    try {
      await onSave({
        displayName: displayName.length > 0 ? displayName : null,
      });
    } catch (error) {
      setSaveError(profileSaveErrorMessage(error));
    }
  };
  return (
    <form
      onSubmit={handleSubmit}
      aria-label='Edit profile'
      className='flex flex-col gap-4'
    >
      <SettingsGroup>
        <SettingsRow label='Profile picture'>
          <Button
            type='button'
            disabled={isChoosingPhoto || !onChangePhoto}
            onClick={onChangePhoto}
          >
            Change photo
          </Button>
          <Avatar profile={profile} size={40} />
        </SettingsRow>
        <SettingsRow label={<label htmlFor={nameId}>Display name</label>}>
          <input
            id={nameId}
            type='text'
            maxLength={PROFILE_DISPLAY_NAME_MAX_LENGTH}
            autoComplete='name'
            value={displayName}
            onChange={(event) => {
              setDisplayName(event.target.value);
              onDraftChange();
            }}
            disabled={isSaving}
            className='h-9 w-[280px] max-w-full rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 py-2 text-label text-foreground outline-none transition-colors focus:border-foreground disabled:opacity-50'
          />
        </SettingsRow>
      </SettingsGroup>
      {saveError ? (
        <InlineNotice appearance='surface' severity='error'>{saveError}</InlineNotice>
      ) : null}
      <div className='flex justify-end'>
        <Button
          type='submit'
          variant='primary'
          disabled={isSaving || !dirty}
          className='dark:!bg-white dark:hover:!bg-white'
        >
          {isSaving ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}
