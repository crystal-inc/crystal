import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canvasReference } from '@repo/api-contracts';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import type { AgentChatItemView } from '@/features/agent/domain/agentChatView';
import {
  AgentChatProvider,
  type AgentChatContextValue,
} from '@/features/editor/ui/agent-chat/AgentChatContext';
import { AgentChatRequestCard } from '@/features/editor/ui/agent-chat/cards/AgentChatRequestCard';

const command =
  'pnpm exec vitest run __tests__/agent.test.ts\nls -lah ./path with spaces/';
const approval: Extract<AgentChatItemView, { kind: 'request' }> = {
  kind: 'request',
  key: 'tool:q1',
  requestId: 'q1',
  agentName: 'Codex',
  request: { kind: 'command', command },
  answers: ['deny', 'allow-for-conversation', 'allow'],
};
const question: typeof approval = {
  ...approval,
  request: {
    kind: 'question',
    question: 'Where should it go?',
    options: [{ label: 'New page' }, { label: 'Current page' }],
  },
  answers: [],
};

function fixture() {
  const answerRequest = vi.fn(
    async (): Promise<'answered' | 'gone'> => 'answered',
  );
  const requestComposerRef: { current: AiPromptEditorHandle | null } = {
    current: null,
  };
  const value: AgentChatContextValue = {
    state: {
      turns: [],
      models: [],
      diagnostics: [],
      modelCatalogStatus: 'ready',
      selectedModelId: '',
      modelNeedsAction: false,
      modelLocked: false,
      accessMode: null,
      accessModes: [],
      running: true,
      sending: false,
      draft: '',
      attachments: [],
      notices: [],
      title: null,
      loading: false,
    },
    actions: {
      answerRequest,
      setDraft: vi.fn(),
      send: vi.fn(async () => true),
      stop: vi.fn(),
      addAttachments: vi.fn(async () => {}),
      addPickedFiles: vi.fn(() => []),
      syncDraftAttachments: vi.fn(),
      attachLink: vi.fn(),
      removeAttachment: vi.fn(),
      retryConnection: vi.fn(),
      retryTurn: vi.fn(async () => true),
      selectModel: vi.fn(),
      setAccessMode: vi.fn(),
      selectLayers: vi.fn(),
      zoomToFrame: vi.fn(),
      reloadModels: vi.fn(),
      dismissNotice: vi.fn(),
    },
    meta: {
      sessionId: 'session',
      retryableTurnId: null,
      requestComposer: {
        register(_id, editor) {
          requestComposerRef.current = editor;
          return () => {
            requestComposerRef.current = null;
          };
        },
        activate() {},
      },
      renderLookImage: () => null,
    },
  };
  return {
    answerRequest,
    requestComposerRef,
    ui(item?: typeof approval) {
      return (
        <AgentChatProvider value={value}>
          <textarea aria-label='Composer' />
          {item && <AgentChatRequestCard item={item} />}
        </AgentChatProvider>
      );
    },
  };
}

afterEach(cleanup);

describe('agent request card', () => {
  it('shows the full command and only the decided copy in answer order', () => {
    const { ui } = fixture();
    render(ui(approval));
    const card = screen.getByRole('group', { name: 'Codex is asking' });
    expect(card.querySelector('pre')?.textContent).toBe(command);
    expect(
      within(card)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['1Allow', '2Always allow for this conversation', '3Deny']);
    expect(card.textContent).toMatchInlineSnapshot(`
      "Codex is askingRun this command?pnpm exec vitest run __tests__/agent.test.ts
      ls -lah ./path with spaces/1Allow2Always allow for this conversation3Deny"
    `);
    expect(document.activeElement).toBe(within(card).getAllByRole('button')[0]);
  });

  it('uses the numbered shortcut while the card has focus', async () => {
    const { ui, answerRequest } = fixture();
    render(ui(approval));
    await userEvent.keyboard('3');
    expect(answerRequest).toHaveBeenCalledWith('q1', {
      kind: 'approval',
      answer: 'deny',
    });
  });

  it('offers only Deny when an ACP agent only offers Deny', () => {
    render(fixture().ui({ ...approval, answers: ['deny'] }));
    expect(screen.getAllByRole('button')).toEqual([
      screen.getByRole('button', { name: '1 Deny' }),
    ]);
  });

  it('offers the question options and Other answer…', () => {
    render(fixture().ui(question));
    const card = screen.getByRole('group', { name: 'Codex is asking' });
    expect(
      within(card)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['1New page', '2Current page', '3Other answer…']);
    expect(card.textContent).toMatchInlineSnapshot(
      `"Codex is askingWhere should it go?1New page2Current page3Other answer…"`,
    );
  });

  it('answers with text from the shared composer on Enter', async () => {
    const { ui, answerRequest } = fixture();
    render(ui(question));
    await userEvent.click(
      screen.getByRole('button', { name: '3 Other answer…' }),
    );
    const answer = screen.getByRole('textbox', { name: 'Other answer…' });
    expect(document.activeElement).toBe(answer);
    await userEvent.type(answer, 'The scratch page', { skipClick: true });
    fireEvent.keyDown(answer, { key: 'Enter' });
    await waitFor(() =>
      expect(answerRequest).toHaveBeenCalledWith('q1', {
        kind: 'text',
        text: 'The scratch page',
      }),
    );
  });

  it('uses the prompt editor’s image and canvas reference paths', async () => {
    const { ui, requestComposerRef, answerRequest } = fixture();
    render(ui(question));
    await userEvent.click(
      screen.getByRole('button', { name: '3 Other answer…' }),
    );
    const answer = screen.getByRole('textbox', { name: 'Other answer…' });
    const selection = { label: 'Hero', nodeIds: ['hero'] };
    const image = {
      id: 'hero-image',
      name: 'hero.png',
      kind: 'image',
    } as const;
    act(() => {
      requestComposerRef.current?.updateCanvasReference(selection);
      requestComposerRef.current?.insertAttachments([image]);
    });
    fireEvent.keyDown(answer, { key: 'Enter' });
    expect(answerRequest).toHaveBeenCalledWith(
      'q1',
      { kind: 'text', text: canvasReference(selection) },
      [image],
    );
  });

  it('returns to the options on Escape', async () => {
    render(fixture().ui(question));
    await userEvent.click(
      screen.getByRole('button', { name: '3 Other answer…' }),
    );
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: '3 Other answer…' }),
    );
  });

  it('disables every answer while sending and disappears when the request is gone', async () => {
    const { ui, answerRequest } = fixture();
    let finish!: (result: 'gone') => void;
    const response = new Promise<'gone'>((resolve) => {
      finish = resolve;
    });
    answerRequest.mockReturnValueOnce(response);
    render(ui(approval));
    await userEvent.click(screen.getByRole('button', { name: '1 Allow' }));
    expect(
      screen
        .getAllByRole('button')
        .every((button) => (button as HTMLButtonElement).disabled),
    ).toBe(true);
    await act(async () => finish('gone'));
    expect(screen.queryByRole('group', { name: 'Codex is asking' })).toBeNull();
  });

  it('keeps focus in the composer when a request appears', async () => {
    const { ui, answerRequest } = fixture();
    const view = render(ui());
    const composer = screen.getByRole('textbox', { name: 'Composer' });
    composer.focus();
    view.rerender(ui(approval));
    expect(document.activeElement).toBe(composer);
    await userEvent.keyboard('3');
    expect(answerRequest).not.toHaveBeenCalled();
  });
});
