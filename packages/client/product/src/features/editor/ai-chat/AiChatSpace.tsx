import { useRef, useState } from 'react';
import type { AiTask } from '@/features/editor/templates/primary/WorkSpaceContext';
import { AiChatInput } from '@/features/editor/ui/ai';
import { AcpPermissionModal } from '@/features/ai-agent/AcpPermissionModal';
import { AiChatTranscript } from './AiChatTranscript';

export interface AiChatSpaceProps {
  task: AiTask;
  onSendMessage(content: string): void;
}

export function AiChatSpace({ task, onSendMessage }: AiChatSpaceProps) {
  const [draft, setDraft] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const handleSubmit = (content: string) => {
    onSendMessage(content);
    setDraft('');
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView?.({ block: 'end' });
    });
  };

  return (
    // `relative` anchors the permission overlay below.
    <div className='relative flex h-full min-h-0 flex-col bg-app-surface'>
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
      {/* The agent asks before each tool call, and an unanswered request is
          auto-rejected after a timeout — so without this the agent can talk but
          can never touch the scene. */}
      <AcpPermissionModal />
    </div>
  );
}
