import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
import { ProductAccessProvider } from '@/features/product-access/ProductAccessProvider';
import { useReducer, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  render as renderDom,
  screen,
  waitFor,
} from '@testing-library/react';
import type { AgentModelSummary } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import userEvent from '@testing-library/user-event';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { usePublishEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';
import { resetE2EEditorToolbarTransientState } from '@/features/e2e-fixtures/editorTransientStateReset';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createFakeAgentSessionService } from '@test/features/agent/_fakeAgentSessionService';
import { RouterProvider } from '@/navigation/RouterProvider';

const signedInBefore = vi.hoisted(() => ({ agents: [] as unknown[] }));
vi.mock('@/platform/clientHostRegistry', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/platform/clientHostRegistry')>();
  const localAi = {
    agentCatalog: async () => ({
      registry: 'current',
      agents: signedInBefore.agents,
    }),
    connectAgent: async () => ({ phase: 'not-signed-in' }),
    connectProvider: async () => ({ phase: 'connected' }),
  };
  return {
    ...original,
    getClientHost: () => ({ ...original.getClientHost(), localAi }),
    getOptionalClientHost: () => {
      const host = original.getOptionalClientHost();
      return host ? { ...host, localAi } : null;
    },
  };
});

let toolbarDoc: WorkspaceDoc;
let agentService: ReturnType<typeof createFakeAgentSessionService>['service'];
function render(ui: Parameters<typeof renderDom>[0]) {
  const doc = toolbarDoc;
  return renderDom(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient()}>
        <AgentSessionProvider service={agentService}>
          <RouterProvider>
            <FullProductAccess>
              <WorkspaceDocProvider value={doc}>
                {children}
              </WorkspaceDocProvider>
            </FullProductAccess>
          </RouterProvider>
        </AgentSessionProvider>
      </QueryClientProvider>
    ),
  });
}

function ResettablePrimaryToolbar({
  forceAiOpen,
  availableModels,
  onSubmitAiPrompt,
}: {
  forceAiOpen: boolean;
  availableModels?: readonly AgentModelSummary[];
  onSubmitAiPrompt?(content: string): boolean;
}) {
  const [resetVersion, resetToolbarTransientState] = useReducer(
    (version: number) => version + 1,
    0,
  );
  usePublishEditorTransientStateResetPort({
    resetWorkspace: () => undefined,
    resetPanel: () => undefined,
    resetToolbarTransientState,
  });
  return (
    <PrimaryToolbar
      key={resetVersion}
      forceAiOpen={forceAiOpen}
      availableModels={availableModels}
      onSubmitAiPrompt={onSubmitAiPrompt}
    />
  );
}

const ToolbarWithCanvasSubmit = PrimaryToolbar as ComponentType<{
  forceAiOpen?: boolean;
  availableModels?: readonly AgentModelSummary[];
  modelCatalogStatus?: 'loading' | 'ready' | 'error';
  onSubmitAiPrompt?(content: string, modelId?: string): boolean;
}>;

const START_MODELS: readonly AgentModelSummary[] = [
  {
    id: 'gpt-5.6-luna',
    displayName: 'GPT-5.6 Luna',
    executionLocation: 'crystal' as const,
    availability: 'available' as const,
  },
  {
    id: 'gpt-6-sol',
    displayName: 'GPT-6 Sol',
    executionLocation: 'crystal' as const,
    availability: 'available' as const,
  },
];

function selectionBubbles(container: HTMLElement) {
  return container.querySelectorAll('[data-toolbar-selection-bubble]');
}

/** The wrapper that owns a menu's selection surface (trigger + chevron). */
function menuGroup(label: string) {
  return screen.getByRole('button', { name: label }).closest('.relative')
    ?.parentElement;
}

beforeEach(async () => {
  signedInBefore.agents = [];
  agentService = createFakeAgentSessionService().service;
  toolbarDoc = await WorkspaceTesting.open({
    workspaceId: `toolbar-${crypto.randomUUID()}`,
  });
  useAiModeStore.setState({ aiActive: false });
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: {
      move: 'move',
      frame: 'frame',
      shapes: 'rect',
      pen: 'pen',
    },
    pendingDrop: null,
  });
});

afterEach(async () => {
  cleanup();
  await toolbarDoc.destroy();
});

it('keeps the current main tool row but hides Crystal in the Local edition', () => {
  render(
    <ProductAccessProvider
      value={{
        kind: 'online',
        access: {
          schemaVersion: 1,
          userId: 'test-user',
          edition: 'free',
          revision: '1',
        },
      }}
    >
      <PrimaryToolbar forceAiOpen />
    </ProductAccessProvider>,
  );
  expect(screen.getByRole('button', { name: 'Move' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Crystal' })).toBeNull();
});

describe('PrimaryToolbar', () => {
  it('toggles AI mode and swaps the logo between outline and fill', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    const logoButton = screen.getByRole('button', { name: 'Crystal' });
    const logo = logoButton.querySelector('svg');

    expect(logoButton.getAttribute('aria-pressed')).toBe('false');
    expect(logo?.getAttribute('fill')).toBe('none');
    expect(logo?.getAttribute('stroke')).toBe('currentColor');
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();

    await user.click(logoButton);

    expect(useAiModeStore.getState().aiActive).toBe(true);
    expect(logoButton.getAttribute('aria-pressed')).toBe('true');
    expect(logo?.getAttribute('fill')).toBe('currentColor');
    expect(logo?.getAttribute('stroke')).toBe('none');
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();

    await user.click(logoButton);

    expect(useAiModeStore.getState().aiActive).toBe(false);
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
  });

  it('keeps the AI prompt open only while the empty-page intro is pending', () => {
    const view = render(<PrimaryToolbar forceAiOpen />);

    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();

    view.rerender(<PrimaryToolbar forceAiOpen={false} />);
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
  });

  it('uses the selected model for the first canvas prompt', async () => {
    const user = userEvent.setup();
    const onSubmitAiPrompt = vi.fn(() => true);
    render(
      <ToolbarWithCanvasSubmit
        forceAiOpen
        availableModels={START_MODELS}
        onSubmitAiPrompt={onSubmitAiPrompt}
      />,
    );

    const model = screen.getByRole('combobox', { name: 'AI model' });
    expect(model.textContent).toContain('GPT-5.6 Luna');
    await user.click(model);
    await user.click(screen.getByRole('option', { name: 'GPT-6 Sol' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Build a dashboard',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmitAiPrompt).toHaveBeenCalledWith(
      'Build a dashboard',
      'gpt-6-sol',
    );
  });

  it('disables send, with no notice, when the only model is signed out, and still opens the picker', async () => {
    const user = userEvent.setup();
    const onSubmitAiPrompt = vi.fn(() => true);
    render(
      <ToolbarWithCanvasSubmit
        forceAiOpen
        availableModels={[
          {
            id: 'device:claude-code-cli:sonnet',
            displayName: 'Claude Sonnet',
            executionLocation: 'device',
            availability: 'unavailable',
            unavailableReason: 'agent.provider-not-authenticated',
          } as AgentModelSummary,
        ]}
        onSubmitAiPrompt={onSubmitAiPrompt}
      />,
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Build a dashboard',
    );
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled'),
    ).toBe(true);
    const picker = screen.getByRole('combobox', { name: 'AI model' });
    expect(picker.getAttribute('aria-disabled')).toBeNull();
    await user.click(picker);
    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(onSubmitAiPrompt).not.toHaveBeenCalled();
  });

  it('disables send when there is no agent, and the picker opens to the set-up option', async () => {
    const user = userEvent.setup();
    render(
      <ToolbarWithCanvasSubmit
        forceAiOpen
        availableModels={[
          {
            id: 'device:codex-cli:gpt-sol-5',
            displayName: 'GPT Sol 5',
            executionLocation: 'device',
            availability: 'unavailable',
            unavailableReason: 'agent.executable-missing',
          } as AgentModelSummary,
        ]}
      />,
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Build a dashboard',
    );
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Set up your agents')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled'),
    ).toBe(true);
    await user.click(screen.getByRole('combobox', { name: 'AI model' }));
    expect(
      screen.getByRole('option', { name: 'Set up your agents' }),
    ).toBeTruthy();
  });

  it.each(['loading', 'error'] as const)(
    'keeps send enabled while the models are %s',
    async (modelCatalogStatus) => {
      const user = userEvent.setup();
      render(
        <ToolbarWithCanvasSubmit
          forceAiOpen
          availableModels={[]}
          modelCatalogStatus={modelCatalogStatus}
        />,
      );
      await user.type(
        screen.getByRole('textbox', { name: 'Ask AI' }),
        'Build a dashboard',
      );
      expect(
        screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled'),
      ).toBe(false);
    },
  );

  it('shows the picker dot and a disabled send together when the model needs action', async () => {
    const user = userEvent.setup();
    signedInBefore.agents = [
      {
        id: 'claude',
        displayName: 'Claude Code',
        tier: 'popular',
        everSignedIn: true,
      },
    ];
    render(
      <ToolbarWithCanvasSubmit
        forceAiOpen
        availableModels={[
          {
            id: 'device:claude-code-cli:sonnet',
            displayName: 'Claude Sonnet',
            executionLocation: 'device',
            availability: 'unavailable',
            unavailableReason: 'agent.provider-not-authenticated',
          } as AgentModelSummary,
        ]}
      />,
    );
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Build a dashboard',
    );
    const picker = screen.getByRole('combobox', { name: 'AI model' });
    await waitFor(() =>
      expect(picker.querySelector('[data-picker-warning-dot]')).not.toBeNull(),
    );
    expect(
      screen.getByRole('button', { name: 'Send' }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('lets the user close and reopen the forced prompt on an empty canvas', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar forceAiOpen />);

    const crystal = screen.getByRole('button', { name: 'Crystal' });
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
    await user.click(crystal);
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
    expect(crystal.getAttribute('aria-pressed')).toBe('false');
    await user.click(crystal);
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
  });

  it('shows the empty-page AI prompt without taking focus from the canvas entry surface', () => {
    const view = render(<button type='button'>Canvas entry surface</button>);
    const canvasEntrySurface = screen.getByRole('button', {
      name: 'Canvas entry surface',
    });
    canvasEntrySurface.focus();

    view.rerender(
      <>
        <button type='button'>Canvas entry surface</button>
        <PrimaryToolbar forceAiOpen />
      </>,
    );

    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
    expect(document.activeElement).toBe(canvasEntrySurface);
  });

  it('hands an accepted canvas prompt off and closes its local input', async () => {
    const user = userEvent.setup();
    const onSubmitAiPrompt = vi.fn(() => true);
    render(
      <ToolbarWithCanvasSubmit
        forceAiOpen
        availableModels={START_MODELS}
        onSubmitAiPrompt={onSubmitAiPrompt}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Build a pricing page',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmitAiPrompt).toHaveBeenCalledOnce();
    expect(onSubmitAiPrompt).toHaveBeenCalledWith(
      'Build a pricing page',
      'gpt-5.6-luna',
    );
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
  });

  it('keeps the canvas prompt intact when the AI handoff is refused', async () => {
    const user = userEvent.setup();
    const onSubmitAiPrompt = vi.fn(() => false);
    render(
      <ToolbarWithCanvasSubmit
        forceAiOpen
        availableModels={START_MODELS}
        onSubmitAiPrompt={onSubmitAiPrompt}
      />,
    );
    const prompt = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(prompt, 'Do not lose this');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmitAiPrompt).toHaveBeenCalledOnce();
    expect(prompt.value).toBe('Do not lose this');
    expect(document.body.contains(prompt)).toBe(true);
  });

  it('clears toolbar-local handoff state during the editor transient reset', async () => {
    const user = userEvent.setup();
    const onSubmitAiPrompt = vi.fn(() => true);
    render(
      <ResettablePrimaryToolbar
        forceAiOpen
        availableModels={START_MODELS}
        onSubmitAiPrompt={onSubmitAiPrompt}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Reset this handoff',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();

    await act(async () => {
      resetE2EEditorToolbarTransientState();
    });

    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
  });
  it('resets the toolbar-local AI draft when AI mode closes', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    const logoButton = screen.getByRole('button', { name: 'Crystal' });
    await user.click(logoButton);

    const prompt = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    await user.type(prompt, 'Keep this local');
    expect(prompt.value).toBe('Keep this local');

    await user.click(logoButton);
    await user.click(logoButton);

    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .value,
    ).toBe('');
  });

  it('opens a focused multiline prompt above the toolbar, ready to send', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });

    await user.click(screen.getByRole('button', { name: 'Crystal' }));

    const prompt = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    // Multiline because a prompt is a paragraph, not a field; focused because
    // opening it IS the request to type; above the toolbar because it must not
    // cover the tools it is about to act on.
    expect(prompt.tagName).toBe('TEXTAREA');
    expect(prompt.getAttribute('placeholder')).toBe(
      'What would you like to create?',
    );
    expect(document.activeElement).toBe(prompt);
    expect(
      prompt.closest<HTMLElement>('[data-floating-container]')
        ?.nextElementSibling,
    ).toBe(toolbar);
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('closes an open menu whenever the active tool changes', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    await user.click(screen.getByRole('button', { name: 'Move menu' }));
    expect(screen.getByRole('menu', { name: 'Move options' })).toBeTruthy();

    act(() => useToolStore.getState().setTool('text'));

    expect(screen.queryByRole('menu', { name: 'Move options' })).toBeNull();
  });

  it('keeps at most one toolbar menu open', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    await user.click(screen.getByRole('button', { name: 'Move menu' }));
    expect(screen.getByRole('menu', { name: 'Move options' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Frame menu' }));

    expect(screen.queryByRole('menu', { name: 'Move options' })).toBeNull();
    expect(screen.getByRole('menu', { name: 'Frame options' })).toBeTruthy();
    expect(screen.getAllByRole('menu')).toHaveLength(1);
  });

  it('picks a sub-tool from a menu and keeps the selection on its group', async () => {
    const user = userEvent.setup();
    const { container } = render(<PrimaryToolbar />);

    await user.click(screen.getByRole('button', { name: 'Move menu' }));
    await user.click(screen.getByRole('menuitemradio', { name: /Hand/ }));

    expect(useToolStore.getState().activeSubTools.move).toBe('hand');
    expect(selectionBubbles(container)).toHaveLength(1);
    expect(
      menuGroup('Move')?.querySelector('[data-toolbar-selection-bubble]'),
    ).not.toBeNull();
  });

  it('offers a tool menu as a radio group with the current tool checked', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    await user.click(screen.getByRole('button', { name: 'Move menu' }));

    const menu = screen.getByRole('menu', { name: 'Move options' });
    expect(menu.style.borderRadius).toBe('12px');
    expect(
      menu.querySelector<HTMLElement>('[data-floating-container]')?.style
        .borderRadius,
    ).toBe('12px');
    const moveOption = menu.querySelector<HTMLButtonElement>(
      '[aria-label="Move"]',
    );
    const handOption = menu.querySelector<HTMLButtonElement>(
      '[aria-label="Hand"]',
    );
    expect(moveOption?.classList.contains('rounded-[6px]')).toBe(true);

    // Picking a sub-tool REPLACES the group's choice rather than adding to it,
    // and that is what `menuitemradio` promises a screen reader. Which one is
    // current has to be readable without seeing the highlight.
    expect(moveOption?.getAttribute('role')).toBe('menuitemradio');
    expect(moveOption?.getAttribute('aria-checked')).toBe('true');
    expect(handOption?.getAttribute('aria-checked')).toBe('false');
  });
});
