import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  act,
  cleanup,
  render as renderDom,
  screen,
  within,
} from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import userEvent from '@testing-library/user-event';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createFakeAgentSessionService } from '@test/features/agent/_fakeAgentSessionService';
import { RouterProvider } from '@/navigation/RouterProvider';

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

function selectionBubbles(container: HTMLElement) {
  return container.querySelectorAll('[data-toolbar-selection-bubble]');
}

/** The wrapper that owns a menu's selection surface (trigger + chevron). */
function menuGroup(label: string) {
  return screen.getByRole('button', { name: label }).closest('.relative')
    ?.parentElement;
}

beforeEach(async () => {
  agentService = createFakeAgentSessionService().service;
  toolbarDoc = await WorkspaceTesting.open({
    workspaceId: `toolbar-${crypto.randomUUID()}`,
  });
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

it('holds the tools, Play in a bar of its own, and nothing else', () => {
  render(<PrimaryToolbar />);
  const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
  expect(toolbar.children).toHaveLength(2);
  const [tools, play] = toolbar.children;
  expect(within(play as HTMLElement).getAllByRole('button')).toEqual([
    screen.getByRole('button', { name: 'Play prototype' }),
  ]);
  expect(
    within(tools as HTMLElement).queryByRole('button', {
      name: 'Play prototype',
    }),
  ).toBeNull();
  expect(screen.getByRole('button', { name: 'Move' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Comment' })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
});

describe('PrimaryToolbar', () => {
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

    // Picking a sub-tool REPLACES the group's choice rather than adding to it,
    // and that is what `menuitemradio` promises a screen reader. Which one is
    // current has to be readable without seeing the highlight.
    expect(moveOption?.getAttribute('role')).toBe('menuitemradio');
    expect(moveOption?.getAttribute('aria-checked')).toBe('true');
    expect(handOption?.getAttribute('aria-checked')).toBe('false');
  });
});
