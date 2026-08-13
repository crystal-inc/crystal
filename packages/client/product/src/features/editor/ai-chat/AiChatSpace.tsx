import { useRef, useState } from 'react';
import type { AiTask } from '@/features/editor/templates/primary/WorkSpaceContext';
import { AiChatInput } from '@/features/editor/ui/ai';
import { AiChatHeader } from './AiChatHeader';
import { AiChatTranscript } from './AiChatTranscript';

export interface AiChatSpaceProps {
  task: AiTask;
  onRename(title: string): void;
  onDuplicate(): void;
  onDelete(): void;
  onSendMessage(content: string): void;
}

export function AiChatSpace({
  task,
  onRename,
  onDuplicate,
  onDelete,
  onSendMessage,
}: AiChatSpaceProps) {
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const handleSubmit = (content: string) => {
    onSendMessage(content);
    setDraft('');
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ block: 'end' });
    });
  };

  return (
    <div className='flex h-full min-h-0 flex-col bg-app-surface'>
      <AiChatHeader
        task={task}
        onRename={onRename}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
      />
      <AiChatTranscript messages={task.messages} endRef={bottomRef} />
      <div className='shrink-0 px-3 pb-3 pt-2'>
        <AiChatInput
          id='editor-ai-chat-composer'
          value={draft}
          onValueChange={setDraft}
          onSubmit={handleSubmit}
          autoFocus
        />
      </div>
    </div>
  );
}
