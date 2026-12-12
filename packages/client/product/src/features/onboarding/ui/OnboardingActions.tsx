import type { ReactNode } from 'react';

/** The primary action under a step (Continue, Start designing): the inverse button. */
export function OnboardingPrimaryButton({
  children,
  disabled,
  onClick,
}: {
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type='button'
      disabled={disabled}
      onClick={onClick}
      className='flex h-10 w-full items-center justify-center rounded-[8px] bg-[var(--onboarding-inverse)] px-3 text-[13px] leading-5 font-medium text-[var(--onboarding-on-inverse)] outline-none focus-visible:shadow-[0_0_0_2px_var(--onboarding-focus)] disabled:opacity-50'
    >
      {children}
    </button>
  );
}

/** The alternative beside a primary action, as easy to reach and to read: the surface button. */
export function OnboardingSecondaryButton({
  children,
  disabled,
  onClick,
}: {
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type='button'
      disabled={disabled}
      onClick={onClick}
      className='flex h-10 w-full items-center justify-center rounded-[8px] bg-[var(--onboarding-surface)] px-3 text-[13px] leading-5 font-medium text-[var(--onboarding-text)] shadow-[var(--onboarding-shadow)] outline-none hover:bg-[var(--onboarding-hover)] focus-visible:shadow-[0_0_0_2px_var(--onboarding-focus)] disabled:opacity-50'
    >
      {children}
    </button>
  );
}

/** The quiet line under the primary action: "Not sure yet? Skip for now". */
export function OnboardingQuietAction({
  prompt,
  action,
  disabled,
  onClick,
}: {
  readonly prompt?: string;
  readonly action: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <p className='flex items-center justify-center gap-1 text-[14px] leading-5 text-[var(--onboarding-text-tertiary)]'>
      {prompt ? <span>{prompt}</span> : null}
      <button
        type='button'
        disabled={disabled}
        onClick={onClick}
        className='rounded-[4px] font-medium text-[var(--onboarding-text)] outline-none hover:underline focus-visible:shadow-[0_0_0_2px_var(--onboarding-focus)] disabled:opacity-50'
      >
        {action}
      </button>
    </p>
  );
}
