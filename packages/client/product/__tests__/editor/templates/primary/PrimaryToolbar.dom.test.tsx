import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkSpaceHarness } from './_workSpaceHarness';
import {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
  type DesignRunProductRuntimeV2,
} from '@/features/design-agent/DesignRunWorkspaceProvider';
import type { DesignRunSessionV2 } from '@/features/design-agent/designRunSession';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { Toolbar } from '@/features/editor/ui/toolbar';

function ToolbarHarness({ children }: { children: ReactNode }) {
  const [runtime] = useState<DesignRunProductRuntimeV2>(() => {
    const state = {
      scope: { workspaceId: 'workspace-1', documentId: 'document-1' },
      phase: 'IDLE' as const,
      requestId: null,
      runId: null,
      viewState: null,
      connectionStatus: null,
      pendingCommandIds: [],
      retryableCommandIds: [],
      lastCommandReceipt: null,
      viewCount: 0,
      viewReady: false,
      failure: null,
    };
    const session: DesignRunSessionV2 = {
      getState: () => state,
      subscribe: () => () => undefined,
      start: vi.fn(),
      restore: vi.fn(async () => state),
      commandAvailability: () => ({ enabled: false, reason: 'RUN_UNAVAILABLE' }),
      dispatchCommand: vi.fn(),
      retryCommand: vi.fn(),
      acquireView: vi.fn(async () => undefined),
      disposeView: vi.fn(),
      disposeApplication: vi.fn(),
    };
    const snapshot = {
      allowedCommands: [],
      evidence: {
        selected: [],
        available: [],
        onSelect: vi.fn(),
        onRemove: vi.fn(),
      },
      review: null,
      reviewArtifacts: null,
      startReadiness: { status: 'LOADING' as const, message: 'Connecting to AI…' },
      onRetryStartPolicy: vi.fn(),
      startOptions: null,
      canonicalSyncStatus: 'UNKNOWN' as const,
    };
    return {
      disposeApplication: vi.fn(async () => undefined),
      registry: {
        disposeApplication: vi.fn(async () => undefined),
        forDocument: () => session,
      },
      bindDocument: () => ({
        getSnapshot: () => snapshot,
        subscribe: () => () => undefined,
        start: vi.fn(() => false),
      }),
    };
  });
  return (
    <DesignRunApplicationProvider runtime={runtime}>
      <DesignRunWorkspaceProvider workspaceId='workspace-1' documentId='document-1'>
        <WorkSpaceHarness>{children}</WorkSpaceHarness>
      </DesignRunWorkspaceProvider>
    </DesignRunApplicationProvider>
  );
}

function selectionBubbles(container: HTMLElement) {
  return container.querySelectorAll('[data-toolbar-selection-bubble]');
}

/** The wrapper that owns a menu's selection surface (trigger + chevron). */
function menuGroup(label: string) {
  return screen.getByRole('button', { name: label }).closest('.relative')
    ?.parentElement;
}

beforeEach(() => {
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

afterEach(() => cleanup());

describe('PrimaryToolbar', () => {
  it('exposes one named toolbar as the scope for tool controls', () => {
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    expect(
      screen.getByRole('button', { name: 'Text' }).closest('[role="toolbar"]'),
    ).toBe(toolbar);
  });

  it('keeps the logo action inside the tools toolbar, with a decorative mark', () => {
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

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
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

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

  it('keeps the AI prompt forced open for the empty-page intro, then leaves it normally open', async () => {
    const user = userEvent.setup();
    const view = render(
      <ToolbarHarness>
        <PrimaryToolbar forceAiOpen />
      </ToolbarHarness>,
    );
    const logoButton = screen.getByRole('button', { name: 'Crystal' });

    expect(logoButton.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();

    await user.click(logoButton);
    expect(useAiModeStore.getState().aiActive).toBe(false);
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();

    view.rerender(
      <ToolbarHarness>
        <PrimaryToolbar forceAiOpen={false} />
      </ToolbarHarness>,
    );
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();

    await user.click(logoButton);
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
  });

  it('preserves the document AI draft when AI mode closes', async () => {
    const user = userEvent.setup();
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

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
    ).toBe('Keep this local');
  });

  it('opens a focused multiline prompt above the toolbar, ready to send', async () => {
    const user = userEvent.setup();
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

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
      prompt.closest<HTMLElement>('[aria-label="Design request prompt"]')
        ?.nextElementSibling,
    ).toBe(toolbar);
    expect(
      screen.getByRole('button', { name: 'Send to AI' }),
    ).toBeTruthy();
  });

  it('names every icon-only menu so tools are reachable without sighted queries', () => {
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

    for (const label of ['Move', 'Frame', 'Shapes', 'Pen']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
      expect(
        screen.getByRole('button', { name: `${label} menu` }),
      ).toBeTruthy();
    }
  });

  it('groups the current tools with exactly two decorative separators', () => {
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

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
    expect(
      separators[1]?.previousElementSibling?.getAttribute('aria-label'),
    ).toBe('Text');
    expect(separators[1]?.nextElementSibling?.getAttribute('aria-label')).toBe(
      'Comment',
    );
    expect(screen.queryByRole('button', { name: 'AI' })).toBeNull();
  });

  it('keeps exactly one selection bubble and moves it to the active tool', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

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
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

    await user.click(screen.getByRole('button', { name: 'Move menu' }));
    expect(screen.getByRole('menu', { name: 'Move options' })).toBeTruthy();

    act(() => useToolStore.getState().setTool('text'));

    expect(screen.queryByRole('menu', { name: 'Move options' })).toBeNull();
  });

  it('keeps at most one toolbar menu open', async () => {
    const user = userEvent.setup();
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

    await user.click(screen.getByRole('button', { name: 'Move menu' }));
    expect(screen.getByRole('menu', { name: 'Move options' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Frame menu' }));

    expect(screen.queryByRole('menu', { name: 'Move options' })).toBeNull();
    expect(screen.getByRole('menu', { name: 'Frame options' })).toBeTruthy();
    expect(screen.getAllByRole('menu')).toHaveLength(1);
  });

  it('picks a sub-tool from a menu and keeps the selection on its group', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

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
    const { container } = render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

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
    render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

    await user.click(screen.getByRole('button', { name: 'Move menu' }));

    const menu = screen.getByRole('menu', { name: 'Move options' });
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

  it('does not claim any native glass surface', () => {
    // The docked-shell toolbar is a plain opaque bar. The AppKit glass seam
    // (`toolbarGlass.ts` + `ToolbarGlassHost`) is still in the tree but no
    // longer wired here — nothing should advertise a role it can't honour.
    const { container } = render(
      <ToolbarHarness>
        <PrimaryToolbar />
      </ToolbarHarness>,
    );

    expect(
      container.querySelectorAll('[data-native-toolbar-glass]'),
    ).toHaveLength(0);
  });

  it('keeps selection bubbles out of vertical and compact legacy controls', () => {
    const controls = (
      <>
        <Toolbar.Button active title='Standalone tool'>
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
      screen.getByTitle('Standalone tool').querySelector('[aria-hidden]'),
    ).not.toBeNull();
    expect(container.querySelector('.bg-primary')).not.toBeNull();

    rerender(
      <Toolbar.Provider orientation='horizontal' variant='compact'>
        {controls}
      </Toolbar.Provider>,
    );

    expect(selectionBubbles(container)).toHaveLength(0);
    expect(
      screen.getByTitle('Standalone tool').querySelector('[aria-hidden]'),
    ).toBeNull();
    expect(container.querySelector('.bg-primary')).toBeNull();
  });

  it('keeps legacy bars on pill surfaces with orientation-matched separators', () => {
    const { container } = render(
      <>
        <Toolbar.Provider orientation='vertical'>
          <Toolbar.Bar className='legacy-vertical-bar'>
            <Toolbar.Button title='Vertical tool'>
              <span>Tool</span>
            </Toolbar.Button>
            <Toolbar.Separator />
          </Toolbar.Bar>
        </Toolbar.Provider>
        <Toolbar.Provider orientation='horizontal' variant='compact'>
          <Toolbar.Bar className='legacy-compact-bar'>
            <Toolbar.Button title='Compact tool'>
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
