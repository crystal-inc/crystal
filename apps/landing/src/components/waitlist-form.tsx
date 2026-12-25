'use client';

import { useRef, useState, type FormEvent, type JSX } from 'react';
import { format } from '../content/i18n/copy-type';
import { useCopy } from '../i18n/locale-context';
import { browserOptsOut } from '../lib/analytics';
import { processorArch } from '../lib/browser-info';
import { postJson, responseErrorCode } from '../lib/post-json';
import { useDownloadPageView } from './use-download-events';
import { useHydrated } from './use-hydrated';
import { useVisitDetails } from './use-visit-details';

type Signup =
  | { phase: 'idle' | 'submitting' }
  | { phase: 'joined'; email: string }
  | { phase: 'invalid' | 'failed'; message: string };

function JoinedMark(): JSX.Element {
  return (
    <svg
      aria-hidden='true'
      className='waitlist-check'
      fill='none'
      viewBox='0 0 20 20'
    >
      <circle cx='10' cy='10' fill='currentColor' r='10' />
      <path
        d='m6 10.3 2.7 2.7L14 7.6'
        stroke='#ffffff'
        strokeLinecap='round'
        strokeLinejoin='round'
        strokeWidth='1.7'
      />
    </svg>
  );
}

/** The waitlist's action, where the Mac's /download has its installers. */
export function WaitlistForm(): JSX.Element {
  const { waitlist: copy, invite } = useCopy();
  const visit = useVisitDetails();
  const recordPageView = useDownloadPageView('waitlist');
  const [signup, setSignup] = useState<Signup>({ phase: 'idle' });
  const pending = useRef(false);
  const hydrated = useHydrated();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem('email');
    if (pending.current || !(field instanceof HTMLInputElement)) return;
    const email = field.value.trim();
    const reject = () => {
      setSignup({ phase: 'invalid', message: invite.invalidEmail });
      field.focus();
    };
    if (!field.checkValidity()) return reject();

    pending.current = true;
    setSignup({ phase: 'submitting' });
    const arch = await processorArch(navigator);
    const { ok, value } = await postJson('/api/waitlist', {
      email,
      ...(arch ? { arch } : {}),
      pageId: recordPageView(),
      ...visit,
      optOut: browserOptsOut(),
    });
    pending.current = false;
    if (ok) setSignup({ phase: 'joined', email });
    else if (responseErrorCode(value) === 'INVALID_EMAIL') reject();
    else
      setSignup({
        phase: 'failed',
        message: `${copy.failed} ${invite.retry}`,
      });
  }

  if (signup.phase === 'joined') {
    return (
      <div
        className='waitlist-joined'
        ref={(node) => {
          node?.focus();
        }}
        role='status'
        tabIndex={-1}
      >
        <p className='waitlist-joined-title'>
          <JoinedMark />
          {copy.joined}
        </p>
        <p>{format(copy.joinedLead, { email: signup.email })}</p>
      </div>
    );
  }

  const submitting = signup.phase === 'submitting';
  const error = 'message' in signup ? signup.message : undefined;
  return (
    <form
      aria-busy={submitting}
      className='waitlist-form'
      // The browser's own submit, before ours is attached, would otherwise
      // put the email in the address. The button waits for ours too.
      method='post'
      noValidate
      onSubmit={submit}
    >
      <div className='waitlist-field' data-invalid={signup.phase === 'invalid'}>
        <input
          aria-describedby={error ? 'waitlist-error' : undefined}
          aria-invalid={signup.phase === 'invalid'}
          aria-label={invite.emailLabel}
          autoCapitalize='none'
          autoComplete='email'
          name='email'
          placeholder={invite.emailLabel}
          readOnly={submitting}
          required
          spellCheck={false}
          type='email'
        />
        <button
          className='hero-primary hero-action rounded-full font-medium text-white'
          disabled={!hydrated || submitting}
          type='submit'
        >
          {submitting ? copy.joining : copy.join}
        </button>
      </div>
      {error ? (
        <p className='waitlist-error' id='waitlist-error' role='alert'>
          {error}
        </p>
      ) : null}
    </form>
  );
}
