import { useState, type FormEvent } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import { useAuthDraft } from '../core/authDraft';
import { useAuthActions } from '../mutations/useAuthActions';
import { MIN_PASSWORD_LENGTH, type AuthErrorView } from '../core/authErrors';
import {
  AuthAlert,
  AuthAltLink,
  AuthField,
  AuthForm,
  AuthPrimaryButton,
  AuthScreenFrame,
} from '../components/AuthScreenFrame';

/**
 * The page the reset mail links to. Like confirmation, it spends the token only on submit, never
 * on arrival, so a link scanner cannot use it up. A reset does not sign anyone in. It hands the
 * visitor to sign-in with the password they just chose, and says so there. The token does not
 * say which address it is for, so the description cannot name it.
 */
export function ResetPasswordScreen({
  token,
}: {
  readonly token: string | null;
}) {
  const { navigate } = useNavigation();
  const { resetPassword } = useAuthActions();
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AuthErrorView | null>(null);
  const { change } = useAuthDraft();
  const [mismatch, setMismatch] = useState(false);

  const requestNewLink = () => navigate({ screen: 'forgot-password' });
  const backToSignIn = (
    <AuthAltLink
      text='Back to'
      action='Log in'
      onClick={() => navigate({ screen: 'sign-in' })}
    />
  );

  if (token === null) {
    return (
      <AuthScreenFrame title='Incomplete link'>
        <AuthAlert>This link is incomplete. Request a new one.</AuthAlert>
        <AuthPrimaryButton type='button' onClick={requestNewLink}>
          Request a new link
        </AuthPrimaryButton>
        {backToSignIn}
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
    const result = await resetPassword({ token, newPassword: password });
    setPending(false);
    if (result.ok) {
      // The one typed at sign-in, if any, is the password this just replaced.
      change({ password: undefined });
      navigate({ screen: 'sign-in', notice: 'password-changed' });
      return;
    }
    setError(result.error);
  };

  return (
    <AuthScreenFrame
      title='Reset your password'
      description='Choose a new password for your account.'
    >
      <AuthForm label='Reset password' onSubmit={handleSubmit}>
        <AuthField
          label='New password'
          placeholder='New password'
          type='password'
          autoComplete='new-password'
          minLength={MIN_PASSWORD_LENGTH}
          value={password}
          onChange={setPassword}
          disabled={pending}
        />
        <AuthField
          label='Repeat new password'
          placeholder='Repeat new password'
          type='password'
          autoComplete='new-password'
          minLength={MIN_PASSWORD_LENGTH}
          value={repeated}
          onChange={setRepeated}
          disabled={pending}
        />
        {mismatch ? (
          <AuthAlert>The two passwords do not match.</AuthAlert>
        ) : null}
        {error ? <AuthAlert>{error.message}</AuthAlert> : null}
        <AuthPrimaryButton disabled={pending}>
          {pending ? 'Resetting…' : 'Reset password'}
        </AuthPrimaryButton>
      </AuthForm>
      {error?.kind === 'link-invalid' ? (
        <AuthAltLink
          text='Link expired?'
          action='Request a new link'
          onClick={requestNewLink}
        />
      ) : (
        backToSignIn
      )}
    </AuthScreenFrame>
  );
}
