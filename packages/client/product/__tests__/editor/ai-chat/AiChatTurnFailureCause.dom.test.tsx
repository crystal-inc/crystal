import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import { conversationToAiTask } from '@/features/conversations';
import { createConversationApplication } from '@/features/conversations/application/createConversationApplication';
import { InMemoryConversationRepository } from '@/features/conversations/repository/InMemoryConversationRepository';
import { AiChatSpace } from '@/features/editor/ai-chat';
import { renderWithDoc } from '../../_test-utils';

afterEach(cleanup);

const CRYSTAL_MODEL: AgentModelSummary = {
  id: 'crystal:google-vertex:gemini-2.5-flash',
  displayName: 'Gemini 2.5 Flash',
  executionLocation: 'crystal',
  availability: 'available',
};

async function failedConversation(
  failureCode: 'design-run-failed' | 'model-timeout',
) {
  const application = createConversationApplication(
    new InMemoryConversationRepository(),
    {
      now: () => 100,
      generateId: () => `id-${crypto.randomUUID()}`,
      runtime: {
        async completeTurn() {
          return {
            kind: 'failed',
            continuationReference: 'opaque-reference',
            failureCode,
          };
        },
      },
    },
  );
  return application.sendMessage({
    conversationId: 'conversation-1',
    workspaceId: 'workspace-1',
    canvasTargetId: 'page-1',
    selectedModel: CRYSTAL_MODEL.id,
    text: 'Zaprojektuj ekran logowania',
  });
}

describe('a failed turn names its cause', () => {
  it.each([
    ['design-run-failed', 'Projekt nie powstał'],
    ['model-timeout', 'Model AI nie odpowiedział na czas'],
  ] as const)(
    'shows the %s cause in the conversation instead of a generic failure',
    async (failureCode, cause) => {
      const conversation = await failedConversation(failureCode);
      // The stored record carries the stable code, never the sentence.
      expect(conversation.turns[0]?.error).toBe(`turn-failure:${failureCode}`);

      await renderWithDoc(
        <AiChatSpace
          task={conversationToAiTask(conversation)}
          availableModels={[CRYSTAL_MODEL]}
          onSelectModel={vi.fn()}
          onSendMessage={vi.fn(async () => true)}
        />,
      );

      const transcript = screen.getByRole('log', { name: 'Conversation' });
      const alert = within(transcript).getByRole('alert');
      expect(alert.textContent).toContain(cause);
      expect(alert.textContent).not.toContain(failureCode);
      expect(
        within(alert).getByRole('button', { name: 'Spróbuj ponownie' }),
      ).toBeTruthy();
    },
  );
});
