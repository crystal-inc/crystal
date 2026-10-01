import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentAvailabilityDiagnostic,
  AgentModelSummary,
} from '@repo/api-contracts';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { conversationToAiTask } from '@/features/conversations';
import { AiChatSpace } from '@/features/editor/ai-chat';
import { renderWithDoc } from '../../_test-utils';

afterEach(cleanup);

const CRYSTAL_MODEL: AgentModelSummary = {
  id: 'gemini-2.5-flash',
  displayName: 'gemini-2.5-flash',
  executionLocation: 'crystal',
  availability: 'available',
};

const UNAVAILABLE_LOCAL_MODEL: AgentModelSummary = {
  id: 'codex-local',
  displayName: 'Codex (lokalnie)',
  executionLocation: 'device',
  availability: 'unavailable',
  unavailableReason: 'agent.provider-not-authenticated',
};

/** What `aiExecutionService.discover()` adds on a host with no local executor. */
const WEB_DIAGNOSTICS: readonly AgentAvailabilityDiagnostic[] = [
  {
    code: 'agent.device-required',
    message: 'Local AI requires the macOS app.',
  },
];

const EMPTY_TASK: AiTask = {
  id: 'task-1',
  title: 'Untitled task',
  selectedModel: CRYSTAL_MODEL.id,
  messages: [],
};

const TASK_WITH_PROMPT: AiTask = {
  ...EMPTY_TASK,
  messages: [
    {
      id: 'message-user',
      turnId: 'turn-1',
      role: 'user',
      content: 'Zaprojektuj ekran logowania',
    },
  ],
};

function composerNotices() {
  const composer = screen.getByRole('region', { name: 'AI prompt' });
  const section = composer.parentElement!;
  return [
    ...within(section).queryAllByRole('status'),
    ...within(section).queryAllByRole('alert'),
  ];
}

describe('AI composer notices', () => {
  it('shows no local-AI notice on the web while a Crystal model is selected', async () => {
    const user = userEvent.setup();
    await renderWithDoc(
      <AiChatSpace
        task={EMPTY_TASK}
        availableModels={[CRYSTAL_MODEL]}
        agentAvailabilityDiagnostics={WEB_DIAGNOSTICS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );

    expect(composerNotices()).toEqual([]);
    expect(screen.queryByText(/macOS/)).toBeNull();

    // The explanation lives only in the picker, under the empty local group.
    await user.click(screen.getByRole('combobox', { name: 'AI model' }));
    const list = screen.getByRole('listbox');
    expect(within(list).getByText('Na tym urządzeniu')).toBeTruthy();
    expect(
      within(list).getByText('Dostępne w aplikacji Crystal na macOS.'),
    ).toBeTruthy();
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['gemini-2.5-flash']);
  });

  it('warns once, above the composer, when the conversation model cannot run', async () => {
    await renderWithDoc(
      <AiChatSpace
        task={{ ...EMPTY_TASK, selectedModel: UNAVAILABLE_LOCAL_MODEL.id }}
        availableModels={[CRYSTAL_MODEL, UNAVAILABLE_LOCAL_MODEL]}
        agentAvailabilityDiagnostics={[
          {
            code: 'agent.provider-not-authenticated',
            message: 'Provider CLI is not signed in.',
          },
        ]}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );

    const notices = composerNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0]!.getAttribute('role')).toBe('status');
    expect(notices[0]!.textContent).toBe(
      'Codex (lokalnie) jest niedostępny. Zaloguj się w lokalnym CLI tego dostawcy.',
    );
    // The raw diagnostic text never reaches the UI.
    expect(screen.queryByText(/Provider CLI is not signed in/)).toBeNull();
  });

  it('offers a retry on a turn that failed in flight and resends the last prompt', async () => {
    const user = userEvent.setup();
    const reset = vi.fn();
    const onSendMessage = vi.fn(async () => true);
    await renderWithDoc(
      <AiChatSpace
        task={TASK_WITH_PROMPT}
        availableModels={[CRYSTAL_MODEL]}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
        agentRun={{
          state: {
            kind: 'failed',
            projection: null,
            message: 'Serwer Crystal jest chwilowo niedostępny.',
          },
          reset,
        }}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(
      'Serwer Crystal jest chwilowo niedostępny.',
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Niewysłany szkic',
    );
    await user.click(
      within(alert).getByRole('button', { name: 'Spróbuj ponownie' }),
    );

    expect(reset).toHaveBeenCalledOnce();
    expect(onSendMessage).toHaveBeenCalledWith('Zaprojektuj ekran logowania');
    // Retrying never touches what the user is typing.
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .value,
    ).toBe('Niewysłany szkic');
  });

  it('offers a retry on the latest failed turn of a reopened conversation', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn(async () => true);
    const task = conversationToAiTask({
      version: 1,
      id: 'reopened',
      workspaceId: 'workspace-1',
      title: 'Reopened',
      selectedModel: CRYSTAL_MODEL.id,
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'active',
      continuationReference: 'opaque-reference',
      turns: [
        {
          id: 'turn-1',
          status: 'failed',
          createdAt: 2,
          error: 'The agent could not complete this turn',
          entries: [
            {
              kind: 'user-message',
              id: 'message-1',
              createdAt: 2,
              text: 'Dodaj stopkę',
            },
          ],
        },
      ],
    });
    await renderWithDoc(
      <AiChatSpace
        task={task}
        availableModels={[CRYSTAL_MODEL]}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
      />,
    );

    const transcript = screen.getByRole('log', { name: 'Conversation' });
    const alert = within(transcript).getByRole('alert');
    expect(alert.textContent).toContain('Agent nie ukończył tej odpowiedzi.');
    await user.click(
      within(alert).getByRole('button', { name: 'Spróbuj ponownie' }),
    );
    expect(onSendMessage).toHaveBeenCalledWith('Dodaj stopkę');
  });

  it('reports a model catalog that failed to load and reloads it on request', async () => {
    const user = userEvent.setup();
    const onReloadModels = vi.fn();
    await renderWithDoc(
      <AiChatSpace
        task={EMPTY_TASK}
        availableModels={[]}
        modelCatalogStatus='error'
        onReloadModels={onReloadModels}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );

    const notices = composerNotices();
    // One cause, one notice: the missing selected model is not reported too.
    expect(notices).toHaveLength(1);
    expect(notices[0]!.getAttribute('role')).toBe('alert');
    expect(notices[0]!.textContent).toContain(
      'Nie udało się wczytać modeli AI.',
    );
    await user.click(screen.getByRole('button', { name: 'Wczytaj ponownie' }));
    expect(onReloadModels).toHaveBeenCalledOnce();
  });
});
