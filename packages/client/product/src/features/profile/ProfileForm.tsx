import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useId, useState, type FormEvent } from 'react';
import {
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  type Profile,
  type ProfileUpdate,
} from '@repo/api-contracts';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from '@/features/settings/components/SettingsGroup';
import {
  SURFACE_BUTTON_CLASS,
  SURFACE_BUTTON_STYLE,
} from '@/shared/app-shell/controls/surfaceButton';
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
    <form onSubmit={handleSubmit} aria-label='Edit profile'>
      <SettingsSection title='Profile'>
        <SettingsGroup>
          <SettingsRow label='Profile picture'>
            <Avatar profile={profile} size={40} />
            <button
              type='button'
              disabled={isChoosingPhoto || !onChangePhoto}
              onClick={onChangePhoto}
              className={SURFACE_BUTTON_CLASS}
              style={SURFACE_BUTTON_STYLE}
            >
              Change photo
            </button>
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
              className='h-8 w-[260px] max-w-full rounded-[8px] bg-[var(--dashboard-field)] px-3 text-[13px] leading-5 text-[var(--dashboard-text)] outline-none transition-shadow placeholder:text-[var(--dashboard-text-tertiary)] focus:ring-2 focus:ring-[var(--dashboard-text)]/20 disabled:opacity-50'
            />
            <button
              type='submit'
              disabled={isSaving || !dirty}
              className='flex h-8 shrink-0 items-center rounded-[8px] bg-[var(--dashboard-inverse)] px-3 text-[13px] font-medium leading-5 text-[var(--dashboard-on-inverse)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:opacity-40'
            >
              {isSaving ? 'Saving…' : 'Save changes'}
            </button>
          </SettingsRow>
        </SettingsGroup>
        {saveError ? (
          <InlineNotice appearance='surface' severity='error'>
            {saveError}
          </InlineNotice>
        ) : null}
      </SettingsSection>
    </form>
  );
}
