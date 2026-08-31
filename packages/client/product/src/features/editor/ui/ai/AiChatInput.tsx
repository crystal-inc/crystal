import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ArrowRight } from '@repo/ui-kit/icons';
import { TOOLBAR_SURFACE_RADIUS } from '../toolbar/metrics';

export interface AiChatInputProps {
  id: string;
  value: string;
  onValueChange(value: string): void;
  onSubmit?(value: string): void;
  autoFocus?: boolean;
  disabled?: boolean;
  regionLabel?: string;
  inputLabel?: string;
  submitLabel?: string;
  placeholder?: string;
}

/** Multiline AI prompt surface shown above the toolbar while AI mode is on. */
export function AiChatInput({
  id,
  value,
  onValueChange,
  onSubmit,
  autoFocus = false,
  disabled = false,
  regionLabel = 'AI prompt',
  inputLabel = 'Ask AI',
  submitLabel = 'Send',
  placeholder = 'What would you like to create?',
}: AiChatInputProps) {
  const submit = () => {
    if (disabled) return;
    const content = value.trim();
    if (content) onSubmit?.(content);
  };

  return (
    <FloatingContainer
      as='section'
      id={id}
      aria-label={regionLabel}
      radius={TOOLBAR_SURFACE_RADIUS}
      className='relative h-24 w-full p-3 focus-within:ring-2 focus-within:ring-primary/30'
    >
      <textarea
        autoFocus={autoFocus}
        disabled={disabled}
        aria-label={inputLabel}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.nativeEvent.isComposing
          )
            return;
          event.preventDefault();
          submit();
        }}
        className='h-full w-full resize-none bg-transparent pb-10 pr-10 text-title text-foreground outline-none placeholder:text-foreground/40 disabled:cursor-not-allowed disabled:opacity-60'
      />
      <div className='absolute bottom-1 right-1 flex h-10 w-10 items-center justify-center'>
        <button
          type='button'
          aria-label={submitLabel}
          title={submitLabel}
          disabled={disabled}
          onClick={submit}
          className='flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[10px] bg-[#1A1C1F] text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1A1C1F] disabled:cursor-not-allowed disabled:opacity-50'
        >
          <ArrowRight aria-hidden='true' size={16} strokeWidth={1.7} />
        </button>
      </div>
    </FloatingContainer>
  );
}
