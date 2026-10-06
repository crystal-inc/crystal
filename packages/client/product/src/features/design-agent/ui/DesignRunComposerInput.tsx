import { Button } from '@repo/ui-kit/buttons/Button';
import { ArrowRight } from '@repo/ui-kit/icons';

export function DesignRunComposerInput({
  value,
  onChange,
  onSubmit,
  autoFocus = false,
  disabled = false,
  submitting = false,
  inputLabel = 'Design request',
  submitLabel = 'Start design run',
}: Readonly<{
  value: string;
  onChange(value: string): void;
  onSubmit(): void;
  autoFocus?: boolean;
  disabled?: boolean;
  submitting?: boolean;
  inputLabel?: string;
  submitLabel?: string;
}>) {
  return (
    <section
      aria-label='Design request prompt'
      className='rounded-xl border border-app-line bg-app-control p-3 focus-within:ring-2 focus-within:ring-foreground/25'
    >
      <textarea
        aria-label={inputLabel}
        autoFocus={autoFocus}
        value={value}
        readOnly={submitting}
        onChange={(event) => onChange(event.currentTarget.value)}
        placeholder='What would you like to create?'
        rows={4}
        className='block min-h-24 w-full resize-y bg-transparent text-title text-foreground outline-none placeholder:text-foreground-secondary'
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            if (!disabled && !submitting && value.trim()) onSubmit();
          }
        }}
      />
      <div className='mt-2 flex items-center justify-between gap-2'>
        <span className='text-label text-foreground-secondary'>
          Shift + Enter for a new line
        </span>
        <Button
          variant='primary'
          aria-label={submitLabel}
          title={submitLabel}
          disabled={disabled || submitting || !value.trim()}
          onClick={onSubmit}
          className='h-8 w-8 !rounded-lg !p-0'
        >
          <ArrowRight size={16} aria-hidden='true' />
        </Button>
      </div>
    </section>
  );
}
