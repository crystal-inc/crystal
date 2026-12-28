import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { ACTIVE_ACTION_CLASS } from '@repo/ui-kit/buttons/activeSurface';
import { cn } from '@repo/ui-kit/utils/cn';
import type { FormEvent, ReactNode, Ref } from 'react';
import {
  APP_SHELL_BAR_HEIGHT,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell/metrics';
import { ExternalBrowserLink } from '@/shared/components/ExternalBrowserLink';
import { StartScreenHeader } from '@/shared/components/StartScreenHeader';
import { ThemeSwitch } from '@/shared/components/ThemeSwitch';
import { FORM_FIELD_CLASS, FormField } from '@/shared/components/form/fields';

/**
 * The one frame every auth screen sits in: the dashboard's container on the shell, and in its
 * middle a 310px stack of mark, title group, form and closing link, with only the terms line and
 * the appearance switch at its foot. It holds no behaviour, so each screen stays a form plus its
 * own wiring and they cannot drift apart in how they look. Colours come from the `.auth-screen`
 * scope in `styles/index.css`, which names the editor's own tokens.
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
      className='auth-screen relative flex min-h-dvh flex-col bg-[var(--auth-bg)] font-sans text-[var(--auth-text)]'
      style={{
        padding: WORK_SURFACE_GUTTER,
        paddingTop: APP_SHELL_BAR_HEIGHT,
      }}
    >
      <div
        aria-hidden='true'
        className='macos-titlebar-drag-region'
        data-tauri-drag-region
        style={{ height: APP_SHELL_BAR_HEIGHT }}
      />
      <div
        className='relative flex flex-1 flex-col items-center justify-center bg-[var(--auth-page)] px-6 pt-12 pb-20 [box-shadow:var(--app-card-shadow)]'
        style={{ borderRadius: WORK_SURFACE_CORNER_RADIUS }}
      >
        <section className='flex w-full max-w-[310px] flex-col items-center gap-9'>
          <StartScreenHeader title={title} description={description} />
          <div className='flex w-full flex-col items-center gap-6'>
            {children}
          </div>
        </section>
        <footer className='absolute inset-x-0 bottom-7 px-6 text-center'>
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
      </div>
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
 * kept for assistive technology only, wrapping the input in it still names the input. The caret is
 * its focus, as in every other field.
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
          'w-full px-3 outline-none placeholder:text-[var(--auth-placeholder)] disabled:opacity-50',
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
        'inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] px-3 text-[13px] leading-5 font-medium transition-opacity disabled:opacity-50',
        ACTIVE_ACTION_CLASS,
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
