import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useAgentChat } from '@/features/agent/hooks/useAgentChat';
import type { UseAgentChatInput } from '@/features/agent/hooks/useAgentChatCore';
import { useAgentLookImage } from '@/features/agent/queries/useAgentLookImage';
import { AgentChat } from '@/features/editor/ui/agent-chat/AgentChat';
import { getClientHost } from '@/platform';

function containsViewportPosition(
  element: HTMLElement | null,
  position: Readonly<{ x: number; y: number }>,
): boolean {
  if (!element) return false;
  const bounds = element.getBoundingClientRect();
  return (
    position.x >= bounds.left &&
    position.x <= bounds.right &&
    position.y >= bounds.top &&
    position.y <= bounds.bottom
  );
}

function LookImage({
  sessionId,
  assetRef,
}: {
  sessionId: string | null;
  assetRef: string;
}) {
  const image = useAgentLookImage(sessionId, assetRef);
  return <AgentChat.LookThumbnail src={image.data ?? null} />;
}

/** The editor panel owns the presentation; the session hook owns its server state. */
export function AgentChatPanel(input: UseAgentChatInput) {
  const chat = useAgentChat(input);
  const panelRef = useRef<HTMLElement>(null);
  const [dropActive, setDropActive] = useState(false);
  const addPickedFiles = chat.actions.addPickedFiles;

  useMountEffect(() => {
    const fileHost = getClientHost().files;
    if (!fileHost.subscribeLocalFileDrag) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void fileHost
      .subscribeLocalFileDrag((event) => {
        if (!active) return;
        if (event.type === 'leave') {
          setDropActive(false);
          return;
        }
        const inside = containsViewportPosition(
          panelRef.current,
          event.position,
        );
        if (event.type === 'drop') {
          setDropActive(false);
          if (inside) addPickedFiles(event.picked ?? []);
          return;
        }
        setDropActive(inside);
      })
      .then(
        (stop) => {
          if (active) unsubscribe = stop;
          else stop();
        },
        () => undefined,
      );
    return () => {
      active = false;
      unsubscribe?.();
    };
  });
  return (
    <section
      ref={panelRef}
      aria-label='AI conversation'
      className='relative flex min-h-0 flex-1 flex-col bg-app-surface'
    >
      <AgentChat.Provider
        value={{
          ...chat,
          meta: {
            ...chat.meta,
            renderLookImage: (assetRef) => (
              <LookImage sessionId={input.sessionId} assetRef={assetRef} />
            ),
          },
        }}
      >
        <AgentChat.Timeline key={input.sessionId ?? 'draft'} />
        <div className='shrink-0 bg-app-surface px-3 pb-3 pt-3'>
          <AgentChat.Composer />
        </div>
      </AgentChat.Provider>
      {dropActive ? (
        <div
          role='status'
          aria-label='Drop files to attach'
          className='pointer-events-none absolute inset-2 z-[70] flex items-center justify-center rounded-xl border-2 border-dashed border-foreground bg-app-surface-bg'
        >
          <span className='rounded-[12px] bg-app-inverted px-4 py-2 text-title font-medium text-app-inverted-foreground'>
            Drop files to attach
          </span>
        </div>
      ) : null}
    </section>
  );
}
