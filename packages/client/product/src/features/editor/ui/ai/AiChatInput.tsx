import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ArrowRight, Plus, Square } from '@repo/ui-kit/icons';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { AiAttachmentPreview } from './AiAttachmentPreview';
import { TOOLBAR_SURFACE_RADIUS } from '../toolbar/metrics';

const EMPTY_ATTACHMENTS: readonly AiAttachmentRef[] = [];

export interface AiChatInputProps {
  id: string;
  value: string;
  onValueChange(value: string): void;
  onSubmit?(value: string): void;
  autoFocus?: boolean;
  disabled?: boolean;
  sendDisabled?: boolean;
  action?: 'send' | 'stop';
  inputDisabled?: boolean;
  submitDisabled?: boolean;
  onStop?(): void;
  attachments?: readonly AiAttachmentRef[];
  onAddAttachments?(): void;
  onRemoveAttachment?(attachmentId: string): void;
}

/** Multiline AI prompt surface shown above the toolbar while AI mode is on. */
export function AiChatInput({
  id,
  value,
  onValueChange,
  onSubmit,
  autoFocus = false,
  disabled = false,
  sendDisabled = false,
  action = 'send',
  inputDisabled = disabled,
  submitDisabled = disabled,
  onStop,
  attachments = EMPTY_ATTACHMENTS,
  onAddAttachments,
  onRemoveAttachment,
}: AiChatInputProps) {
  const actionDisabled =
    submitDisabled ||
    (action === 'send' &&
      (sendDisabled || (!value.trim() && attachments.length === 0)));

  const submit = () => {
    if (
      action === 'stop' ||
      inputDisabled ||
      submitDisabled ||
      sendDisabled
    )
      return;
    const content = value.trim();
    if (content || attachments.length > 0) onSubmit?.(content);
  };

  return (
    <FloatingContainer
      as='section'
      id={id}
      aria-label='AI prompt'
      radius={TOOLBAR_SURFACE_RADIUS}
      className={`relative w-full p-3 focus-within:ring-2 focus-within:ring-primary/30 ${
        attachments.length > 0 ? 'h-[192px]' : 'h-24'
      }`}
    >
      <div className='flex h-full min-h-0 flex-col gap-2'>
        {attachments.length > 0 ? (
          <div
            aria-label='Attached files'
            className='flex h-[84px] shrink-0 gap-2 overflow-x-auto overflow-y-hidden'
          >
            {attachments.map((attachment) => (
              <AiAttachmentPreview
                key={attachment.id}
                attachment={attachment}
                removable={Boolean(onRemoveAttachment)}
                onRemove={onRemoveAttachment}
              />
            ))}
          </div>
        ) : null}
        <textarea
          autoFocus={autoFocus}
          disabled={inputDisabled}
          aria-label='Ask AI'
          placeholder='What would you like to create?'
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
          className='min-h-0 flex-1 w-full resize-none bg-transparent text-title text-foreground outline-none placeholder:text-foreground/40 disabled:cursor-not-allowed disabled:opacity-60'
        />
      </div>
      {onAddAttachments ? (
        <div className='absolute bottom-1 left-1 flex h-10 w-10 items-center justify-center'>
          <button
            type='button'
            aria-label='Add attachments'
            title='Add attachments'
            disabled={inputDisabled}
            onClick={onAddAttachments}
            className='flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[10px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50'
          >
            <Plus aria-hidden='true' size={16} strokeWidth={1.7} />
          </button>
        </div>
      ) : null}
      <div className='absolute bottom-1 right-1 flex h-10 w-10 items-center justify-center'>
        <button
          type='button'
          aria-label={action === 'stop' ? 'Stop generation' : 'Send'}
          title={action === 'stop' ? 'Stop generation' : 'Send'}
          disabled={actionDisabled}
          onClick={action === 'stop' ? onStop : submit}
          className='flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[10px] bg-app-inverted text-app-inverted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-inverted disabled:cursor-not-allowed disabled:opacity-50'
        >
          {action === 'stop' ? (
            <Square aria-hidden='true' fill='currentColor' size={14} />
          ) : (
            <ArrowRight aria-hidden='true' size={16} strokeWidth={1.7} />
          )}
        </button>
      </div>
    </FloatingContainer>
  );
}
