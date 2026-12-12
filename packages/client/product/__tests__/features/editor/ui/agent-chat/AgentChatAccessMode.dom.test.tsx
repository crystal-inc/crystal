import type { AgentAccessMode } from '@repo/api-contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentChat } from '@/features/editor/ui/agent-chat';
import { RouterProvider } from '@/navigation/RouterProvider';

const claudeModes = [
  'full-access',
  'approve-for-me',
  'ask',
  'accept-edits',
] as const;
const codexModes = ['approve-for-me', 'full-access', 'ask'] as const;

function renderComposer(
  accessModes: readonly AgentAccessMode[],
  initialMode: AgentAccessMode | null,
) {
  const client = new QueryClient();
  const setAccessMode = vi.fn<(mode: AgentAccessMode) => void>();
  function Composer() {
    const [accessMode, setMode] = useState(initialMode);
    const state = {
      turns: [],
      models: [],
      diagnostics: [],
      modelCatalogStatus: 'ready' as const,
      selectedModelId: '',
      modelNeedsAction: false,
      modelLocked: false,
      accessMode,
      accessModes,
      running: false,
      sending: false,
      draft: '',
      attachments: [],
      notices: [],
      title: null,
      loading: false,
    };
    const actions = {
      setAccessMode(mode: AgentAccessMode) {
        setAccessMode(mode);
        setMode(mode);
      },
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
      selectLayers: vi.fn(),
      zoomToFrame: vi.fn(),
      reloadModels: vi.fn(),
      dismissNotice: vi.fn(),
    };
    return (
      <AgentChat.Provider
        value={{
          state,
          actions,
          meta: {
            sessionId: 's1',
            retryableTurnId: null,
            renderLookImage: () => null,
          },
        }}
      >
        <AgentChat.Composer />
      </AgentChat.Provider>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <RouterProvider>
        <Composer />
      </RouterProvider>
    </QueryClientProvider>,
  );
  return { setAccessMode, user: userEvent.setup() };
}

afterEach(cleanup);

describe('composer access button', () => {
  it.each([
    {
      agent: 'Claude',
      modes: claudeModes,
      labels: [
        'Ask for approval',
        'Accept edits',
        'Approve for me',
        'Full access',
      ],
    },
    {
      agent: 'Codex',
      modes: codexModes,
      labels: ['Ask for approval', 'Approve for me', 'Full access'],
    },
  ])('lists the modes $agent offers in order', async ({ modes, labels }) => {
    const { user } = renderComposer(modes, 'ask');
    const access = screen.getByRole('combobox', {
      name: 'Agent access: Ask for approval',
    });
    const model = screen.getByRole('combobox', { name: 'AI model' });
    expect(screen.getAllByRole('combobox')).toEqual([access, model]);

    await user.click(access);
    const menu = await screen.findByRole('listbox');
    const options = within(menu).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(labels);
    expect(menu.textContent).toBe(labels.join(''));
  });

  it('omits the access button when the agent offers no modes', () => {
    renderComposer([], null);
    expect(screen.getAllByRole('combobox')).toEqual([
      screen.getByRole('combobox', { name: 'AI model' }),
    ]);
  });

  it('shows the Full access accent and tooltip on the icon-only trigger', async () => {
    const { user } = renderComposer(claudeModes, 'full-access');
    const name = 'Agent access: Full access';
    const trigger = screen.getByRole<HTMLButtonElement>('combobox', { name });
    expect(trigger.textContent).toBe('');
    expect(trigger.querySelectorAll('svg')).toHaveLength(1);
    expect(trigger.style.color).toBe('var(--agent-full-access)');

    await user.hover(trigger);
    expect(await screen.findByText(name)).toBeTruthy();
  });

  it('uses the normal trigger color for Ask for approval', () => {
    renderComposer(claudeModes, 'ask');
    const trigger = screen.getByRole<HTMLButtonElement>('combobox', {
      name: 'Agent access: Ask for approval',
    });
    expect(trigger.style.color).toBe('var(--app-label-muted)');
  });

  it('changes the selected mode without showing a notice', async () => {
    const { setAccessMode, user } = renderComposer(claudeModes, 'ask');
    await user.click(
      screen.getByRole('combobox', { name: 'Agent access: Ask for approval' }),
    );
    await user.click(
      await screen.findByRole('option', { name: 'Accept edits' }),
    );

    expect(setAccessMode).toHaveBeenCalledExactlyOnceWith('accept-edits');
    expect(
      screen.getByRole('combobox', { name: 'Agent access: Accept edits' }),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
