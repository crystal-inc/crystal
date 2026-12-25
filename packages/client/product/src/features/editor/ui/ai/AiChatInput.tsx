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
import { ACTIVE_SURFACE_CLASS } from '@repo/ui-kit/buttons/activeSurface';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { ChevronRight, PlaySolid, Plus } from '@repo/ui-kit/icons';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { AiAttachmentChip } from './AiAttachmentChip';
import { caretLineEdges } from './composer/caretLineEdges';
import { TOOLBAR_SURFACE_RADIUS } from '../toolbar/metrics';
import {
  PROMPT_CARD_CLASS,
  PROMPT_TRAY_CLASS,
} from '@/shared/styles/promptSurface';
import {
  WORK_SURFACE_CARD_CLASS,
  WORK_SURFACE_TRAY_CLASS,
} from '@/shared/app-shell/workSurfaceCard';

const EMPTY_ATTACHMENTS: readonly AiAttachmentRef[] = [];
const DOUBLE_ESCAPE_WINDOW_MS = 700;
const ACTION_LABELS = {
  send: 'Send',
  stop: 'Stop generation',
  resume: 'Resume generation',
};

/** Surface hosting the composer in the editor. */
export type AiChatInputSurface = 'work-surface' | 'chat' | 'request-answer';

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

/** The multiline prompt an agent is written to in, on the surface that hosts it. */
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
  surface = 'work-surface',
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
        className={cn(
          'flex min-h-[30px] min-w-0 items-center rounded-md px-2 text-label font-medium leading-5 text-foreground has-focus-visible:outline-2 has-focus-visible:outline-foreground [&_.ai-prompt-editor]:w-full [&_.ai-prompt-editor]:py-[5px] [&_.ai-prompt-editor]:text-label [&_.ai-prompt-editor]:leading-5',
          FIELD_SURFACE_CLASS,
        )}
      >
        {promptInput}
      </div>
    );
  const field = (
    <div className='flex min-h-0 flex-1 flex-col gap-2'>{promptInput}</div>
  );
  const attachControls = (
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
  );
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
            'flex size-[30px] shrink-0 cursor-pointer items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-inverted disabled:cursor-not-allowed',
            inChat ? 'rounded-[8px]' : 'rounded-[6px]',
            ACTIVE_SURFACE_CLASS,
            primaryAction === 'send'
              ? 'disabled:[background:var(--app-field-bg)] disabled:text-app-label-faint disabled:opacity-100 disabled:[box-shadow:var(--app-control-shadow)]'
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

  return (
    <section
      ref={bindComposer}
      id={id}
      aria-label='AI prompt'
      className={cn(
        'relative z-30 flex w-full flex-col',
        inChat
          ? ['ai-chat-input-chat', PROMPT_TRAY_CLASS]
          : ['ai-chat-input-work-surface', WORK_SURFACE_TRAY_CLASS],
      )}
      style={inChat ? { borderRadius: TOOLBAR_SURFACE_RADIUS } : undefined}
    >
      <div
        className={cn(
          'flex flex-col',
          inChat
            ? ['gap-1 rounded-[inherit] p-2', PROMPT_CARD_CLASS]
            : ['min-h-24 gap-2 p-3', WORK_SURFACE_CARD_CLASS],
          cardMinHeight !== undefined && 'justify-between',
        )}
        style={inChat ? undefined : { minHeight: cardMinHeight }}
      >
        {inChat ? <div className='flex px-1 pt-1'>{field}</div> : field}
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
          className='flex h-9 w-full min-w-0 cursor-pointer items-center justify-between rounded-b-[inherit] px-3 text-label font-normal whitespace-nowrap text-app-label-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed disabled:opacity-50'
        >
          Add images or files
          <Plus aria-hidden='true' size={16} strokeWidth={1.75} />
        </button>
      ) : (
        <div
          className={cn(
            'flex min-w-0 gap-2',
            // The plus starts where the prompt's text does.
            inChat ? 'px-1' : 'px-2',
            attachments.length > 0 ? 'items-center py-1.5' : 'h-9 items-center',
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
