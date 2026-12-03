import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
import { ProductAccessProvider } from '@/features/product-access/ProductAccessProvider';
import { useReducer, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  render as renderDom,
  screen,
} from '@testing-library/react';
import type { AgentModelSummary } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import userEvent from '@testing-library/user-event';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { usePublishEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';
import { resetE2EEditorToolbarTransientState } from '@/features/e2e-fixtures/editorTransientStateReset';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { RouterProvider } from '@/navigation/RouterProvider';

let toolbarDoc: WorkspaceDoc;
function render(ui: Parameters<typeof renderDom>[0]) {
  const doc = toolbarDoc;
  return renderDom(ui, {
    wrapper: ({ children }) => (
      <RouterProvider>
        <FullProductAccess>
          <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
        </FullProductAccess>
      </RouterProvider>
    ),
  });
}

function ResettablePrimaryToolbar({
  forceAiOpen,
  onSubmitAiPrompt,
}: {
  forceAiOpen: boolean;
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
      onSubmitAiPrompt={onSubmitAiPrompt}
    />
  );
}

const ToolbarWithCanvasSubmit = PrimaryToolbar as ComponentType<{
  forceAiOpen?: boolean;
  availableModels?: readonly AgentModelSummary[];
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
  it('exposes one named toolbar as the scope for tool controls', () => {
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const surfaces = toolbar.querySelectorAll<HTMLElement>(
      '[data-floating-container]',
    );
    expect(
      screen.getByRole('button', { name: 'Text' }).closest('[role="toolbar"]'),
    ).toBe(toolbar);
    expect(surfaces).toHaveLength(2);
    for (const surface of surfaces) {
      expect(surface.style.borderRadius).toBe('12px');
    }
  });

  it('keeps the logo action inside the tools toolbar, with a decorative mark', () => {
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const logoButton = screen.getByRole('button', { name: 'Crystal' });

    // Membership is the claim: a keyboard user scoping "Editor tools" reaches
    // the logo action too, and the mark itself is never announced beside the
    // button that already names it.
    expect(logoButton.closest('[role="toolbar"]')).toBe(toolbar);
    expect(logoButton.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
  });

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
        onSubmitAiPrompt={onSubmitAiPrompt}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Build a pricing page',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmitAiPrompt).toHaveBeenCalledOnce();
    expect(onSubmitAiPrompt).toHaveBeenCalledWith('Build a pricing page');
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
  });

  it('keeps the canvas prompt intact when the AI handoff is refused', async () => {
    const user = userEvent.setup();
    const onSubmitAiPrompt = vi.fn(() => false);
    render(
      <ToolbarWithCanvasSubmit
        forceAiOpen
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

  it('keeps the tools above the inspector while the taller AI prompt stays below it', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    await user.click(screen.getByRole('button', { name: 'Crystal' }));

    const promptSurface = screen
      .getByRole('textbox', { name: 'Ask AI' })
      .closest<HTMLElement>('[data-floating-container]');
    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });

    expect(promptSurface?.classList.contains('relative')).toBe(true);
    expect(promptSurface?.classList.contains('z-30')).toBe(true);
    expect(toolbar.classList.contains('relative')).toBe(true);
    expect(toolbar.classList.contains('z-50')).toBe(true);
  });

  it('names every icon-only menu so tools are reachable without sighted queries', () => {
    render(<PrimaryToolbar />);

    for (const label of ['Move', 'Frame', 'Shapes', 'Pen']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
      expect(
        screen.getByRole('button', { name: `${label} menu` }),
      ).toBeTruthy();
    }
  });

  it('groups the current tools with exactly two decorative separators', () => {
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const separators = toolbar.querySelectorAll('[data-toolbar-separator]');

    expect(separators).toHaveLength(2);
    // Decorative: a separator is a visual grouping cue and must not be
    // announced as content.
    expect(separators[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(
      separators[0]?.previousElementSibling?.querySelector(
        '[aria-label="Move"]',
      ),
    ).not.toBeNull();
    expect(
      separators[0]?.nextElementSibling?.querySelector('[aria-label="Frame"]'),
    ).not.toBeNull();
    // The tools run on to Comment; the canvas mode closes the bar, apart.
    expect(
      separators[1]?.previousElementSibling?.getAttribute('aria-label'),
    ).toBe('Comment');
    expect(
      separators[1]?.nextElementSibling
        ?.querySelector('[role="switch"]')
        ?.getAttribute('aria-label') ??
        separators[1]?.nextElementSibling?.getAttribute('aria-label'),
    ).toBe('Live mode');
    expect(screen.queryByRole('button', { name: 'AI' })).toBeNull();
  });

  it('keeps exactly one selection bubble and moves it to the active tool', async () => {
    const user = userEvent.setup();
    const { container } = render(<PrimaryToolbar />);

    expect(selectionBubbles(container)).toHaveLength(1);
    expect(
      menuGroup('Move')?.querySelector('[data-toolbar-selection-bubble]'),
    ).not.toBeNull();

    const textButton = screen.getByRole('button', { name: 'Text' });
    await user.click(textButton);

    expect(useToolStore.getState().activeTool).toBe('text');
    expect(selectionBubbles(container)).toHaveLength(1);
    expect(
      textButton.querySelector('[data-toolbar-selection-bubble]'),
    ).not.toBeNull();
    expect(
      menuGroup('Move')?.querySelector('[data-toolbar-selection-bubble]'),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Move' }));

    expect(useToolStore.getState().activeTool).toBe('move');
    expect(selectionBubbles(container)).toHaveLength(1);
    expect(
      menuGroup('Move')?.querySelector('[data-toolbar-selection-bubble]'),
    ).not.toBeNull();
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

  it('shows the selected Frame-family tool icon on its menu trigger', async () => {
    const user = userEvent.setup();
    const { container } = render(<PrimaryToolbar />);

    const frameTrigger = screen.getByRole('button', { name: 'Frame' });
    for (const [label, subTool] of [
      ['Frame', 'frame'],
      ['Slice', 'slice'],
      ['Section', 'section'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: 'Frame menu' }));
      const option = screen.getByRole('menuitemradio', {
        name: new RegExp(label),
      });
      const expectedIcon = option.querySelector('svg')?.innerHTML ?? '';

      expect(expectedIcon).not.toBe('');
      await user.click(option);

      expect(useToolStore.getState().activeTool).toBe('frame');
      expect(useToolStore.getState().activeSubTools.frame).toBe(subTool);
      expect(frameTrigger.querySelector('svg')?.innerHTML).toBe(expectedIcon);
      expect(selectionBubbles(container)).toHaveLength(1);
      expect(
        menuGroup('Frame')?.querySelector('[data-toolbar-selection-bubble]'),
      ).not.toBeNull();
    }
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

  it('does not claim any native glass surface', () => {
    // The docked-shell toolbar is a plain opaque bar. The AppKit glass seam
    // (`toolbarGlass.ts` + `ToolbarGlassHost`) is still in the tree but no
    // longer wired here — nothing should advertise a role it can't honour.
    const { container } = render(<PrimaryToolbar />);

    expect(
      container.querySelectorAll('[data-native-toolbar-glass]'),
    ).toHaveLength(0);
  });

  it('keeps selection bubbles out of vertical and compact legacy controls', () => {
    const controls = (
      <>
        <Toolbar.Button active label='Standalone tool'>
          <span>Tool</span>
        </Toolbar.Button>
        <Toolbar.Menu active>
          <Toolbar.Menu.Trigger>
            <span>Menu</span>
          </Toolbar.Menu.Trigger>
          <Toolbar.Menu.Items>
            <Toolbar.Button>Item</Toolbar.Button>
          </Toolbar.Menu.Items>
        </Toolbar.Menu>
      </>
    );
    const { container, rerender } = render(
      <Toolbar.Provider orientation='vertical'>{controls}</Toolbar.Provider>,
    );

    expect(selectionBubbles(container)).toHaveLength(0);
    expect(
      screen
        .getByRole('button', { name: 'Standalone tool' })
        .querySelector('[aria-hidden]'),
    ).not.toBeNull();
    expect(container.querySelector('.bg-primary')).not.toBeNull();

    rerender(
      <Toolbar.Provider orientation='horizontal' variant='compact'>
        {controls}
      </Toolbar.Provider>,
    );

    expect(selectionBubbles(container)).toHaveLength(0);
    expect(
      screen
        .getByRole('button', { name: 'Standalone tool' })
        .querySelector('[aria-hidden]'),
    ).toBeNull();
    expect(container.querySelector('.bg-primary')).toBeNull();
  });

  it('keeps legacy bars on pill surfaces with orientation-matched separators', () => {
    const { container } = render(
      <>
        <Toolbar.Provider orientation='vertical'>
          <Toolbar.Bar className='legacy-vertical-bar'>
            <Toolbar.Button label='Vertical tool'>
              <span>Tool</span>
            </Toolbar.Button>
            <Toolbar.Separator />
          </Toolbar.Bar>
        </Toolbar.Provider>
        <Toolbar.Provider orientation='horizontal' variant='compact'>
          <Toolbar.Bar className='legacy-compact-bar'>
            <Toolbar.Button label='Compact tool'>
              <span>Tool</span>
            </Toolbar.Button>
            <Toolbar.Separator />
          </Toolbar.Bar>
        </Toolbar.Provider>
      </>,
    );

    const verticalBar = container.querySelector('.legacy-vertical-bar');
    const compactBar = container.querySelector('.legacy-compact-bar');
    const verticalSeparator = verticalBar?.querySelector(
      '[data-toolbar-separator]',
    );
    const compactSeparator = compactBar?.querySelector(
      '[data-toolbar-separator]',
    );

    // Catches accidentally applying the new FloatingContainer/default-horizontal
    // separator geometry to either legacy variant.
    expect(verticalBar).not.toBeNull();
    expect(compactBar).not.toBeNull();
    expect(verticalBar?.hasAttribute('data-floating-container')).toBe(false);
    expect(compactBar?.hasAttribute('data-floating-container')).toBe(false);
    expect(verticalSeparator?.classList.contains('h-px')).toBe(true);
    expect(verticalSeparator?.classList.contains('w-7')).toBe(true);
    expect(compactSeparator?.classList.contains('h-7')).toBe(true);
    expect(compactSeparator?.classList.contains('w-px')).toBe(true);
  });
});
