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
 * The page the reset mail links to. Like confirmation, it spends the token only on submit, never
 * on arrival, so a link scanner cannot use it up. A reset does not sign anyone in — it hands the
 * visitor to sign-in with the password they just chose, and says so there.
 */
export function ResetPasswordScreen({
  token,
}: {
  readonly token: string | null;
}) {
  const { navigate } = useNavigation();
  const { resetPassword } = useAuthActions();
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AuthErrorView | null>(null);

  const requestNewLink = (
    <Button
      type='button'
      variant={token === null ? 'primary' : 'ghost'}
      onClick={() => navigate({ screen: 'forgot-password' })}
    >
      Request a new link
    </Button>
  );

  if (token === null) {
    return (
      <AuthScreenFrame title='Incomplete link'>
        <AuthAlert>This link is incomplete. Request a new one.</AuthAlert>
        {requestNewLink}
      </AuthScreenFrame>
    );
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    const result = await resetPassword({ token, newPassword: password });
    setPending(false);
    if (result.ok) {
      navigate({ screen: 'sign-in', notice: 'password-changed' });
      return;
    }
    setError(result.error);
  };

  return (
    <AuthScreenFrame title='Reset your password'>
      <form
        onSubmit={handleSubmit}
        aria-label='Reset password'
        className='flex flex-col gap-3'
      >
        <AuthTextField
          label='New password'
          type='password'
          autoComplete='new-password'
          minLength={MIN_PASSWORD_LENGTH}
          value={password}
          onChange={setPassword}
          disabled={pending}
        />
        {error ? <AuthAlert>{error.message}</AuthAlert> : null}
        <Button type='submit' variant='primary' disabled={pending}>
          {pending ? 'Resetting…' : 'Reset password'}
        </Button>
      </form>
      {error?.kind === 'link-invalid' ? requestNewLink : null}
    </AuthScreenFrame>
  );
}
