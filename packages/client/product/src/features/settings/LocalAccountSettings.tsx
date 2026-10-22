import { useState } from 'react';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { ChangeEmailDialog } from '@/features/auth/email-change/ChangeEmailDialog';
import { DeleteAccountDialog } from '@/features/auth/account-deletion/DeleteAccountDialog';
import { Button } from '@repo/ui-kit/buttons/Button';
/** Auth controls read the verified session, independently of the cloud profile service. */
export function LocalAccountSettings() {
  const session = useSession();
  const [changing, setChanging] = useState(false),
    [deleting, setDeleting] = useState(false);
  if (session.status !== 'authenticated')
    return <p>Sign in to manage your account.</p>;
  return (
    <section className='flex flex-col gap-3' aria-label='Account'>
      <p>{session.principal.email}</p>
      <Button onClick={() => setChanging(true)}>Change email</Button>
      <Button onClick={() => setDeleting(true)}>Delete account</Button>
      {changing ? (
        <ChangeEmailDialog
          currentEmail={session.principal.email}
          onClose={() => setChanging(false)}
        />
      ) : null}
      {deleting ? (
        <DeleteAccountDialog onClose={() => setDeleting(false)} />
      ) : null}
    </section>
  );
}
