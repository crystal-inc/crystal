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
import { SURFACE_BUTTON_CLASS } from '@/shared/app-shell/controls/surfaceButton';
import { DASHBOARD_BUTTON_SHAPE_CLASS } from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { cn } from '@repo/ui-kit/utils/cn';
import { profileSaveErrorMessage } from './core/profileErrors';
import { Avatar } from './avatar/Avatar';
import { FORM_FIELD_CLASS } from '@/shared/components/form/fields';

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
              className={cn(FORM_FIELD_CLASS, 'w-[260px] max-w-full')}
            />
            <Button
              type='submit'
              variant='primary'
              disabled={isSaving || !dirty}
              aria-busy={isSaving}
              className={DASHBOARD_BUTTON_SHAPE_CLASS}
            >
              {isSaving ? 'Saving…' : 'Save changes'}
            </Button>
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
