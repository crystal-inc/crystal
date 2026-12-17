/**
 * Client-side mapping from the server's auth error `code` (the `{ error: <code> }` body of every
 * refused `/auth/password/*` request) to what a screen shows.
 *
 * The codes are the server's own, from `apps/server/src/features/auth/domain/auth.errors.ts`.
 * Every code not listed here, including the transport codes `passwordAuthApi` mints, gets the
 * general message: a screen that shows "something went wrong" for a code it does not know is
 * honest, one that guesses at a meaning is not.
 *
 * Two rules the server already keeps, mirrored here rather than created:
 *
 *  - A wrong password and an address with no account are ONE code, `AUTH_INVALID_CREDENTIALS`,
 *    and must stay one message. Telling them apart turns the sign-in form into an oracle for who
 *    has an account here.
 *  - `register`, `forgot` and `resend-verification` answer the same whether or not the address
 *    has an account, so this map is never asked about an unknown address on those paths. The
 *    only errors they return describe the INPUT (`AUTH_EMAIL_INVALID`,
 *    `AUTH_DISPLAY_NAME_INVALID`), which the sender already knows.
 */

/**
 * Mirrors the server's default `AUTH_PASSWORD_MIN_LENGTH`.
 *
 * The server is the authority. It rejects a short password whatever this says, so the two
 * drifting apart costs a misleading hint, never a weakened rule. It is duplicated rather than
 * shared because the server lives in a separate private repository.
 */
export const MIN_PASSWORD_LENGTH = 12;

export type AuthErrorKind =
  | 'invalid-credentials'
  | 'email-not-verified'
  | 'too-many-attempts'
  | 'password-length'
  | 'email-invalid'
  | 'display-name-invalid'
  | 'link-invalid'
  | 'request-forbidden'
  | 'provider-abandoned'
  | 'reauth-required'
  | 'email-unchanged'
  | 'email-unavailable'
  | 'email-change-cooldown'
  | 'email-delivery-failed'
  | 'unknown';

export interface AuthErrorView {
  readonly kind: AuthErrorKind;
  readonly message: string;
  /** Whether a fresh confirmation link is what would actually help the reader. */
  readonly canResendVerification: boolean;
}

const view = (
  kind: AuthErrorKind,
  message: string,
  canResendVerification = false,
): AuthErrorView => Object.freeze({ kind, message, canResendVerification });

const UNKNOWN = view('unknown', 'Something went wrong. Try again.');

const VIEWS: Readonly<Record<string, AuthErrorView>> = Object.freeze({
  AUTH_INVALID_CREDENTIALS: view(
    'invalid-credentials',
    'That email and password do not match an account.',
  ),
  // Only sent once the password has matched, so naming the real reason tells a stranger nothing.
  AUTH_EMAIL_NOT_VERIFIED: view(
    'email-not-verified',
    'Confirm your email address to sign in.',
    true,
  ),
  AUTH_TOO_MANY_ATTEMPTS: view(
    'too-many-attempts',
    'Too many attempts. Wait a few minutes and try again.',
  ),
  AUTH_PASSWORD_TOO_SHORT: view(
    'password-length',
    `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
  ),
  AUTH_EMAIL_INVALID: view('email-invalid', 'Enter a valid email address.'),
  // Minted by the client, not the server: the browser never brought a sign-in back; the user
  // closed it, or took longer than the attempt is held open.
  AUTH_PROVIDER_SIGN_IN_ABANDONED: view(
    'provider-abandoned',
    'Sign-in was not finished in the browser. Try again.',
  ),
  // Its own message: telling someone their EMAIL is wrong when it is their NAME sends them to fix
  // the field that was fine.
  AUTH_DISPLAY_NAME_INVALID: view(
    'display-name-invalid',
    'That name is too long.',
  ),
  // Unknown, expired and already-used are one code on the server, and one message here.
  AUTH_EMAIL_LINK_INVALID: view(
    'link-invalid',
    'That link has expired or was already used. Request a new one.',
    true,
  ),
  // The origin check refused the page itself. Nothing the reader typed can fix it.
  AUTH_REQUEST_FORBIDDEN: view(
    'request-forbidden',
    'This page is not allowed to sign in here. Open Crystal from its usual address.',
  ),
  // The email change path (`/account/email-change/request`).
  AUTH_REAUTH_REQUIRED: view(
    'reauth-required',
    'Check your current password and try again.',
  ),
  AUTH_EMAIL_UNCHANGED: view(
    'email-unchanged',
    'Enter a different email address.',
  ),
  AUTH_EMAIL_UNAVAILABLE: view(
    'email-unavailable',
    'This email address is unavailable. Choose another address.',
  ),
  AUTH_EMAIL_CHANGE_COOLDOWN: view(
    'email-change-cooldown',
    'Please wait before requesting another email change.',
  ),
  AUTH_EMAIL_DELIVERY_FAILED: view(
    'email-delivery-failed',
    'Could not send the confirmation. Please wait a minute and try again.',
  ),
});

export function mapAuthError(code: string | null | undefined): AuthErrorView {
  return (
    (code && Object.hasOwn(VIEWS, code) ? VIEWS[code] : undefined) ?? UNKNOWN
  );
}
