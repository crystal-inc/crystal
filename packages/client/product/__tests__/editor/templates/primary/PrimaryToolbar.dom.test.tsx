import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { Toolbar } from '@/features/editor/ui/toolbar';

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
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    expect(
      screen.getByRole('button', { name: 'Text' }).closest('[role="toolbar"]'),
    ).toBe(toolbar);
  });

  it('renders the logo action in a separate matching toolbar surface', () => {
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const logoButton = screen.getByRole('button', { name: 'Glaze' });

    expect(logoButton.closest('[role="toolbar"]')).toBe(toolbar);
    expect(toolbar.children).toHaveLength(2);

    const [toolsSurface, logoSurface] = Array.from(
      toolbar.children,
    ) as HTMLElement[];
    expect(logoSurface.contains(logoButton)).toBe(true);
    expect(logoSurface.hasAttribute('data-floating-container')).toBe(true);
    expect(logoSurface.dataset.tone).toBe(toolsSurface.dataset.tone);
    expect(logoSurface.style.borderRadius).toBe(
      toolsSurface.style.borderRadius,
    );
    expect(logoSurface.style.boxShadow).toBe(toolsSurface.style.boxShadow);
    expect(logoSurface.classList.contains('h-12')).toBe(true);
    expect(logoSurface.classList.contains('!p-1')).toBe(true);

    const logo = logoButton.querySelector('svg');
    expect(logo?.getAttribute('aria-hidden')).toBe('true');
  });

  it('toggles AI mode and swaps the logo between outline and fill', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    const logoButton = screen.getByRole('button', { name: 'Glaze' });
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
    const view = render(<PrimaryToolbar forceAiOpen />);
    const logoButton = screen.getByRole('button', { name: 'Glaze' });

    expect(logoButton.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();

    await user.click(logoButton);
    expect(useAiModeStore.getState().aiActive).toBe(false);
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();

    view.rerender(<PrimaryToolbar forceAiOpen={false} />);
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();

    await user.click(logoButton);
    expect(screen.queryByRole('textbox', { name: 'Ask AI' })).toBeNull();
  });

  it('resets the toolbar-local AI draft when AI mode closes', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    const logoButton = screen.getByRole('button', { name: 'Glaze' });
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

  it('shows a matching 96px multiline prompt surface above the toolbar', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const toolbarSurface = toolbar.querySelector<HTMLElement>(
      '[data-floating-container]',
    );

    await user.click(screen.getByRole('button', { name: 'Glaze' }));

    const prompt = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    const promptSurface = prompt.closest<HTMLElement>(
      '[data-floating-container]',
    );

    expect(prompt.tagName).toBe('TEXTAREA');
    expect(prompt.getAttribute('placeholder')).toBe(
      'What would you like to create?',
    );
    expect(document.activeElement).toBe(prompt);
    expect(promptSurface).not.toBeNull();
    expect(promptSurface?.classList.contains('h-24')).toBe(true);
    expect(promptSurface?.classList.contains('w-full')).toBe(true);
    expect(promptSurface?.dataset.tone).toBe(toolbarSurface?.dataset.tone);
    expect(promptSurface?.style.borderRadius).toBe(
      toolbarSurface?.style.borderRadius,
    );
    expect(promptSurface?.style.boxShadow).toBe(
      toolbarSurface?.style.boxShadow,
    );
    expect(promptSurface?.nextElementSibling).toBe(toolbar);
  });

  it('centers the 30px reference-size Send button in a 40px bottom-right alignment slot', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    await user.click(screen.getByRole('button', { name: 'Glaze' }));

    const prompt = screen.getByRole('textbox', { name: 'Ask AI' });
    const sendButton = screen.getByRole('button', { name: 'Send' });
    const alignmentSlot = sendButton.parentElement;

    expect(alignmentSlot?.classList.contains('absolute')).toBe(true);
    expect(alignmentSlot?.classList.contains('bottom-1')).toBe(true);
    expect(alignmentSlot?.classList.contains('right-1')).toBe(true);
    expect(alignmentSlot?.classList.contains('h-10')).toBe(true);
    expect(alignmentSlot?.classList.contains('w-10')).toBe(true);
    expect(sendButton.classList.contains('h-[30px]')).toBe(true);
    expect(sendButton.classList.contains('w-[30px]')).toBe(true);
    expect(sendButton.classList.contains('rounded-[10px]')).toBe(true);
    expect(sendButton.classList.contains('bg-[#1A1C1F]')).toBe(true);
    expect(sendButton.classList.contains('text-white')).toBe(true);
    expect(sendButton.querySelector('svg')).not.toBeNull();
    expect(prompt.classList.contains('pb-10')).toBe(true);
    expect(prompt.classList.contains('pr-10')).toBe(true);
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
    expect(separators[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(separators[0]?.classList.contains('mx-1.5')).toBe(true);
    expect(separators[0]?.classList.contains('h-8')).toBe(true);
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

  it('uses the shared 48px Properties-style floating surface with more breathing room', () => {
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const surface = toolbar.querySelector<HTMLElement>(
      '[data-floating-container]',
    );

    expect(surface).not.toBeNull();
    expect(surface!.dataset.tone).toBe('light');
    expect(surface!.style.borderRadius).toBe('10px');
    expect(surface!.classList.contains('h-12')).toBe(true);
    expect(surface!.classList.contains('px-1.5')).toBe(true);
    expect(surface!.classList.contains('py-1')).toBe(true);
    expect(surface!.classList.contains('gap-1')).toBe(true);
  });

  it('uses 40px controls, 18px tool icons, and an 8px selected surface', () => {
    const { container } = render(<PrimaryToolbar />);

    const textButton = screen.getByRole('button', { name: 'Text' });
    const moveButton = screen.getByRole('button', { name: 'Move' });
    const moveMenuButton = screen.getByRole('button', { name: 'Move menu' });
    const selection = container.querySelector(
      '[data-toolbar-selection-bubble]',
    );

    expect(textButton.classList.contains('h-10')).toBe(true);
    expect(textButton.classList.contains('w-10')).toBe(true);
    expect(textButton.classList.contains('[&_svg]:!h-[18px]')).toBe(true);
    expect(textButton.classList.contains('[&_svg]:!w-[18px]')).toBe(true);
    expect(moveButton.classList.contains('h-10')).toBe(true);
    expect(moveButton.classList.contains('w-10')).toBe(true);
    expect(moveButton.classList.contains('[&_svg]:!h-[18px]')).toBe(true);
    expect(moveMenuButton.classList.contains('h-10')).toBe(true);
    expect(moveMenuButton.classList.contains('w-[18px]')).toBe(true);
    expect(selection?.classList.contains('rounded-lg')).toBe(true);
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

  it('renders the active tool on ink with white controls without restyling Glaze', () => {
    const { container } = render(<PrimaryToolbar />);

    const selection = container.querySelector<HTMLElement>(
      '[data-toolbar-selection-bubble]',
    );
    const moveButton = screen.getByRole('button', { name: 'Move' });
    const moveMenuButton = screen.getByRole('button', { name: 'Move menu' });
    const glazeButton = screen.getByRole('button', { name: 'Glaze' });

    expect(selection?.classList.contains('bg-[#1A1C1F]')).toBe(true);
    expect(moveButton.classList.contains('text-white')).toBe(true);
    expect(moveMenuButton.classList.contains('text-white')).toBe(true);
    expect(glazeButton.classList.contains('bg-[#1A1C1F]')).toBe(false);
    expect(glazeButton.classList.contains('text-white')).toBe(false);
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

  it('aligns the edge menu on shared toolbar geometry with padded neutral rows', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    const toolbar = screen.getByRole('toolbar', { name: 'Editor tools' });
    const toolbarSurface = toolbar.querySelector<HTMLElement>(
      '[data-floating-container]',
    );

    await user.click(screen.getByRole('button', { name: 'Move menu' }));

    const menu = screen.getByRole('menu', { name: 'Move options' });
    const surface = menu.querySelector<HTMLElement>(
      '[data-toolbar-menu-surface]',
    );
    const moveOption = menu.querySelector<HTMLButtonElement>(
      '[aria-label="Move"]',
    );
    const handOption = menu.querySelector<HTMLButtonElement>(
      '[aria-label="Hand"]',
    );
    const shortcut = moveOption?.querySelector('kbd')?.parentElement;

    expect(toolbarSurface).not.toBeNull();
    expect(surface).not.toBeNull();
    expect(surface?.hasAttribute('data-floating-container')).toBe(true);
    expect(surface?.style.borderRadius).toBe(
      toolbarSurface?.style.borderRadius,
    );
    expect(surface?.classList.contains('min-w-40')).toBe(true);
    expect(surface?.classList.contains('px-1.5')).toBe(true);
    expect(surface?.classList.contains('py-1')).toBe(true);
    expect(menu.dataset.toolbarMenuAlign).toBe('surface-start');
    expect(menu.dataset.toolbarMenuGap).toBe('8');
    expect(moveOption?.getAttribute('role')).toBe('menuitemradio');
    expect(moveOption?.getAttribute('aria-checked')).toBe('true');
    expect(handOption?.getAttribute('aria-checked')).toBe('false');
    expect(moveOption?.classList.contains('h-8')).toBe(true);
    expect(moveOption?.classList.contains('h-7')).toBe(false);
    expect(moveOption?.classList.contains('px-3')).toBe(true);
    expect(
      moveOption?.classList.contains(
        'aria-[checked=true]:bg-[var(--app-toolbar-active-bg)]',
      ),
    ).toBe(true);
    expect(
      moveOption?.classList.contains('aria-[checked=true]:text-foreground'),
    ).toBe(true);
    expect(
      moveOption?.classList.contains(
        'aria-[checked=true]:text-foreground-subtle',
      ),
    ).toBe(false);
    expect(moveOption?.classList.contains('rounded-[10px]')).toBe(true);
    expect(moveOption?.classList.contains('rounded-md')).toBe(false);
    expect(moveOption?.classList.contains('text-menu-item')).toBe(true);
    expect(moveOption?.classList.contains('[&>svg]:size-3.5')).toBe(true);
    expect(moveOption?.classList.contains('text-primary')).toBe(false);
    expect(shortcut?.classList.contains('text-caption')).toBe(true);
    expect(shortcut?.classList.contains('text-app-label-muted')).toBe(true);
  });

  it('owns the menu shadow on the unclipped positioning layer', async () => {
    const user = userEvent.setup();
    render(<PrimaryToolbar />);

    await user.click(screen.getByRole('button', { name: 'Move menu' }));

    const menu = screen.getByRole('menu', { name: 'Move options' });
    const surface = menu.querySelector<HTMLElement>(
      '[data-toolbar-menu-surface]',
    );

    expect(menu.style.boxShadow).toBe('var(--floating-shadow)');
    expect(surface?.style.boxShadow).toBe('');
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

    const compactButton = screen.getByTitle('Standalone tool');
    expect(compactButton.classList.contains('h-5')).toBe(true);
    expect(compactButton.classList.contains('w-8')).toBe(true);
    expect(compactButton.classList.contains('h-9')).toBe(false);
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
