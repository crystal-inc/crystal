import { useRef, useState } from 'react';
import type { AgentModelSummary } from '@repo/api-contracts';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { AiChatInput } from '@/features/editor/ui/ai';
import { LiveDraftStatus, type LiveDraftStateV1 } from '@/features/live-draft';
import { AiChatTranscript } from './AiChatTranscript';

export interface AiChatSpaceProps {
  task: AiTask;
  availableModels: readonly AgentModelSummary[];
  onSelectModel(model: string): void;
  onPersistDraftPrompt(content: string): Promise<boolean> | boolean;
  onSubmitConversationPrompt(content: string): Promise<boolean> | boolean;
  /**
   * The live draft, when this build can run one. Absent means the panel is chat only — the draft
   * route answers 403 outside development, so a production surface that offered generation would be
   * promising something that cannot happen.
   *
   * Passed in rather than started here: the run must outlive both this component (which is keyed by
   * task id, so switching tasks remounts it) and the panel being closed. A draft projects onto the
   * CANVAS, so it has to keep going while the user looks at their document.
   */
  readonly draft?: Readonly<{
    state: LiveDraftStateV1;
    /** Pure availability preflight; it never starts provider work. */
    canStart: boolean;
    start(prompt: string, model: string): boolean;
    finish(): void;
    cancel(): void;
  }>;
}

export function AiChatSpace({
  task,
  availableModels,
  onSelectModel,
  onPersistDraftPrompt,
  onSubmitConversationPrompt,
  draft,
}: AiChatSpaceProps) {
  const [value, setValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const conversationState = task.conversationState;
  const conversationBlocksSubmission = conversationState?.canSubmit === false;
  const submissionDisabled =
    submitting ||
    conversationBlocksSubmission ||
    draft?.canStart === false ||
    draft?.state.kind === 'drafting' ||
    draft?.state.kind === 'ready';
  const modelSelectionDisabled =
    availableModels.length === 0 ||
    task.messages.length > 0 ||
    submissionDisabled;

  const handleSubmit = async (content: string) => {
    setSubmitting(true);
    setSubmissionError(null);
    try {
      const accepted = draft
        ? await onPersistDraftPrompt(content)
        : await onSubmitConversationPrompt(content);
      if (accepted === false) return;
      if (draft && !draft.start(content, task.selectedModel)) return;
      setValue('');
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView?.({ block: 'end' });
      });
    } catch (error) {
      setSubmissionError(
        error instanceof Error
          ? error.message
          : 'Conversation could not be saved',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className='relative flex h-full min-h-0 flex-col bg-app-surface'>
      <AiChatTranscript messages={task.messages} endRef={bottomRef} />
      <div className='shrink-0 px-3 pb-3 pt-2'>
        {/* `import.meta.env.DEV` and not the prop alone: a runtime prop keeps the
            reference live, so the status UI would ship to production even though it
            could never render. As a build-time constant the branch is unreachable
            and Rollup drops the component. */}
        {import.meta.env.DEV && draft ? (
          <div className='pb-2'>
            <LiveDraftStatus
              state={draft.state}
              onFinish={draft.finish}
              onCancel={draft.cancel}
            />
          </div>
        ) : null}
        {submissionError ? (
          <p role='alert' className='pb-2 text-section-label text-danger'>
            {submissionError}
          </p>
        ) : null}
        {conversationState ? (
          <p
            role={conversationState.kind === 'pending' ? 'status' : 'alert'}
            className='pb-2 text-section-label text-foreground-muted'
          >
            {conversationState.message}
          </p>
        ) : null}
        <div className='pb-2'>
          <Select
            aria-label='AI model'
            value={task.selectedModel}
            onChange={onSelectModel}
            options={availableModels.map((model) => ({
              value: model.id,
              label: model.displayName,
            }))}
            disabled={modelSelectionDisabled}
            className='w-40'
          />
        </div>
        <AiChatInput
          id='editor-ai-chat-composer'
          value={value}
          onValueChange={setValue}
          onSubmit={handleSubmit}
          disabled={submissionDisabled}
          autoFocus
        />
      </div>
    </div>
  );
}
