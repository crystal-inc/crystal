import type { ReactNode } from 'react';

/**
 * The one frame every auth screen sits in: a centred card on the product background. It holds
 * no behaviour, so each screen stays a form plus its own wiring and the seven of them cannot
 * drift apart in how they look.
 */
export function AuthScreenFrame({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <main
      aria-label={title}
      className='min-h-screen bg-bg flex items-center justify-center px-6'
    >
      <section className='flex w-full max-w-sm flex-col gap-4 rounded-2xl border border-border bg-surface p-8 shadow-lg'>
        <h1 className='text-heading text-foreground'>{title}</h1>
        {children}
      </section>
    </main>
  );
}

export function AuthTextField({
  label,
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
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly type?: 'text' | 'email' | 'password';
  readonly autoComplete?: string;
  readonly disabled?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly required?: boolean;
}) {
  // Wrapping the input in its label is what gives it an accessible name without an id.
  return (
    <label className='flex flex-col gap-1 text-label text-foreground-muted'>
      <span>{label}</span>
      <input
        type={type}
        required={required}
        autoComplete={autoComplete}
        minLength={minLength}
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className='h-9 rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 text-title text-foreground outline-none transition-colors focus:border-primary disabled:opacity-50'
      />
    </label>
  );
}

export function AuthAlert({ children }: { readonly children: ReactNode }) {
  return (
    <p role='alert' className='text-section-label text-foreground-muted'>
      {children}
    </p>
  );
}

export function AuthStatus({ children }: { readonly children: ReactNode }) {
  return (
    <p role='status' className='text-label text-foreground-muted'>
      {children}
    </p>
  );
}
