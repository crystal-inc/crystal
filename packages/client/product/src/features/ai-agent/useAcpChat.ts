/**
 * Delivery of chat turns to the ACP agent, one session per task.
 *
 * This is where the AI domain lives, so the editor template stays what it is
 * meant to be — a layout that owns its message list and knows nothing about
 * providers, sessions or protocol failure modes. Swapping the template must not
 * take AI chat with it.
 *
 * A session is created on the first turn of a task and reused after, so the
 * agent keeps its own conversation history; switching tasks switches sessions.
 */

import { useCallback, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  createAcpChatSession,
  type AcpChatSession,
  type AcpUnavailableReason,
} from './acpChatSession';

/** The agent every chat task talks to. One provider today; a picker later. */
const CHAT_PROVIDER_ID = 'acp:claude-code';

const UNAVAILABLE_MESSAGE: Record<AcpUnavailableReason, string> = {
  'no-agent-host':
    'AI chat runs an agent CLI on your machine, which the desktop app can do and the browser cannot. Open Crystal in the desktop app to use it.',
  'unknown-provider': 'That chat provider is not available in this build.',
};

export interface AcpChat {
  /**
   * Send one user turn for `taskId`. Reply text arrives through `onText` as it
   * streams; an unavailable agent or a failed turn arrives the same way, so the
   * caller has one place to render an answer.
   */
  send(taskId: string, text: string, onText: (delta: string) => void): void;
  /** Drop a task's session — the conversation is gone. */
  end(taskId: string): void;
}

export function useAcpChat(): AcpChat {
  const sessions = useRef(new Map<string, AcpChatSession>());

  // Sessions hold a live agent subprocess, so leaving the editor must stop them
  // rather than leave one running per task.
  useMountEffect(() => () => {
    for (const session of sessions.current.values()) session.dispose();
    sessions.current.clear();
  });

  const end = useCallback((taskId: string) => {
    sessions.current.get(taskId)?.dispose();
    sessions.current.delete(taskId);
  }, []);

  const send = useCallback(
    (taskId: string, text: string, onText: (delta: string) => void) => {
      void (async () => {
        try {
          let session = sessions.current.get(taskId);
          if (!session) {
            const created = await createAcpChatSession(CHAT_PROVIDER_ID);
            if (typeof created === 'string') {
              // Not an error the user caused, so it reads as a reply rather
              // than a failure toast.
              onText(UNAVAILABLE_MESSAGE[created]);
              return;
            }
            session = created;
            sessions.current.set(taskId, session);
          }
          await session.send(text, onText);
        } catch (error: unknown) {
          onText(
            `\n\n${error instanceof Error ? error.message : String(error)}`,
          );
        }
      })();
    },
    [],
  );

  return { send, end };
}
