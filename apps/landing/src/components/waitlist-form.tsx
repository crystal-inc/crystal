'use client';

import { useCopy } from '../i18n/locale-context';
import { LocaleLink } from '../i18n/locale-link';
import type { ComponentProps, JSX } from 'react';
import { useWaitlistSignup } from './use-waitlist-signup';
import styles from './waitlist-screen.module.css';

export function WaitlistForm(): JSX.Element {
  const copy = useCopy().waitlist;
  const { state, join } = useWaitlistSignup();
  const handleSubmit: NonNullable<ComponentProps<'form'>['onSubmit']> = (
    event,
  ) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    void join({
      email: formData.get('email'),
      newsletterConsent: formData.get('newsletterConsent') === 'on',
    });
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
          {copy.successTitle}
        </h1>
        <p className={styles.description} role='status'>
          {copy.successDescription}
        </p>
        <LocaleLink
          href='/'
          className={`${styles.submit} ${styles.successAction}`}
        >
          {copy.successAction} <span aria-hidden='true'>↗</span>
        </LocaleLink>
      </div>
    );

  return (
    <div className={styles.formContent}>
      <h1 className={styles.title}>{copy.title}</h1>
      <p className={styles.description}>{copy.description}</p>
      <form
        className={styles.form}
        onSubmit={handleSubmit}
        aria-label={copy.formLabel}
        aria-busy={state.phase === 'submitting'}
      >
        <fieldset
          className={styles.fields}
          disabled={state.phase === 'submitting'}
        >
          <label className={styles.emailLabel} htmlFor='waitlist-email'>
            {copy.emailLabel}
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
            placeholder={copy.emailLabel}
            aria-describedby={
              state.phase === 'error' ? 'waitlist-error' : undefined
            }
          />
          <label className={styles.consent}>
            <input name='newsletterConsent' type='checkbox' />
            <span>
              {copy.newsletter}{' '}
              <span className={styles.optional}>{copy.optional}</span>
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
            {state.phase === 'submitting' ? copy.submitting : copy.submit}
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
        {copy.privacyBefore}{' '}
        <LocaleLink href='/privacy'>{copy.privacyLink}</LocaleLink>
        {copy.privacyAfter}
      </p>
    </div>
  );
}
