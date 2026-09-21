import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthActions } from '../core/hooks/useAuthActions';
import { MIN_PASSWORD_LENGTH, type AuthErrorView } from '../core/authErrors';
import {
  AuthAlert,
  AuthScreenFrame,
  AuthTextField,
} from '../components/AuthScreenFrame';

/**
 * The page the confirmation mail links to: the owner of the mailbox chooses the account's
 * password here, and doing so signs them in.
 *
 * NOTHING happens on arrival. The token is spent only by the button, never by opening the page,
 * because mail providers and link scanners fetch links they find — a page that confirmed on load
 * would let a scanner use up the link before its owner ever saw it.
 *
 * Success needs no step of its own: `confirm` reads the new session through the one bootstrap
 * path, and that session is what switches the product in.
 */
export function ConfirmScreen({ token }: { readonly token: string | null }) {
  const { navigate } = useNavigation();
  const { confirm } = useAuthActions();
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AuthErrorView | null>(null);
  const [mismatch, setMismatch] = useState(false);

  if (token === null) {
    return (
      <AuthScreenFrame title='Incomplete link'>
        <AuthAlert>
          This link is incomplete. Open the whole link from the email, or ask
          for a new one.
        </AuthAlert>
        <Button
          type='button'
          variant='primary'
          onClick={() => navigate({ screen: 'check-inbox' })}
        >
          Send a new link
        </Button>
      </AuthScreenFrame>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    // Checked here rather than by the server, which only ever sees one of the two fields.
    if (password !== repeated) {
      setError(null);
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setPending(true);
    const result = await confirm({ token, password });
    setPending(false);
    setError(result.ok ? null : result.error);
  };

  return (
    <AuthScreenFrame title='Choose your password'>
      <form
        onSubmit={handleSubmit}
        aria-label='Choose your password'
        className='flex flex-col gap-3'
      >
        <AuthTextField
          label='Password'
          type='password'
          autoComplete='new-password'
          minLength={MIN_PASSWORD_LENGTH}
          value={password}
          onChange={setPassword}
          disabled={pending}
        />
        <AuthTextField
          label='Repeat password'
          type='password'
          autoComplete='new-password'
          minLength={MIN_PASSWORD_LENGTH}
          value={repeated}
          onChange={setRepeated}
          disabled={pending}
        />
        {mismatch ? <AuthAlert>The two passwords do not match.</AuthAlert> : null}
        {error ? <AuthAlert>{error.message}</AuthAlert> : null}
        <Button type='submit' variant='primary' disabled={pending}>
          {pending ? 'Setting password…' : 'Set password'}
        </Button>
      </form>
      {error?.kind === 'link-invalid' ? (
        <Button
          type='button'
          variant='ghost'
          onClick={() => navigate({ screen: 'check-inbox' })}
        >
          Send a new link
        </Button>
      ) : null}
    </AuthScreenFrame>
  );
}
