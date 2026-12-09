import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useState } from 'react';
import type { Profile, ProfileUpdate } from '@repo/api-contracts';
import { useProfile } from './queries/useProfile';
import { ProfileForm } from './ProfileForm';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { useAvatarUpload } from './avatar/mutations/useAvatarUpload';
import { AvatarPhotoEditor } from './avatar/AvatarPhotoEditor';

export function ProfileScreen() {
  const { profile, isLoading, error, save, isSaving, refetch } = useProfile();
  const [saved, setSaved] = useState(false);
  const session = useSession();
  const avatar = useAvatarUpload();
  const handleSave = async (update: ProfileUpdate): Promise<Profile> => {
    setSaved(false);
    const stored = await save(update);
    setSaved(true);
    return stored;
  };
  return (
    <>
      {isLoading ? (
        <InlineNotice appearance='plain' severity='info'>
          Loading profile…
        </InlineNotice>
      ) : null}
      {error ? (
        <InlineNotice
          appearance='surface'
          severity='error'
          action={{ label: 'Try again', onClick: () => void refetch() }}
        >
          Couldn&apos;t load your profile.
        </InlineNotice>
      ) : null}
      {profile ? (
        <ProfileForm
          key={
            session.status === 'authenticated'
              ? session.principal.userId
              : 'anonymous'
          }
          profile={profile}
          onSave={handleSave}
          isSaving={isSaving}
          onDraftChange={() => setSaved(false)}
          onChangePhoto={() => void avatar.changePhoto()}
          isChoosingPhoto={avatar.state.stage !== 'idle'}
        />
      ) : null}
      {'file' in avatar.state ? (
        <AvatarPhotoEditor
          key={avatar.state.generation}
          state={avatar.state}
          confirm={avatar.confirm}
          cancel={avatar.cancel}
        />
      ) : avatar.state.error ? (
        <InlineNotice appearance='surface' severity='error'>
          {avatar.state.error}
        </InlineNotice>
      ) : null}
      {saved ? (
        <InlineNotice appearance='plain' severity='info' className='text-right'>
          Changes saved.
        </InlineNotice>
      ) : null}
    </>
  );
}
