import { useRef, useState } from 'react';
import type { AgentModelSummary } from '@repo/api-contracts';
import { Select } from '@repo/ui-kit/inputs/Select';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { DesignRunPanel } from '@/features/design-agent/ui/DesignRunPanel';
import { useDesignRunWorkspacePanel } from '@/features/design-agent/DesignRunWorkspaceProvider';
import { AiChatInput } from '@/features/editor/ui/ai';
import { AiChatTranscript } from './AiChatTranscript';

export interface AiChatSpaceProps {
  task: AiTask;
  availableModels: readonly AgentModelSummary[];
  onSelectModel(model: string): void;
  onRecordPrompt(content: string): void;
}

export function AiChatSpace({
  task,
  availableModels,
  onSelectModel,
  onRecordPrompt,
}: AiChatSpaceProps) {
  const designRun = useDesignRunWorkspacePanel();
  const [value, setValue] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const modelSelectionDisabled =
    availableModels.length === 0 || task.messages.length > 0;

  const handleSubmit = (content: string) => {
    onRecordPrompt(content);
    setValue('');
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView?.({ block: 'end' });
    });
  };

  return (
    <div className='relative flex h-full min-h-0 flex-col bg-app-surface'>
      <AiChatTranscript messages={task.messages} endRef={bottomRef} />
      {designRun === null ? null : <DesignRunPanel {...designRun} />}
      <div className='shrink-0 px-3 pb-3 pt-2'>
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
          autoFocus
        />
      </div>
    </div>
  );
}
