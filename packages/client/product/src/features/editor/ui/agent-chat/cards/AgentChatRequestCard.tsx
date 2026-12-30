import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import {
  useCallback,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  AGENT_REQUEST_LIMITS,
  type AgentUserAnswer,
} from '@repo/api-contracts';
import { isInputTarget } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Hand } from '@repo/ui-kit/icons';
import type { AgentChatItemView } from '@/features/agent/domain/agentChatView';
import { agentRequestImageAttachments } from '@/features/agent/domain/agentAttachments';
import { agentMessageText } from '@/features/agent/domain/agentDraft';
import {
  agentRequestChoices,
  agentRequestSubjectBlock,
} from '@/features/agent/domain/agentRequestPresentation';
import { useAgentRequestAnswer } from '@/features/agent/hooks/useAgentRequestAnswer';
import {
  AGENT_REQUEST_OTHER_ANSWER_LABEL,
  agentRequestHeader,
  agentRequestQuestion,
} from '@/features/ai-agent/domain/aiNotices';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { AiChatInput } from '../../ai/AiChatInput';
import type { AiPromptEditorHandle } from '../../ai/composer/AiPromptEditor';
import { useAgentChatMessages } from '../AgentChatContext';

type RequestItem = Extract<AgentChatItemView, { kind: 'request' }>;

function OtherAnswer({
  disabled,
  send,
}: {
  disabled: boolean;
  send(answer: AgentUserAnswer, attachments?: readonly AiAttachmentRef[]): void;
}) {
  const { meta } = useAgentChatMessages();
  const id = useId();
  const requestComposer = meta.requestComposer;
  const editorRef = useCallback(
    (editor: AiPromptEditorHandle | null) =>
      editor ? requestComposer?.register(id, editor) : undefined,
    [id, requestComposer],
  );
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>(
    [],
  );
  const text = agentMessageText(value, []).trim();
  const tooManyImages =
    attachments.length > AGENT_REQUEST_LIMITS.answerAttachments;
  return (
    <AiChatInput
      id={id}
      surface='request-answer'
      autoFocus
      value={value}
      onValueChange={setValue}
      inputLabel={AGENT_REQUEST_OTHER_ANSWER_LABEL}
      placeholder={AGENT_REQUEST_OTHER_ANSWER_LABEL}
      inputDisabled={disabled}
      submitDisabled={
        text.length > AGENT_REQUEST_LIMITS.answerText || tooManyImages
      }
      onSubmit={() =>
        attachments.length
          ? send({ kind: 'text', text }, attachments)
          : send({ kind: 'text', text })
      }
      attachments={attachments}
      onAttachFiles={agentRequestImageAttachments}
      onDraftAttachmentsChange={setAttachments}
      editorRef={editorRef}
      onFocus={() => requestComposer?.activate(id)}
      resolveAttachmentPreview={meta.resolveAttachmentPreview}
    />
  );
}

/** One pending approval or question, with answers supplied by the session context. */
export function AgentChatRequestCard({ item }: { item: RequestItem }) {
  const { actions } = useAgentChatMessages();
  const headingId = useId();
  const firstAnswer = useRef<HTMLButtonElement>(null);
  const restoreChoiceFocus = useRef(false);
  const { state, submit } = useAgentRequestAnswer(
    item.requestId,
    actions.answerRequest,
  );
  const [editing, setEditing] = useState(false);
  const { request } = item;
  const choices = agentRequestChoices(request, item.answers);
  const block = agentRequestSubjectBlock(request);

  useMountEffect(() => {
    const button = firstAnswer.current;
    if (button && !isInputTarget(button.ownerDocument.activeElement))
      button.focus({ preventScroll: true });
  });

  const choose = (answer: AgentUserAnswer | null) => {
    if (answer) submit(answer);
    else setEditing(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.repeat ||
      state !== 'ready'
    )
      return;
    if (editing) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        restoreChoiceFocus.current = true;
        setEditing(false);
      }
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (!/^[1-9]$/.test(event.key)) return;
    const choice = choices[Number(event.key) - 1];
    if (!choice) return;
    event.preventDefault();
    event.stopPropagation();
    choose(choice.answer);
  };

  if (state === 'settled') return null;
  const disabled = !actions.answerRequest || state === 'sending';
  return (
    <section
      role='group'
      aria-labelledby={headingId}
      aria-busy={state === 'sending'}
      onKeyDown={onKeyDown}
      className={`flex w-full min-w-0 flex-col gap-2 rounded-[12px] p-3.5 text-label leading-5 ${FIELD_SURFACE_CLASS}`}
    >
      <div
        id={headingId}
        className='flex items-center gap-1.5 text-app-label-muted'
      >
        <Hand size={14} strokeWidth={1.6} aria-hidden='true' />
        {agentRequestHeader(item.agentName)}
      </div>
      <div className='font-medium text-foreground'>
        {agentRequestQuestion(request)}
      </div>
      {block !== null ? (
        <pre className='w-full whitespace-pre-wrap break-all rounded-md bg-[var(--panel-input-bg)] px-2 py-0.5 font-mono text-label leading-4'>
          {block}
        </pre>
      ) : null}
      {editing ? (
        <OtherAnswer disabled={disabled} send={submit} />
      ) : (
        <div className='flex flex-col gap-1'>
          {choices.map((choice, index) => (
            <Button
              key={choice.key}
              ref={
                choice.answer === null
                  ? (button) => {
                      if (index === 0) firstAnswer.current = button;
                      if (button && restoreChoiceFocus.current) {
                        restoreChoiceFocus.current = false;
                        button.focus({ preventScroll: true });
                      }
                    }
                  : index === 0
                    ? firstAnswer
                    : undefined
              }
              variant='default'
              aria-label={`${index + 1} ${choice.label}`}
              className='w-full justify-start text-left focus-visible:outline-2 focus-visible:outline-foreground'
              disabled={disabled}
              onClick={() => choose(choice.answer)}
            >
              <span className='text-app-label-muted'>{index + 1}</span>
              {choice.label}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
