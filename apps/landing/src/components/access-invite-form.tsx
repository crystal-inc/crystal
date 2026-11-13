'use client';

import { useMountEffect } from '@repo/shared/react';
import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import {
  inviteErrorCode,
  inviteTokenPattern,
  isInviteAcceptance,
  isInviteReservation,
} from '../lib/access-invite';
import styles from './waitlist-screen.module.css';

type Reservation =
  | { phase: 'loading' | 'unavailable' | 'retry' }
  | { phase: 'reserved'; expiresAt: number; minutes: number };

type Submission =
  | { phase: 'idle' | 'submitting' | 'accepted' }
  | { phase: 'invalid' | 'retry'; message: string };

const RETRY_MESSAGE = 'Please try again in a moment.';

function subscribeToInviteLink(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

function readInviteLink() {
  return window.location.hash.slice(1);
}

async function postInvite(
  operation: 'reserve' | 'redeem',
  body: { token: string; email?: string },
) {
  try {
    const response = await fetch(`/api/access-invites/${operation}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const value: unknown = await response.json();
    return { ok: response.ok, value };
  } catch {
    return { ok: false, value: null };
  }
}

function ReservationForm({ token }: { token: string }) {
  const [reservation, setReservation] = useState<Reservation>({
    phase: 'loading',
  });
  const [submission, setSubmission] = useState<Submission>({ phase: 'idle' });
  const reservePending = useRef(false);
  const redeemPending = useRef(false);
  const expiry = useRef<number | null>(null);

  function syncExpiry() {
    if (expiry.current === null) return;
    const remaining = expiry.current - Date.now();
    if (remaining <= 0) {
      // The server can still confirm a submission sent before the deadline.
      if (!redeemPending.current) setReservation({ phase: 'unavailable' });
      return;
    }
    const minutes = Math.ceil(remaining / 60_000);
    setReservation((current) =>
      current.phase === 'reserved' && current.minutes !== minutes
        ? { ...current, minutes }
        : current,
    );
  }

  async function reserve() {
    if (document.visibilityState !== 'visible' || reservePending.current)
      return;
    reservePending.current = true;
    setReservation({ phase: 'loading' });
    const { ok, value } = await postInvite('reserve', { token });
    if (ok && isInviteReservation(value)) {
      const expiresAt = Date.parse(value.expiresAt);
      const minutes = Math.ceil((expiresAt - Date.now()) / 60_000);
      expiry.current = expiresAt;
      setReservation(
        minutes > 0
          ? { phase: 'reserved', expiresAt, minutes }
          : { phase: 'unavailable' },
      );
    } else {
      setReservation({
        phase:
          inviteErrorCode(value) === 'INVITE_UNAVAILABLE'
            ? 'unavailable'
            : 'retry',
      });
    }
    reservePending.current = false;
  }

  useMountEffect(() => {
    function reserveWhenVisible() {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', reserveWhenVisible);
      void reserve();
    }
    document.addEventListener('visibilitychange', reserveWhenVisible);
    document.addEventListener('visibilitychange', syncExpiry);
    const interval = window.setInterval(syncExpiry, 1000);
    reserveWhenVisible();
    return () => {
      document.removeEventListener('visibilitychange', reserveWhenVisible);
      document.removeEventListener('visibilitychange', syncExpiry);
      window.clearInterval(interval);
    };
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (redeemPending.current || reservation.phase !== 'reserved') return;
    if (Date.now() >= reservation.expiresAt) {
      setReservation({ phase: 'unavailable' });
      return;
    }
    const email = new FormData(event.currentTarget).get('email');
    if (typeof email !== 'string') return;

    redeemPending.current = true;
    setSubmission({ phase: 'submitting' });
    const { ok, value } = await postInvite('redeem', { token, email });
    redeemPending.current = false;
    if (ok && isInviteAcceptance(value)) {
      expiry.current = null;
      setSubmission({ phase: 'accepted' });
      return;
    }
    const code = inviteErrorCode(value);
    if (code === 'INVITE_UNAVAILABLE' || Date.now() >= reservation.expiresAt) {
      setReservation({ phase: 'unavailable' });
    } else if (code === 'INVALID_EMAIL') {
      setSubmission({
        phase: 'invalid',
        message: 'Enter a valid email address.',
      });
    } else {
      setSubmission({
        phase: 'retry',
        message: `We couldn’t submit your request. ${RETRY_MESSAGE}`,
      });
    }
  }

  if (submission.phase === 'accepted') {
    return (
      <InviteMessage title='Access granted.' focus>
        We’ll email the Crystal download link to the address you provided.
      </InviteMessage>
    );
  }
  if (reservation.phase === 'unavailable') return <UnavailableInvite />;
  if (reservation.phase === 'retry') {
    return (
      <InviteMessage
        title='Couldn’t open your invitation.'
        focus
        action={reserve}
      >
        {RETRY_MESSAGE}
      </InviteMessage>
    );
  }
  if (reservation.phase !== 'reserved') return <LoadingInvite />;

  const error =
    submission.phase === 'invalid' || submission.phase === 'retry'
      ? submission.message
      : undefined;
  const submitting = submission.phase === 'submitting';

  return (
    <div className={styles.formContent}>
      <h1 className={styles.title}>You’re invited to Crystal.</h1>
      <p className={styles.description}>
        Enter your email to get access and receive the Mac download link.
      </p>
      <form
        aria-busy={submitting}
        aria-label='Get access to Crystal'
        className={styles.form}
        onSubmit={submit}
      >
        <fieldset className={styles.fields} disabled={submitting}>
          <label className={styles.emailLabel} htmlFor='invite-email'>
            Email address
          </label>
          <input
            aria-describedby={error ? 'invite-error' : undefined}
            aria-invalid={submission.phase === 'invalid'}
            autoCapitalize='none'
            autoComplete='email'
            className={styles.email}
            id='invite-email'
            name='email'
            placeholder='Email address'
            required
            spellCheck={false}
            type='email'
          />
          {error ? (
            <p className={styles.error} id='invite-error' role='alert'>
              {error}
            </p>
          ) : null}
          <button className={styles.submit} type='submit'>
            {submitting ? 'Getting access…' : 'Get access'}
          </button>
        </fieldset>
      </form>
      <p className={styles.description}>
        {reservation.minutes} {reservation.minutes === 1 ? 'minute' : 'minutes'}{' '}
        remaining
      </p>
    </div>
  );
}

function InviteMessage({
  action,
  children,
  focus = false,
  title,
}: {
  action?: () => void;
  children: string;
  focus?: boolean;
  title: string;
}) {
  return (
    <div className={styles.formContent}>
      <h1
        className={styles.title}
        ref={
          focus
            ? (node) => {
                node?.focus();
              }
            : undefined
        }
        tabIndex={focus ? -1 : undefined}
      >
        {title}
      </h1>
      <p className={styles.description} role='status'>
        {children}
      </p>
      {action ? (
        <button className={styles.submit} onClick={action} type='button'>
          Try again
        </button>
      ) : null}
    </div>
  );
}

function LoadingInvite() {
  return (
    <InviteMessage title='Crystal invitation'>
      Opening your invitation…
    </InviteMessage>
  );
}

function UnavailableInvite() {
  return (
    <InviteMessage title='This invitation is unavailable.' focus>
      Ask the organizer for a new invitation.
    </InviteMessage>
  );
}

export function AccessInviteForm() {
  const token = useSyncExternalStore(
    subscribeToInviteLink,
    readInviteLink,
    () => null,
  );
  if (token === null) return <LoadingInvite />;
  if (!inviteTokenPattern.test(token)) return <UnavailableInvite />;
  return <ReservationForm key={token} token={token} />;
}
