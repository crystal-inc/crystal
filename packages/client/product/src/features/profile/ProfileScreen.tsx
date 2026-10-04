import { useState } from 'react';
import type { Profile, ProfileUpdate } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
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
        <p role='status' className='text-label text-foreground-muted'>
          Loading profile…
        </p>
      ) : null}
      {error ? (
        <div className='flex items-center gap-3'>
          <p role='alert' className='text-label text-foreground-muted'>
            Couldn&apos;t load your profile.
          </p>
          <Button type='button' onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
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
        <p role='alert' className='text-label text-foreground-muted'>
          {avatar.state.error}
        </p>
      ) : null}
      {saved ? (
        <p
          role='status'
          className='text-right text-label text-foreground-muted'
        >
          Changes saved.
        </p>
      ) : null}
    </>
  );
}
