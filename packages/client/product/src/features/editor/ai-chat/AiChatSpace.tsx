import { useRef, useState } from 'react';
import type { AgentModelSummary } from '@repo/api-contracts';
import { Select } from '@repo/ui-kit/inputs/Select';
import { getClientHost } from '@/platform/clientHostRegistry';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { AiChatInput } from '@/features/editor/ui/ai';
import { LiveDraftStatus, type LiveDraftStateV1 } from '@/features/live-draft';
import { AiChatTranscript } from './AiChatTranscript';
import { attachmentFromLocalFile, mergeAttachments } from './attachmentModel';

export interface AiChatSpaceProps {
  task: AiTask;
  availableModels: readonly AgentModelSummary[];
  onSelectModel(model: string): void;
  onRecordPrompt(
    content: string,
    attachments: readonly AiAttachmentRef[],
  ): void;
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
    start(prompt: string, model: string): boolean;
    finish(): void;
    cancel(): void;
  }>;
}

export function AiChatSpace({
  task,
  availableModels,
  onSelectModel,
  onRecordPrompt,
  draft,
}: AiChatSpaceProps) {
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>(
    [],
  );
  const bottomRef = useRef<HTMLDivElement>(null);
  const drafting = draft?.state.kind === 'drafting';
  const ready = draft?.state.kind === 'ready';
  const pickLocalFiles = getClientHost().files.pickLocalFiles;
  const modelSelectionDisabled =
    availableModels.length === 0 ||
    task.messages.length > 0 ||
    drafting ||
    ready;

  const handleAddAttachments = async () => {
    if (!pickLocalFiles) return;
    try {
      const selected = (await pickLocalFiles()).map(attachmentFromLocalFile);
      setAttachments((current) => mergeAttachments(current, selected));
    } catch {
      // Closing or failing the native picker leaves the composer untouched.
    }
  };

  const handleRemoveAttachment = (attachmentId: string) => {
    setAttachments((current) =>
      current.filter((attachment) => attachment.id !== attachmentId),
    );
  };

  const handleSubmit = (content: string) => {
    const accepted = draft?.start(content, task.selectedModel) ?? true;
    if (!accepted) return;
    onRecordPrompt(content, attachments);
    setValue('');
    setAttachments([]);
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView?.({ block: 'end' });
    });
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
          action={drafting ? 'stop' : 'send'}
          onStop={draft?.cancel}
          inputDisabled={ready}
          submitDisabled={ready}
          attachments={attachments}
          onAddAttachments={pickLocalFiles ? handleAddAttachments : undefined}
          onRemoveAttachment={handleRemoveAttachment}
          autoFocus
        />
      </div>
    </div>
  );
}
