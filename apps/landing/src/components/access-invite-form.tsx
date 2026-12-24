'use client';

import { useMountEffect } from '@repo/shared/react';
import { useRef, useState, type FormEvent } from 'react';
import {
  inviteTokenPattern,
  isInviteAcceptance,
  isInviteReservation,
} from '../lib/access-invite';
import { postJson, responseErrorCode } from '../lib/post-json';
import { useCopy, useLocale } from '../i18n/locale-context';
import type { Locale } from '../i18n/locales';
import { useLocationHash } from './use-location-hash';
import { InviteConfirmation } from './invite-confirmation';
import styles from './landing-form-screen.module.css';

type Reservation =
  | { phase: 'loading' | 'unavailable' | 'retry' }
  | { phase: 'reserved'; expiresAt: number };

type Submission =
  | { phase: 'idle' | 'submitting' }
  | { phase: 'accepted'; email: string }
  | { phase: 'invalid' | 'retry'; message: string };

function postInvite(
  operation: 'reserve' | 'redeem',
  body: { token: string; email?: string; locale?: Locale },
) {
  return postJson(`/api/access-invites/${operation}`, body);
}

function ReservationForm({ token }: { token: string }) {
  const copy = useCopy().invite;
  const locale = useLocale();
  const [reservation, setReservation] = useState<Reservation>({
    phase: 'loading',
  });
  const [submission, setSubmission] = useState<Submission>({ phase: 'idle' });
  const reservePending = useRef(false);
  const redeemPending = useRef(false);
  const expiry = useRef<number | null>(null);

  function syncExpiry() {
    if (expiry.current === null) return;
    // The server can still confirm a submission sent before the deadline.
    if (Date.now() >= expiry.current && !redeemPending.current) {
      expiry.current = null;
      setReservation({ phase: 'unavailable' });
    }
  }

  async function reserve() {
    if (document.visibilityState !== 'visible' || reservePending.current)
      return;
    reservePending.current = true;
    setReservation({ phase: 'loading' });
    const { ok, value } = await postInvite('reserve', { token });
    if (ok && isInviteReservation(value)) {
      const expiresAt = Date.parse(value.expiresAt);
      if (expiresAt > Date.now()) {
        expiry.current = expiresAt;
        setReservation({ phase: 'reserved', expiresAt });
      } else {
        setReservation({ phase: 'unavailable' });
      }
    } else {
      setReservation({
        phase:
          responseErrorCode(value) === 'INVITE_UNAVAILABLE'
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
    const { ok, value } = await postInvite('redeem', {
      token,
      email,
      locale,
    });
    redeemPending.current = false;
    if (ok && isInviteAcceptance(value)) {
      expiry.current = null;
      setSubmission({ phase: 'accepted', email: email.trim() });
      return;
    }
    const code = responseErrorCode(value);
    if (code === 'INVITE_UNAVAILABLE' || Date.now() >= reservation.expiresAt) {
      setReservation({ phase: 'unavailable' });
    } else if (code === 'INVALID_EMAIL') {
      setSubmission({
        phase: 'invalid',
        message: copy.invalidEmail,
      });
    } else {
      setSubmission({
        phase: 'retry',
        message: `${copy.submitFailed} ${copy.retry}`,
      });
    }
  }

  if (submission.phase === 'accepted') {
    return <InviteConfirmation email={submission.email} />;
  }
  if (reservation.phase === 'unavailable') return <UnavailableInvite />;
  if (reservation.phase === 'retry') {
    return (
      <InviteMessage title={copy.failedTitle} focus action={reserve}>
        {copy.retry}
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
      <h1 className={styles.title}>{copy.title}</h1>
      <p className={styles.description}>{copy.description}</p>
      <form
        aria-busy={submitting}
        aria-label={copy.formLabel}
        className={styles.form}
        onSubmit={submit}
      >
        <fieldset className={styles.fields} disabled={submitting}>
          <label className={styles.emailLabel} htmlFor='invite-email'>
            {copy.emailLabel}
          </label>
          <input
            aria-describedby={error ? 'invite-error' : undefined}
            aria-invalid={submission.phase === 'invalid'}
            autoCapitalize='none'
            autoComplete='email'
            className={styles.email}
            id='invite-email'
            name='email'
            placeholder={copy.emailLabel}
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
            {submitting ? copy.submitting : copy.submit}
          </button>
        </fieldset>
      </form>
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
  const copy = useCopy().invite;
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
          {copy.tryAgain}
        </button>
      ) : null}
    </div>
  );
}

function LoadingInvite() {
  const copy = useCopy().invite;
  return (
    <InviteMessage title={copy.loadingTitle}>{copy.loading}</InviteMessage>
  );
}

function UnavailableInvite() {
  const copy = useCopy().invite;
  return (
    <InviteMessage title={copy.unavailableTitle} focus>
      {copy.unavailable}
    </InviteMessage>
  );
}

export function AccessInviteForm() {
  const token = useLocationHash();
  if (token === null) return <LoadingInvite />;
  if (!inviteTokenPattern.test(token)) return <UnavailableInvite />;
  return <ReservationForm key={token} token={token} />;
}
