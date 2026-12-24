import type { ReactNode } from 'react';
import { ACTIVE_SURFACE_CLASS } from '@repo/ui-kit/buttons/activeSurface';
import { cn } from '@repo/ui-kit/utils/cn';

/** The primary action under a step (Continue, Start designing): the raised black button. */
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
      className={cn(
        'flex h-10 w-full items-center justify-center rounded-[8px] px-3 text-[13px] leading-5 font-medium outline-none focus-visible:[box-shadow:0_0_0_2px_var(--onboarding-focus)] disabled:opacity-50',
        ACTIVE_SURFACE_CLASS,
      )}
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
    <p className='flex items-center justify-center gap-1 text-[13px] leading-5 text-[var(--onboarding-text-tertiary)]'>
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
