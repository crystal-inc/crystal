import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { ACTIVE_SURFACE_CLASS } from '@repo/ui-kit/buttons/activeSurface';
import { cn } from '@repo/ui-kit/utils/cn';
import type { FormEvent, ReactNode, Ref } from 'react';
import { CrystalMark } from '@/shared/components/CrystalMark';
import { ExternalBrowserLink } from '@/shared/components/ExternalBrowserLink';
import { ThemeSwitch } from '@/shared/components/ThemeSwitch';
import { FORM_FIELD_CLASS, FormField } from '@/shared/components/form/fields';

/**
 * The one frame every auth screen sits in (the "Welcome" screens of the design): a centred
 * 310px stack of mark, title group, form and closing links, with only the terms line and the
 * appearance switch pinned to the bottom of the window. It holds no behaviour, so each screen
 * stays a form plus its own wiring and they cannot drift apart in how they look. Colours come
 * from the `.auth-screen` scope in `styles/index.css`, which names the editor's own tokens.
 */
export function AuthScreenFrame({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
}) {
  return (
    <main
      aria-label={title}
      className='auth-screen relative flex min-h-dvh flex-col items-center justify-center bg-[var(--auth-bg)] px-6 pt-12 pb-20 font-sans text-[var(--auth-text)]'
    >
      <section className='flex w-full max-w-[310px] flex-col items-center gap-6'>
        <header className='mb-2 flex w-full flex-col items-center gap-6 text-center'>
          <CrystalMark className='size-12 text-[var(--auth-text)]' />
          <div className='flex w-full flex-col items-center gap-2'>
            <h1 className='text-[24px] leading-8 font-semibold tracking-[-0.4px]'>
              {title}
            </h1>
            {description ? (
              <p className='text-[13px] leading-5 text-[var(--auth-text-tertiary)]'>
                {description}
              </p>
            ) : null}
          </div>
        </header>
        {children}
      </section>
      <footer className='absolute inset-x-0 bottom-8 px-6 text-center'>
        <p className='text-[13px] leading-5 text-[var(--auth-text-tertiary)]'>
          By continuing you agree to the{' '}
          <LegalLink href='https://crystal.design/terms'>Terms</LegalLink> and{' '}
          <LegalLink href='https://crystal.design/privacy'>
            Privacy Policy
          </LegalLink>
          .
        </p>
      </footer>
      <ThemeSwitch className='absolute right-6 bottom-6' />
    </main>
  );
}

/** A legal document on crystal.design, opened in the system browser. */
function LegalLink({
  href,
  children,
}: {
  readonly href: string;
  readonly children: ReactNode;
}) {
  return (
    <ExternalBrowserLink
      href={href}
      className={cn(
        'rounded-sm font-medium text-[var(--auth-text)] hover:underline hover:underline-offset-4',
        FOCUS_RING,
      )}
    >
      {children}
    </ExternalBrowserLink>
  );
}

/** The column the fields, the divider and the primary action share: 12px apart, full width. */
export function AuthForm({
  label,
  onSubmit,
  children,
}: {
  readonly label: string;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly children: ReactNode;
}) {
  return (
    <form
      onSubmit={onSubmit}
      aria-label={label}
      className='flex w-full flex-col gap-3'
    >
      {children}
    </form>
  );
}

const SURFACE_CONTROL =
  'h-10 rounded-[8px] bg-[var(--auth-surface)] [box-shadow:var(--auth-shadow)] text-[13px] leading-5 text-[var(--auth-text)]';

/**
 * A large text field: the design shows its placeholder and no visible label, so the label is
 * kept for assistive technology only, wrapping the input in it still names the input.
 */
export function AuthField({
  ref,
  label,
  placeholder,
  value,
  onChange,
  type = 'text',
  autoComplete,
  disabled,
  minLength,
  maxLength,
  required = true,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly ref?: Ref<HTMLInputElement>;
  readonly type?: 'text' | 'email' | 'password';
  readonly autoComplete?: string;
  readonly disabled?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly required?: boolean;
}) {
  return (
    <label className='flex w-full'>
      <span className='sr-only'>{label}</span>
      <input
        ref={ref}
        type={type}
        required={required}
        autoComplete={autoComplete}
        placeholder={placeholder}
        minLength={minLength}
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className={cn(
          SURFACE_CONTROL,
          'w-full px-3 outline-none transition-shadow placeholder:text-[var(--auth-placeholder)] focus:ring-2 focus:ring-[var(--auth-text)]/20 disabled:opacity-50',
        )}
      />
    </label>
  );
}

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--auth-text)]';

/** The large primary action: the raised black button. */
export function AuthPrimaryButton({
  children,
  disabled,
  type = 'submit',
  onClick,
}: {
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly type?: 'submit' | 'button';
  readonly onClick?: () => void;
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] px-3 text-[13px] leading-5 font-medium transition-opacity hover:opacity-90 disabled:opacity-50',
        ACTIVE_SURFACE_CLASS,
        FOCUS_RING,
      )}
    >
      {children}
    </button>
  );
}

/** A raised surface button the same height as the fields (the provider buttons use it). */
export const AUTH_SECONDARY_BUTTON_CLASS = cn(
  SURFACE_CONTROL,
  'inline-flex min-w-0 flex-1 items-center justify-center px-3 font-medium transition-colors hover:bg-[var(--editor-list-hover)] disabled:opacity-50',
  FOCUS_RING,
);

/** The small "or" between the providers and the email form. */
export function AuthDivider() {
  return (
    <p
      aria-hidden='true'
      className='w-full text-center text-[13px] leading-5 text-[var(--auth-text-tertiary)]'
    >
      or
    </p>
  );
}

/** "Don't have an account? Sign up": a muted sentence and its emphasised action. */
export function AuthAltLink({
  text,
  action,
  onClick,
}: {
  readonly text: string;
  readonly action: string;
  readonly onClick: () => void;
}) {
  return (
    <p className='flex flex-wrap items-center justify-center gap-1 text-[13px] leading-5'>
      <span className='text-[var(--auth-text-tertiary)]'>{text}</span>
      <button
        type='button'
        onClick={onClick}
        className={cn(
          'rounded-sm font-medium text-[var(--auth-text)] hover:underline hover:underline-offset-4',
          FOCUS_RING,
        )}
      >
        {action}
      </button>
    </p>
  );
}

/** A way out that stands under the closing line and stays quieter than it. */
export function AuthQuietLink({
  children,
  onClick,
}: {
  readonly children: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <button
      type='button'
      onClick={onClick}
      className={cn(
        'rounded-sm text-[13px] leading-5 text-[var(--auth-text-tertiary)] transition-colors hover:text-[var(--auth-text)] hover:underline hover:underline-offset-4',
        FOCUS_RING,
      )}
    >
      {children}
    </button>
  );
}

/**
 * The labelled field the onboarding questions still use. Auth screens use `AuthField`, which
 * follows the design's placeholder-only field.
 */
export function AuthTextField({
  ref,
  label,
  value,
  onChange,
  type = 'text',
  autoComplete,
  placeholder,
  disabled,
  minLength,
  maxLength,
  required = true,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly ref?: Ref<HTMLInputElement>;
  readonly type?: 'text' | 'email' | 'password';
  readonly autoComplete?: string;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly required?: boolean;
}) {
  // Wrapping the input in its label is what gives it an accessible name without an id.
  return (
    <FormField label={label}>
      <input
        ref={ref}
        type={type}
        required={required}
        autoComplete={autoComplete}
        placeholder={placeholder}
        minLength={minLength}
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className={FORM_FIELD_CLASS}
      />
    </FormField>
  );
}

export function AuthAlert({ children }: { readonly children: ReactNode }) {
  return (
    <InlineNotice appearance='plain' severity='error'>
      {children}
    </InlineNotice>
  );
}

export function AuthStatus({ children }: { readonly children: ReactNode }) {
  return (
    <InlineNotice appearance='plain' severity='info'>
      {children}
    </InlineNotice>
  );
}
