import { useAgentChat } from '@/features/agent/hooks/useAgentChat';
import type { UseAgentChatInput } from '@/features/agent/hooks/useAgentChatCore';
import { useAgentLookImage } from '@/features/agent/queries/useAgentLookImage';
import { AgentChat } from '@/features/editor/ui/agent-chat/AgentChat';

function LookImage({ sessionId, assetRef }: { sessionId: string | null; assetRef: string }) {
  const image = useAgentLookImage(sessionId, assetRef);
  return <AgentChat.LookThumbnail src={image.data ?? null} />;
}

/** The editor panel owns the presentation; the session hook owns its server state. */
export function AgentChatPanel(input: UseAgentChatInput) {
  const chat = useAgentChat(input);
  return (
    <section aria-label='AI conversation' className='flex min-h-0 flex-1 flex-col'>
      <AgentChat.Provider value={{
        ...chat,
        meta: {
          ...chat.meta,
          renderLookImage: (assetRef) => <LookImage sessionId={input.sessionId} assetRef={assetRef} />,
        },
      }}>
        <AgentChat.Timeline />
        <AgentChat.Composer />
      </AgentChat.Provider>
    </section>
  );
}
