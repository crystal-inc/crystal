'use client';

import Link from 'next/link';
import { useRef, useState, type ComponentProps, type JSX } from 'react';
import { trackEvent } from '../lib/analytics';
import styles from './waitlist-screen.module.css';

type SubmitState =
  | { phase: 'idle' | 'submitting' | 'success' }
  | { phase: 'error'; message: string };
const GENERIC_ERROR = 'Something went wrong. Please try again.';

export function WaitlistForm(): JSX.Element {
  const [state, setState] = useState<SubmitState>({ phase: 'idle' });
  const submitting = useRef(false);
  const handleSubmit: NonNullable<ComponentProps<'form'>['onSubmit']> = async (
    event,
  ) => {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    const formData = new FormData(event.currentTarget);
    const email = formData.get('email');
    const newsletterConsent = formData.get('newsletterConsent') === 'on';
    setState({ phase: 'submitting' });
    try {
      const response = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, newsletterConsent }),
      });
      if (response.ok) {
        trackEvent(
          response.status === 201
            ? 'waitlist_signup_success'
            : 'waitlist_signup_existing',
        );
        setState({ phase: 'success' });
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setState({
        phase: 'error',
        message: body?.error?.message ?? GENERIC_ERROR,
      });
    } catch {
      setState({ phase: 'error', message: GENERIC_ERROR });
    } finally {
      submitting.current = false;
    }
  };

  if (state.phase === 'success')
    return (
      <div className={styles.formContent}>
        <div className={styles.successMark} aria-hidden='true'>
          <svg viewBox='0 0 24 24' fill='none'>
            <path
              d='m6 12 4 4 8-8'
              stroke='currentColor'
              strokeWidth='1.5'
              strokeLinecap='round'
              strokeLinejoin='round'
            />
          </svg>
        </div>
        <h1
          className={styles.title}
          tabIndex={-1}
          ref={(node) => {
            node?.focus();
          }}
        >
          You&apos;re on the list.
        </h1>
        <p className={styles.description} role='status'>
          We&apos;ll email you when your invitation is ready.
        </p>
        <Link href='/' className={`${styles.submit} ${styles.successAction}`}>
          Back to Crystal <span aria-hidden='true'>↗</span>
        </Link>
      </div>
    );

  return (
    <div className={styles.formContent}>
      <h1 className={styles.title}>Join the waitlist.</h1>
      <p className={styles.description}>
        Leave your email for an invitation to try Crystal.
      </p>
      <form
        className={styles.form}
        onSubmit={handleSubmit}
        aria-label='Join the waitlist'
        aria-busy={state.phase === 'submitting'}
      >
        <fieldset
          className={styles.fields}
          disabled={state.phase === 'submitting'}
        >
          <label className={styles.emailLabel} htmlFor='waitlist-email'>
            Email address
          </label>
          <input
            className={styles.email}
            id='waitlist-email'
            name='email'
            type='email'
            required
            autoComplete='email'
            autoCapitalize='none'
            spellCheck={false}
            placeholder='Email address'
            aria-describedby={
              state.phase === 'error' ? 'waitlist-error' : undefined
            }
          />
          <label className={styles.consent}>
            <input name='newsletterConsent' type='checkbox' />
            <span>
              Send me product updates{' '}
              <span className={styles.optional}>(optional)</span>
            </span>
          </label>
          {state.phase === 'error' ? (
            <p id='waitlist-error' className={styles.error} role='alert'>
              {state.message}
            </p>
          ) : null}
          <button
            className={styles.submit}
            type='submit'
            disabled={state.phase === 'submitting'}
          >
            {state.phase === 'submitting' ? 'Joining…' : 'Join the waitlist'}
            <svg
              aria-hidden='true'
              width='18'
              height='18'
              viewBox='0 0 24 24'
              fill='none'
            >
              <path
                d='M5 12h14m-5-5 5 5-5 5'
                stroke='currentColor'
                strokeWidth='1.5'
                strokeLinecap='round'
                strokeLinejoin='round'
              />
            </svg>
          </button>
        </fieldset>
      </form>
      <p className={styles.privacyNote}>
        Read our <Link href='/privacy'>privacy policy</Link>.
      </p>
    </div>
  );
}
