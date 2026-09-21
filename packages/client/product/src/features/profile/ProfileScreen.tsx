import { useState } from 'react';
import type { Profile, ProfileUpdate } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useNavigation } from '@/navigation/RouterProvider';
import { useProfile } from './queries/useProfile';
import { ProfileForm } from './ProfileForm';

/**
 * The signed-in account's own profile. It is only ever drawn inside the auth boundary, so it has
 * no signed-out state of its own to keep in step with the boundary's.
 *
 * The address is shown, not edited: changing the address an account signs in with is an identity
 * change with its own confirmation, and the contract does not accept it as a profile edit.
 */
export function ProfileScreen() {
  const { navigate } = useNavigation();
  const { profile, isLoading, error, save, isSaving } = useProfile();
  const [saved, setSaved] = useState(false);

  const handleSave = async (update: ProfileUpdate): Promise<Profile> => {
    setSaved(false);
    const stored = await save(update);
    setSaved(true);
    return stored;
  };

  return (
    <main
      aria-label='Profile'
      className='min-h-screen bg-bg flex justify-center px-6 py-12'
    >
      <section className='flex w-full max-w-md flex-col gap-4 rounded-2xl border border-border bg-surface p-8 shadow-lg'>
        <div className='flex items-center justify-between gap-2'>
          <h1 className='text-heading text-foreground'>Profile</h1>
          <Button
            type='button'
            variant='ghost'
            onClick={() => navigate({ screen: 'dashboard' })}
          >
            Back to dashboard
          </Button>
        </div>

        {isLoading ? <p role='status'>Loading profile…</p> : null}
        {error ? <p role='alert'>Couldn&apos;t load your profile.</p> : null}
        {profile ? (
          <>
            <p className='text-label text-foreground-muted'>{profile.email}</p>
            <ProfileForm
              // Remounts the draft from whatever the server stored, after a load or a save.
              key={JSON.stringify(profile)}
              profile={profile}
              onSave={handleSave}
              isSaving={isSaving}
            />
            {saved ? (
              <p role='status' className='text-label text-foreground-muted'>
                Changes saved.
              </p>
            ) : null}
          </>
        ) : null}
      </section>
    </main>
  );
}
