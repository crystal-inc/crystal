import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import type { ReactNode, Ref } from 'react';
import { CrystalMark } from '@/shared/components/CrystalMark';

/**
 * The one frame every auth screen sits in: an open layout with a shared neutral palette. It holds
 * no behaviour, so each screen stays a form plus its own wiring and the seven of them cannot
 * drift apart in how they look.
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
      className='auth-screen flex min-h-dvh items-center justify-center bg-app-shell px-6 py-12 text-app-ink'
    >
      <section className='flex w-full max-w-[360px] flex-col gap-6'>
        <header className='mb-2 flex flex-col items-center gap-3 text-center'>
          <CrystalMark solid className='mb-3 size-12 text-app-ink' />
          <h1 className='font-display text-display leading-tight font-medium tracking-tight'>
            {title}
          </h1>
          {description ? (
            <p className='text-title leading-relaxed text-app-menu'>
              {description}
            </p>
          ) : null}
        </header>
        {children}
      </section>
    </main>
  );
}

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
    <label className='flex flex-col gap-2 text-label font-medium text-app-menu'>
      <span>{label}</span>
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
        className='h-10 rounded-md border border-border bg-app-control px-3 text-title font-normal text-app-ink outline-none transition-colors placeholder:text-app-label-muted focus:border-app-ink/60 disabled:opacity-50'
      />
    </label>
  );
}

export function AuthAlert({ children }: { readonly children: ReactNode }) {
  return <InlineNotice appearance='plain' severity='error'>{children}</InlineNotice>;
}

export function AuthStatus({ children }: { readonly children: ReactNode }) {
  return <InlineNotice appearance='plain' severity='info'>{children}</InlineNotice>;
}
