import { Tooltip } from '@repo/ui-kit/overlays';
import {
  useCallback,
  useImperativeHandle,
  useRef,
  type FocusEventHandler,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import type { ResolveAttachmentPreview } from './AiAttachmentTrigger';
import { AiPromptTextarea } from './composer/AiPromptTextarea';
import { bindComposerFocus } from './composer/bindComposerFocus';
import './AiChatInput.css';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import type { PickedFile } from '@/platform';
import {
  acceptsAgentDraftEdit,
  type CanvasReferenceDraftState,
} from '@/features/agent/domain/agentDraft';
import {
  AiPromptEditor,
  type AiPromptEditorHandle,
} from './composer/AiPromptEditor';
import { cn } from '@repo/ui-kit/utils/cn';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ChevronRight, PlaySolid, Plus } from '@repo/ui-kit/icons';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { AiAttachmentChip } from './AiAttachmentChip';
import { AiAttachmentPreview } from './AiAttachmentPreview';
import { caretLineEdges } from './composer/caretLineEdges';
import { TOOLBAR_SURFACE_RADIUS } from '../toolbar/metrics';
import {
  WORK_SURFACE_CARD_STYLE,
  WORK_SURFACE_TRAY_STYLE,
} from '@/shared/app-shell/workSurfaceCard';

const EMPTY_ATTACHMENTS: readonly AiAttachmentRef[] = [];
const DOUBLE_ESCAPE_WINDOW_MS = 700;
const ACTION_LABELS = {
  send: 'Send',
  stop: 'Stop generation',
  resume: 'Resume generation',
};
const PROMPT_GUIDANCE_CLASS = 'leading-6 text-foreground/64';

/** Surface hosting the composer in the editor. */
export type AiChatInputSurface =
  'floating' | 'work-surface' | 'chat' | 'request-answer';

export interface AiChatInputProps {
  id: string;
  value: string;
  previousValue?: string;
  /** ArrowUp / ArrowDown recall of sent prompts; answers whether it took the key. */
  onRecallPrompt?(
    direction: 'backward' | 'forward',
    caret: Readonly<{ onFirstLine: boolean; onLastLine: boolean }>,
  ): boolean;
  onValueChange(value: string): void;
  /** `delivery: 'now'`: Cmd/Ctrl+Enter while a turn runs asks it to take the message in at once. */
  onSubmit?(value: string, delivery?: 'now'): void;
  /** A message waits in the running turn's queue: Enter in an empty composer sends it now. */
  canSendNow?: boolean;
  onSendNow?(): void;
  autoFocus?: boolean;
  disabled?: boolean;
  sendDisabled?: boolean;
  action?: keyof typeof ACTION_LABELS;
  inputDisabled?: boolean;
  submitDisabled?: boolean;
  descriptionId?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
  resolveAttachmentPreview?: ResolveAttachmentPreview;
  editorRef?: Ref<AiPromptEditorHandle>;
  canvasReferenceState?: CanvasReferenceDraftState;
  focusHint?: string;
  onDraftAttachmentsChange?(attachments: readonly AiAttachmentRef[]): void;
  onAttachFiles?(files: readonly PickedFile[]): readonly AiAttachmentRef[];
  onStop?(): void;
  onResume?(): void;
  actionLeading?: ReactNode;
  attachmentActions?: ReactNode;
  cancelOnDoubleEscape?: boolean;
  attachments?: readonly AiAttachmentRef[];
  onAddAttachments?(): void;
  onRemoveAttachment?(attachmentId: string): void;
  surface?: AiChatInputSurface;
  /** The work-surface card's minimum height, for a prompt that heads a page rather than a panel. */
  cardMinHeight?: number;
  placeholder?: string;
  inputLabel?: string;
  onFocus?: FocusEventHandler<HTMLDivElement>;
}

/** Multiline AI prompt surface shown above the toolbar while AI mode is on. */
export function AiChatInput({
  id,
  value,
  previousValue,
  onRecallPrompt,
  onValueChange,
  onSubmit,
  canSendNow = false,
  onSendNow,
  autoFocus = false,
  disabled = false,
  sendDisabled = false,
  action = 'send',
  inputDisabled = disabled,
  submitDisabled = disabled,
  descriptionId,
  inputRef,
  resolveAttachmentPreview,
  editorRef,
  canvasReferenceState,
  focusHint,
  onAttachFiles,
  onDraftAttachmentsChange,
  onStop,
  onResume,
  actionLeading,
  attachmentActions,
  cancelOnDoubleEscape = false,
  attachments = EMPTY_ATTACHMENTS,
  onAddAttachments,
  onRemoveAttachment,
  surface = 'floating',
  cardMinHeight,
  placeholder = 'What would you like to create?',
  inputLabel = 'Ask AI',
  onFocus,
}: AiChatInputProps) {
  const localEditorRef = useRef<AiPromptEditorHandle>(null);
  const bindComposer = useCallback(
    (element: HTMLElement | null) =>
      element
        ? bindComposerFocus(element, () => localEditorRef.current?.focus('end'))
        : undefined,
    [],
  );
  useImperativeHandle(
    editorRef,
    () => ({
      focus: (position) => localEditorRef.current?.focus(position),
      updateCanvasReference: (reference, restoring) =>
        localEditorRef.current?.updateCanvasReference(reference, restoring),
      commitCanvasReference: () =>
        localEditorRef.current?.commitCanvasReference(),
      pruneCanvasReferences: (documentId, readNodeLabel) =>
        localEditorRef.current?.pruneCanvasReferences(
          documentId,
          readNodeLabel,
        ),
      markSubmitted: () => localEditorRef.current?.markSubmitted(),
      insertAttachments: (files) =>
        localEditorRef.current?.insertAttachments(files),
      removeAttachment: (id) =>
        localEditorRef.current?.removeAttachment(id) ?? false,
    }),
    [],
  );
  const lastEscapeAtRef = useRef<number | null>(null);
  const inputPlaceholder = attachments.length ? '' : placeholder;
  const inChat = surface === 'chat';
  const hasContent = Boolean(value.trim()) || attachments.length > 0;
  const primaryAction = hasContent ? 'send' : action;
  const actionLabel = ACTION_LABELS[primaryAction];
  const ActionIcon = primaryAction === 'resume' ? PlaySolid : ChevronRight;
  const canSend =
    !inputDisabled && !submitDisabled && !sendDisabled && hasContent;
  const submit = (delivery?: 'now') => {
    if (primaryAction !== 'send' || !canSend) return;
    localEditorRef.current?.markSubmitted();
    if (delivery) onSubmit?.(value.trim(), delivery);
    else onSubmit?.(value.trim());
  };
  const onGenerationAction = primaryAction === 'resume' ? onResume : onStop;
  const actionDisabled =
    primaryAction === 'send' ? !canSend : onGenerationAction === undefined;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.target instanceof HTMLElement && event.target.closest('button'))
      return;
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
    if (
      onRecallPrompt &&
      (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
      !event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      const editable =
        event.target instanceof Element
          ? (event.target.closest('[contenteditable="true"], textarea') ??
            event.target)
          : null;
      const caret = editable
        ? caretLineEdges(editable)
        : { onFirstLine: true, onLastLine: true };
      if (
        onRecallPrompt(event.key === 'ArrowUp' ? 'backward' : 'forward', caret)
      )
        event.preventDefault();
      return;
    }
    if (event.key === 'ArrowUp') {
      if (!value && previousValue) {
        event.preventDefault();
        onValueChange(previousValue);
      }
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    // A held Enter must not force the queue.
    if (event.repeat) return;
    // Enter once queues a message; Enter again in the emptied composer sends it now.
    if (!hasContent) {
      if (canSendNow && action === 'stop') onSendNow?.();
      return;
    }
    submit(
      (event.metaKey || event.ctrlKey) && action === 'stop' && onSendNow
        ? 'now'
        : undefined,
    );
  };

  const promptInput =
    onAttachFiles || editorRef ? (
      <AiPromptEditor
        value={value}
        inputLabel={inputLabel}
        attachments={attachments}
        resolvePreview={resolveAttachmentPreview}
        onChange={onValueChange}
        onAttachFiles={onAttachFiles}
        onDraftAttachmentsChange={onDraftAttachmentsChange}
        inputRef={localEditorRef}
        canvasReferenceState={canvasReferenceState}
        autoFocus={autoFocus}
        disabled={inputDisabled}
        placeholder={inputPlaceholder}
        descriptionId={descriptionId}
        onKeyDown={onKeyDown}
        onBlur={() => {
          lastEscapeAtRef.current = null;
        }}
      />
    ) : (
      <AiPromptTextarea
        inputRef={inputRef}
        autoFocus={autoFocus}
        disabled={inputDisabled}
        aria-label={inputLabel}
        aria-describedby={descriptionId}
        placeholder={inputPlaceholder}
        value={value}
        onChange={(event) => {
          const text = event.currentTarget.value;
          if (acceptsAgentDraftEdit(value, text)) onValueChange(text);
        }}
        onBlur={() => {
          lastEscapeAtRef.current = null;
        }}
        onKeyDown={onKeyDown}
        className='ai-chat-input-text w-full resize-none bg-transparent text-title leading-6 text-foreground outline-none placeholder:text-foreground/40 disabled:cursor-not-allowed disabled:opacity-60'
      />
    );
  if (surface === 'request-answer')
    return (
      <div
        id={id}
        ref={bindComposer}
        onFocus={onFocus}
        data-agent-request-composer=''
        className='flex min-h-[30px] min-w-0 items-center rounded-md bg-[var(--panel-input-bg)] px-2 text-label font-medium leading-5 text-foreground has-focus-visible:outline-2 has-focus-visible:outline-foreground [&_.ai-prompt-editor]:w-full [&_.ai-prompt-editor]:py-[5px] [&_.ai-prompt-editor]:text-label [&_.ai-prompt-editor]:leading-5'
      >
        {promptInput}
      </div>
    );
  const field = (
    <div className='flex min-h-0 flex-1 flex-col gap-2'>
      {surface === 'floating' && attachments.length > 0 ? (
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
      {surface === 'work-surface' && focusHint ? (
        <div className='ai-chat-input-field'>
          <div className='ai-chat-input-editor'>
            {promptInput}
            {!value && inputPlaceholder ? (
              <span aria-hidden='true' className='ai-chat-input-placeholder'>
                <OverflowFadeText
                  className={`text-title ${PROMPT_GUIDANCE_CLASS} [--overflow-fade-width:16px]`}
                >
                  {inputPlaceholder}
                </OverflowFadeText>
              </span>
            ) : null}
          </div>
          {!value ? (
            <span
              className={`ai-chat-focus-hint text-label ${PROMPT_GUIDANCE_CLASS}`}
            >
              {focusHint}
            </span>
          ) : null}
        </div>
      ) : (
        promptInput
      )}
    </div>
  );
  const attachControls =
    surface !== 'floating' ? (
      <div className='flex shrink-0 items-center gap-1'>
        {onAddAttachments ? (
          <Tooltip label='Add images or files'>
            <button
              type='button'
              disabled={inputDisabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={onAddAttachments}
              className='flex h-6 shrink-0 cursor-pointer items-center rounded-[7px] px-1.5 text-label font-[420] whitespace-nowrap text-app-label-faint transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50'
            >
              Add images or files
            </button>
          </Tooltip>
        ) : null}
        {attachmentActions}
      </div>
    ) : (
      <div className='flex shrink-0 items-center gap-1'>
        {onAddAttachments ? (
          <Tooltip label='Add attachments'>
            <button
              type='button'
              aria-label='Add attachments'
              disabled={inputDisabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={onAddAttachments}
              className='flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[12px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50'
            >
              <Plus aria-hidden='true' size={16} strokeWidth={1.7} />
            </button>
          </Tooltip>
        ) : null}
        {attachmentActions}
      </div>
    );
  const disabledSend = inChat
    ? 'disabled:bg-app-tile disabled:text-app-label-faint'
    : 'disabled:bg-[var(--panel-input-bg)] disabled:text-foreground/35';
  const actionGroup = (
    <div
      role='group'
      aria-label='Composer actions'
      className='flex min-w-0 items-center justify-end gap-2'
    >
      {actionLeading}
      <Tooltip label={actionLabel}>
        <button
          type='button'
          aria-label={actionLabel}
          disabled={actionDisabled}
          onClick={
            primaryAction === 'send' ? () => submit() : onGenerationAction
          }
          className={cn(
            'flex size-[30px] shrink-0 cursor-pointer items-center justify-center bg-app-inverted text-app-inverted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-inverted disabled:cursor-not-allowed',
            inChat ? 'rounded-[6px]' : 'rounded-[12px]',
            primaryAction === 'send'
              ? [disabledSend, 'disabled:opacity-100']
              : 'disabled:opacity-50',
          )}
        >
          {primaryAction === 'stop' ? (
            <span
              aria-hidden='true'
              className='h-2.5 w-2.5 rounded-[2px] bg-current'
            />
          ) : (
            <ActionIcon aria-hidden='true' size={16} strokeWidth={1.5} />
          )}
        </button>
      </Tooltip>
    </div>
  );
  const fieldHeight = attachments.length > 0 ? 'min-h-[192px]' : 'min-h-24';

  if (surface !== 'floating') {
    return (
      <section
        ref={bindComposer}
        id={id}
        aria-label='AI prompt'
        className={cn(
          'relative z-30 flex w-full flex-col',
          inChat && 'ai-chat-input-chat rounded-[16px] bg-app-tile',
        )}
        style={inChat ? undefined : WORK_SURFACE_TRAY_STYLE}
      >
        <div
          className={cn(
            'flex flex-col',
            inChat
              ? 'rounded-[inherit] bg-app-surface px-4 pt-4 pb-3 [box-shadow:var(--app-split-pane-shadow)]'
              : 'min-h-24 gap-2 p-3',
            cardMinHeight !== undefined && 'justify-between',
          )}
          style={
            inChat
              ? undefined
              : { ...WORK_SURFACE_CARD_STYLE, minHeight: cardMinHeight }
          }
        >
          {field}
          <div className='flex min-h-[30px] shrink-0 items-center justify-end gap-2'>
            {actionGroup}
          </div>
        </div>
        {attachments.length === 0 && onAddAttachments && !attachmentActions ? (
          // The whole strip is the one action: its label at the start, a plus
          // where the files will appear, one hover and one click.
          <button
            type='button'
            disabled={inputDisabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onAddAttachments}
            className='flex h-9 w-full min-w-0 cursor-pointer items-center justify-between rounded-b-[inherit] px-3.5 text-label font-[420] whitespace-nowrap text-app-label-faint transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50'
          >
            Add images or files
            <Plus aria-hidden='true' size={16} strokeWidth={1.75} />
          </button>
        ) : (
          <div
            className={cn(
              'flex min-w-0 gap-2 px-2',
              attachments.length > 0
                ? 'items-center py-1.5'
                : 'h-9 items-center',
            )}
          >
            <div className='flex shrink-0'>{attachControls}</div>
            {attachments.length > 0 ? (
              <ul
                aria-label='Attached files'
                // Room above and to the right for each tile's remove control.
                className='ml-auto flex min-w-0 items-center gap-2 overflow-x-auto pt-1.5 pr-1.5 [scrollbar-width:none]'
              >
                {attachments.map((attachment, index) => (
                  <AiAttachmentChip
                    key={attachment.id}
                    attachment={attachment}
                    number={index + 1}
                    resolvePreview={resolveAttachmentPreview}
                    {...(onRemoveAttachment
                      ? {
                          onRemove: (id: string) => {
                            if (
                              !onAttachFiles ||
                              !localEditorRef.current?.removeAttachment(id)
                            )
                              onRemoveAttachment(id);
                          },
                        }
                      : {})}
                  />
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </section>
    );
  }

  return (
    <FloatingContainer
      elementRef={bindComposer}
      as='section'
      id={id}
      aria-label='AI prompt'
      radius={TOOLBAR_SURFACE_RADIUS}
      className={`relative z-30 flex w-full flex-col gap-2 p-3 focus-within:ring-1 focus-within:ring-foreground/15 ${fieldHeight}`}
    >
      {field}
      <div className='flex min-h-[30px] shrink-0 items-center justify-between gap-2'>
        {attachControls}
        {actionGroup}
      </div>
    </FloatingContainer>
  );
}
