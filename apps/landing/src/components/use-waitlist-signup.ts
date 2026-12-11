'use client';

import { useRef, useState } from 'react';
import { useCopy } from '../i18n/locale-context';
import { trackEvent } from '../lib/analytics';

export type WaitlistSignupState =
  | { phase: 'idle' | 'submitting' | 'success' }
  | { phase: 'error'; message: string };

export type WaitlistSignup = {
  email: FormDataEntryValue | null;
  newsletterConsent: boolean;
};

/**
 * Joins the waitlist through `/api/waitlist`. Shared by every signup form so
 * they send the same request, count the same analytics and report the same
 * errors. A second submit while one is in flight is ignored.
 */
export function useWaitlistSignup(): {
  state: WaitlistSignupState;
  join: (signup: WaitlistSignup) => Promise<void>;
} {
  const GENERIC_ERROR = useCopy().waitlist.error;
  const [state, setState] = useState<WaitlistSignupState>({ phase: 'idle' });
  const submitting = useRef(false);

  const join = async ({ email, newsletterConsent }: WaitlistSignup) => {
    if (submitting.current) return;
    submitting.current = true;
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

  return { state, join };
}
