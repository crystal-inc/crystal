'use client';

import {
  createContext,
  use,
  useState,
  type ComponentProps,
  type JSX,
  type ReactNode,
} from 'react';
import { trackEvent } from '../lib/analytics';

type WaitlistPlacement = 'hero' | 'navigation';

type WaitlistContextValue = {
  openWaitlist: () => void;
};

const WaitlistContext = createContext<WaitlistContextValue | null>(null);

/**
 * Owns the waitlist dialog. Any `WaitlistTrigger` rendered inside opens the
 * same dialog, which posts the email to `/api/waitlist`.
 */
export function WaitlistProvider({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <WaitlistContext value={{ openWaitlist: () => setIsOpen(true) }}>
      {children}
      {isOpen ? <WaitlistDialog onClose={() => setIsOpen(false)} /> : null}
    </WaitlistContext>
  );
}

/** A plain button that opens the shared waitlist dialog. */
export function WaitlistTrigger({
  children,
  placement,
  ...buttonProps
}: Omit<ComponentProps<'button'>, 'onClick' | 'type'> & {
  placement: WaitlistPlacement;
}): JSX.Element {
  const context = use(WaitlistContext);

  return (
    <button
      {...buttonProps}
      onClick={() => {
        if (!context) return;

        trackEvent('waitlist_cta_click', { placement });
        context.openWaitlist();
      }}
      type='button'
    >
      {children}
    </button>
  );
}

type SubmitState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'submitting' }
  | { readonly phase: 'success' }
  | { readonly phase: 'error'; readonly message: string };

const GENERIC_ERROR = 'Something went wrong. Please try again.';

function WaitlistDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const [state, setState] = useState<SubmitState>({ phase: 'idle' });

  const handleSubmit: NonNullable<ComponentProps<'form'>['onSubmit']> = async (
    event,
  ) => {
    event.preventDefault();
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
        trackEvent('waitlist_signup_success');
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
    }
  };

  return (
    <div
      className='fixed inset-0 z-[110] grid place-items-center bg-ink/25 p-6 backdrop-blur-sm'
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      role='presentation'
    >
      <div
        aria-labelledby='waitlist-dialog-title'
        aria-modal='true'
        className='relative w-full max-w-md rounded-3xl bg-white p-8 shadow-[0_24px_80px_rgb(0_0_0/18%)]'
        role='dialog'
      >
        <button
          aria-label='Close'
          className='absolute top-4 right-4 grid size-8 cursor-pointer place-items-center rounded-full text-muted transition-colors hover:bg-black/5 hover:text-ink'
          onClick={onClose}
          type='button'
        >
          <svg
            aria-hidden='true'
            fill='none'
            height='14'
            viewBox='0 0 14 14'
            width='14'
          >
            <path
              d='M1 1l12 12M13 1L1 13'
              stroke='currentColor'
              strokeLinecap='round'
              strokeWidth='1.75'
            />
          </svg>
        </button>

        {state.phase === 'success' ? (
          <div className='flex flex-col items-center gap-3 py-4 text-center'>
            <h2
              className='text-xl font-semibold tracking-tight'
              id='waitlist-dialog-title'
            >
              You&apos;re on the list
            </h2>
            <p className='text-sm text-muted'>
              We&apos;ll email you as soon as Crystal opens up.
            </p>
            <button
              className='mt-2 cursor-pointer rounded-full bg-ink px-6 py-2.5 text-sm font-medium text-white hover:bg-black'
              onClick={onClose}
              type='button'
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <h2
              className='text-xl font-semibold tracking-tight'
              id='waitlist-dialog-title'
            >
              Join the waitlist
            </h2>
            <p className='mt-1.5 text-sm leading-relaxed text-muted'>
              Leave your email and we&apos;ll let you know when Crystal opens
              up.
            </p>
            <form className='mt-6 flex flex-col' onSubmit={handleSubmit}>
              <label className='flex flex-col gap-1.5'>
                <span className='text-[13px] font-medium text-ink'>Email</span>
                <input
                  autoComplete='email'
                  autoFocus
                  className='w-full rounded-full border border-black/10 bg-white px-4 py-2.5 text-[15px] text-ink outline-none transition-colors placeholder:text-muted/60 focus-visible:border-ink focus-visible:shadow-none!'
                  name='email'
                  placeholder='you@studio.com'
                  required
                  type='email'
                />
              </label>
              <label className='mt-1 flex min-h-8 cursor-pointer items-center gap-2 rounded-xl text-[13px] text-muted'>
                <span className='relative ml-0 grid size-4 shrink-0 place-items-center'>
                  <input
                    className='peer absolute inset-0 z-10 size-4 cursor-pointer appearance-none rounded-[3px] outline-none'
                    name='newsletterConsent'
                    type='checkbox'
                  />
                  <span
                    aria-hidden='true'
                    className='pointer-events-none size-4 rounded-[3px] border border-black/10 bg-white transition-colors peer-checked:border-ink peer-checked:bg-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink'
                  />
                  <svg
                    aria-hidden='true'
                    className='pointer-events-none absolute size-2.5 text-white opacity-0 transition-opacity peer-checked:opacity-100'
                    fill='none'
                    viewBox='0 0 10 8'
                  >
                    <path
                      d='M1 4l2.5 2.5L9 1'
                      stroke='currentColor'
                      strokeLinecap='round'
                      strokeLinejoin='round'
                      strokeWidth='1.5'
                    />
                  </svg>
                </span>
                <span>Keep me posted on Crystal</span>
              </label>
              {state.phase === 'error' ? (
                <p className='mt-1 text-[13px] text-[#C4342C]' role='alert'>
                  {state.message}
                </p>
              ) : null}
              <button
                className='mt-5 cursor-pointer rounded-full bg-ink px-6 py-3 text-[15px] font-medium text-white transition duration-150 ease-out hover:scale-[1.03] hover:bg-black active:scale-[0.97] disabled:cursor-default disabled:opacity-60 disabled:hover:scale-100'
                disabled={state.phase === 'submitting'}
                type='submit'
              >
                {state.phase === 'submitting'
                  ? 'Joining…'
                  : 'Join the waitlist'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
