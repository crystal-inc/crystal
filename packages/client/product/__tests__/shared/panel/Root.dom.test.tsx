import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Panel,
  usePanelContext,
  usePanelController,
  type PanelControllerOptions,
} from '@/shared/panel';
import { createPanelStorage } from './testStorage';

type ProviderProps = PanelControllerOptions;
type RootProps = ComponentProps<typeof Panel.Root>;

function TestPanelProvider({
  children,
  ...options
}: ProviderProps & { children: ReactNode }) {
  const value = usePanelController(options);
  return <Panel.Provider {...value}>{children}</Panel.Provider>;
}

function ToggleTwiceButton() {
  const { actions } = usePanelContext();
  return (
    <button
      type='button'
      onClick={() => {
        actions.toggle();
        actions.toggle();
      }}
    >
      Toggle panel twice
    </button>
  );
}

function renderPanel(
  provider: Partial<ProviderProps> = {},
  root: Partial<RootProps> = {},
) {
  return render(
    <TestPanelProvider side='left' defaultWidth={240} {...provider}>
      <Panel.Root {...root}>content</Panel.Root>
    </TestPanelProvider>,
  );
}

function panel() {
  return screen.getByRole('complementary');
}

describe('Panel.Root', () => {
  afterEach(() => {
    cleanup();
  });

  it('fills its flex parent and stays flat in the docked variant', () => {
    renderPanel(
      { side: 'left', offset: 0, ownGlass: false },
      { variant: 'docked' },
    );

    expect(panel().classList.contains('relative')).toBe(true);
    expect(panel().classList.contains('fixed')).toBe(false);
    expect(panel().classList.contains('bg-editor-shell')).toBe(true);
    expect(panel().style.width).toBe('240px');
    // Docked panels are flush with the shell — no rounding, no lift.
    expect(panel().classList.contains('rounded-2xl')).toBe(false);
    expect(panel().style.boxShadow).toBe('');
    expect(panel().style.top).toBe('');
    expect(panel().style.left).toBe('');
  });

  it('positions itself from the provider offsets in the floating variant', () => {
    renderPanel({ side: 'right', offset: 24, topOffset: 72, ownGlass: false });

    expect(panel().classList.contains('fixed')).toBe(true);
    expect(panel().classList.contains('rounded-2xl')).toBe(true);
    expect(panel().classList.contains('bg-editor-surface')).toBe(true);
    expect(panel().style.width).toBe('240px');
    expect(panel().style.right).toBe('24px');
    expect(panel().style.top).toBe('72px');
    expect(panel().style.bottom).toBe('24px');
    expect(panel().style.boxShadow).toBe('var(--editor-surface-shadow)');
    expect(panel().style.backdropFilter).toBe('none');
  });

  it('mirrors the floating offsets onto the left edge for a left panel', () => {
    renderPanel({ side: 'left', offset: 16, ownGlass: false });

    expect(panel().style.left).toBe('16px');
    expect(panel().style.right).toBe('');
    // `topOffset` defaults to `offset`.
    expect(panel().style.top).toBe('16px');
  });

  it('leaves the surface to <Glass> when the panel owns glass', () => {
    renderPanel({ side: 'right', offset: 8, ownGlass: true });

    // The opaque treatment must NOT be layered on top of the glass wrapper —
    // overriding its fill and filters is what made <Glass> dead weight before.
    // <Glass> is left to supply the blur it exists for.
    expect(panel().classList.contains('bg-editor-surface')).toBe(false);
    expect(panel().style.backdropFilter).toContain('var(--glass-blur)');
    expect(panel().style.border).toContain('var(--glass-border)');
  });

  it('survives a provider remount when a collapse key is given', async () => {
    const user = userEvent.setup();
    const collapsedKey = 'panel:right:collapsed';
    const { storage } = createPanelStorage();
    // The right inspector's provider UNMOUNTS whenever there is nothing to
    // inspect. Without persistence, coming back silently re-expands a panel
    // the user had hidden.
    const { unmount } = render(
      <TestPanelProvider
        side='right'
        defaultWidth={264}
        ownGlass={false}
        persistence={{ storage, collapsedKey }}
      >
        <Panel.Header title='Properties' />
        <Panel.Root>content</Panel.Root>
      </TestPanelProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Collapse panel' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    unmount();

    render(
      <TestPanelProvider
        side='right'
        defaultWidth={264}
        ownGlass={false}
        persistence={{ storage, collapsedKey }}
      >
        <Panel.Header title='Properties' />
        <Panel.Root>content</Panel.Root>
      </TestPanelProvider>,
    );

    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('keeps rendered and persisted collapse state aligned across batched toggles', async () => {
    const user = userEvent.setup();
    const collapsedKey = 'panel:right:collapsed';
    const { storage } = createPanelStorage();
    const renderPersistentPanel = () =>
      render(
        <TestPanelProvider
          side='right'
          defaultWidth={264}
          ownGlass={false}
          persistence={{ storage, collapsedKey }}
        >
          <ToggleTwiceButton />
          <Panel.Root>content</Panel.Root>
        </TestPanelProvider>,
      );

    const { unmount } = renderPersistentPanel();
    await user.click(
      screen.getByRole('button', { name: 'Toggle panel twice' }),
    );

    expect(screen.getByRole('complementary')).not.toBeNull();
    expect(storage.get(collapsedKey, true)).toBe(false);
    unmount();

    renderPersistentPanel();

    expect(screen.getByRole('complementary')).not.toBeNull();
  });

  it('accepts a template override for platform-specific insets', () => {
    renderPanel(
      { side: 'left', offset: 0, ownGlass: false },
      {
        variant: 'docked',
        style: { paddingTop: 'var(--macos-titlebar-panel-inset, 0px)' },
        className: 'custom-shell',
      },
    );

    expect(panel().style.paddingTop).toBe(
      'var(--macos-titlebar-panel-inset, 0px)',
    );
    expect(panel().classList.contains('custom-shell')).toBe(true);
  });

  it('can render a visual surface without adding a nested landmark', () => {
    renderPanel(
      { side: 'left', offset: 0, ownGlass: false },
      { as: 'div', variant: 'docked' },
    );

    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByText('content').parentElement?.tagName).toBe('DIV');
  });
});
