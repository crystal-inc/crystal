import { useRef, useState } from 'react';
import type { AgentModelSummary } from '@repo/api-contracts';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import {
  DesignRunPanel,
  type DesignRunPanelProps,
} from '@/features/design-agent/ui/DesignRunPanel';
import { AiChatInput } from '@/features/editor/ui/ai';
import { LiveDraftStatus, type LiveDraftStateV1 } from '@/features/live-draft';
import { AiChatTranscript } from './AiChatTranscript';

export interface AiChatSpaceProps {
  task: AiTask;
  availableModels: readonly AgentModelSummary[];
  onSelectModel(model: string): void;
  onRecordPrompt(content: string): void;
  /** Durable v2 design generation. Its start input intentionally has no model. */
  readonly designRun?: DesignRunPanelProps;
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
  designRun,
  draft,
}: AiChatSpaceProps) {
  const [value, setValue] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const submissionDisabled =
    draft?.state.kind === 'drafting' || draft?.state.kind === 'ready';
  const modelSelectionDisabled =
    availableModels.length === 0 ||
    task.messages.length > 0 ||
    submissionDisabled;

  const handleSubmit = (content: string) => {
    const accepted = draft?.start(content, task.selectedModel) ?? true;
    if (!accepted) return;
    onRecordPrompt(content);
    setValue('');
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView?.({ block: 'end' });
    });
  };

  return (
    <div className='relative flex h-full min-h-0 flex-col bg-app-surface'>
      <AiChatTranscript messages={task.messages} endRef={bottomRef} />
      {designRun === undefined ? null : <DesignRunPanel {...designRun} />}
      <div className='shrink-0 px-3 pb-3 pt-2'>
        {draft ? (
          <div className='pb-2'>
            <LiveDraftStatus
              state={draft.state}
              onFinish={draft.finish}
              onCancel={draft.cancel}
            />
          </div>
        ) : null}
        <div className='pb-2'>
          <div className='pb-1 text-label text-foreground-secondary'>
            Chat model
          </div>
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
