import { useRef, type ReactNode, type Ref } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ChevronRight, Plus } from '@repo/ui-kit/icons';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { AiAttachmentPreview } from './AiAttachmentPreview';
import { TOOLBAR_SURFACE_RADIUS } from '../toolbar/metrics';

const EMPTY_ATTACHMENTS: readonly AiAttachmentRef[] = [];
const DOUBLE_ESCAPE_WINDOW_MS = 700;

export interface AiChatInputProps {
  id: string;
  value: string;
  previousValue?: string;
  onValueChange(value: string): void;
  onSubmit?(value: string): void;
  autoFocus?: boolean;
  disabled?: boolean;
  sendDisabled?: boolean;
  action?: 'send' | 'stop';
  inputDisabled?: boolean;
  submitDisabled?: boolean;
  descriptionId?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
  onStop?(): void;
  actionLeading?: ReactNode;
  attachmentActions?: ReactNode;
  cancelOnDoubleEscape?: boolean;
  attachments?: readonly AiAttachmentRef[];
  onAddAttachments?(): void;
  onRemoveAttachment?(attachmentId: string): void;
}

/** Multiline AI prompt surface shown above the toolbar while AI mode is on. */
export function AiChatInput({
  id,
  value,
  previousValue,
  onValueChange,
  onSubmit,
  autoFocus = false,
  disabled = false,
  sendDisabled = false,
  action = 'send',
  inputDisabled = disabled,
  submitDisabled = disabled,
  descriptionId,
  inputRef,
  onStop,
  actionLeading,
  attachmentActions,
  cancelOnDoubleEscape = false,
  attachments = EMPTY_ATTACHMENTS,
  onAddAttachments,
  onRemoveAttachment,
}: AiChatInputProps) {
  const lastEscapeAtRef = useRef<number | null>(null);
  const actionDisabled =
    action === 'stop'
      ? onStop === undefined
      : submitDisabled ||
        sendDisabled ||
        (!value.trim() && attachments.length === 0);

  const submit = () => {
    if (inputDisabled || submitDisabled || sendDisabled) return;
    const content = value.trim();
    if (content || attachments.length > 0) onSubmit?.(content);
  };

  return (
    <FloatingContainer
      as='section'
      id={id}
      aria-label='AI prompt'
      radius={TOOLBAR_SURFACE_RADIUS}
      className={`relative z-30 flex w-full flex-col gap-2 p-3 focus-within:ring-1 focus-within:ring-foreground/15 ${
        attachments.length > 0 ? 'h-[192px]' : 'h-24'
      }`}
    >
      <div className='flex min-h-0 flex-1 flex-col gap-2'>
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
          ref={inputRef}
          autoFocus={autoFocus}
          disabled={inputDisabled}
          aria-label='Ask AI'
          aria-describedby={descriptionId}
          placeholder='What would you like to create?'
          value={value}
          onChange={(event) => onValueChange(event.currentTarget.value)}
          onBlur={() => {
            lastEscapeAtRef.current = null;
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') {
              if (cancelOnDoubleEscape && action === 'stop' && onStop) {
                event.preventDefault();
                if (event.repeat) return;

                const now = Date.now();
                const lastEscapeAt = lastEscapeAtRef.current;
                if (
                  lastEscapeAt !== null &&
                  now - lastEscapeAt <= DOUBLE_ESCAPE_WINDOW_MS
                ) {
                  lastEscapeAtRef.current = null;
                  onStop();
                } else {
                  lastEscapeAtRef.current = now;
                }
              }
              return;
            }

            lastEscapeAtRef.current = null;
            if (event.key === 'ArrowUp') {
              if (!value && previousValue) {
                event.preventDefault();
                onValueChange(previousValue);
              }
              return;
            }
            if (event.key !== 'Enter' || event.shiftKey) return;
            event.preventDefault();
            submit();
          }}
          className='min-h-0 flex-1 w-full resize-none bg-transparent text-title leading-6 text-foreground outline-none placeholder:text-foreground/40 disabled:cursor-not-allowed disabled:opacity-60'
        />
      </div>
      <div className='flex min-h-[30px] shrink-0 items-center justify-between gap-2'>
        <div className='flex shrink-0 items-center gap-1'>
          {onAddAttachments ? (
            <button
              type='button'
              aria-label='Add attachments'
              title='Add attachments'
              disabled={inputDisabled}
              onClick={onAddAttachments}
              className='flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[12px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50'
            >
              <Plus aria-hidden='true' size={16} strokeWidth={1.7} />
            </button>
          ) : null}
          {attachmentActions}
        </div>
        <div
          role='group'
          aria-label='Composer actions'
          className='flex min-w-0 items-center justify-end gap-2'
        >
          {actionLeading}
          {action === 'stop' && (value.trim() || attachments.length > 0) ? (
            <button
              type='button'
              aria-label='Send'
              title='Send'
              disabled={submitDisabled || sendDisabled || inputDisabled}
              onClick={submit}
              className='flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[12px] bg-app-inverted text-app-inverted-foreground disabled:opacity-50'
            >
              <ChevronRight aria-hidden='true' size={16} strokeWidth={1.5} />
            </button>
          ) : null}
          <button
            type='button'
            aria-label={action === 'stop' ? 'Stop generation' : 'Send'}
            title={action === 'stop' ? 'Stop generation' : 'Send'}
            disabled={actionDisabled}
            onClick={action === 'stop' ? onStop : submit}
            className={`flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[12px] bg-app-inverted text-app-inverted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-inverted disabled:cursor-not-allowed ${
              action === 'send'
                ? 'disabled:bg-[var(--panel-input-bg)] disabled:text-foreground/35 disabled:opacity-100'
                : 'disabled:opacity-50'
            }`}
          >
            {action === 'stop' ? (
              <span
                aria-hidden='true'
                className='h-2.5 w-2.5 rounded-[2px] bg-current'
              />
            ) : (
              <ChevronRight aria-hidden='true' size={16} strokeWidth={1.5} />
            )}
          </button>
        </div>
      </div>
    </FloatingContainer>
  );
}
