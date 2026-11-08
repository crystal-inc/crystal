import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasInspectorTrigger,
  EditorZoomControl,
  useCanvasInspectorDisclosure,
} from '@/features/editor/templates/primary/InspectorControls';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { AppShell } from '@/shared/app-shell';
import { Panel } from '@/shared/panel';

function renderControls() {
  function TestEditorControls() {
    const [collapsed, setCollapsed] = useState(false);
    const toggle = () => setCollapsed((value) => !value);

    return (
      <Panel.Provider
        state={{
          collapsed,
          size: 264,
          side: 'right',
          offset: 12,
          topOffset: 84,
        }}
        actions={{ toggle, resize: () => undefined }}
        meta={{ minSize: 200, maxSize: 600 }}
      >
        <AppShell.Provider
          state={{ leftCollapsed: false, rightCollapsed: collapsed }}
          actions={{
            toggleLeft: () => undefined,
            toggleRight: toggle,
            back: () => undefined,
            forward: () => undefined,
          }}
          meta={{}}
        >
          <AppShell.RightPanel.Controls data-testid='inspector-controls'>
            <EditorZoomControl />
            <AppShell.PanelToggle
              side='right'
              surface='raised'
              collapsedLabel='Show inspector'
              expandedLabel='Hide inspector'
            />
          </AppShell.RightPanel.Controls>
          <AppShell.RightPanel.Overlay aria-label='Inspector'>
            <AppShell.RightPanel.Surface>
              Inspector content
            </AppShell.RightPanel.Surface>
          </AppShell.RightPanel.Overlay>
        </AppShell.Provider>
      </Panel.Provider>
    );
  }

  return render(<TestEditorControls />);
}

describe('EditorZoomControl', () => {
  afterEach(() => {
    cleanup();
    useViewportStore.getState().resetViewport();
  });

  it('updates the visible and accessible rounded zoom percentage after render', () => {
    useViewportStore.getState().setViewport({ scale: 1 });
    renderControls();

    expect(
      screen.getByRole('button', {
        name: 'Open view options, 100%',
      }).textContent,
    ).toContain('100%');

    act(() => {
      useViewportStore.getState().setViewport({ scale: 1.247 });
    });

    expect(
      screen.getByRole('button', {
        name: 'Open view options, 125%',
      }).textContent,
    ).toContain('125%');
  });

  it('exposes and toggles the floating view menu', async () => {
    useViewportStore.getState().setViewport({ scale: 1.25 });
    const user = userEvent.setup();
    renderControls();

    const closedCapsule = screen.getByRole('button', {
      name: 'Open view options, 125%',
    });
    expect(closedCapsule.getAttribute('aria-expanded')).toBe('false');
    expect(closedCapsule.getAttribute('aria-controls')).toBe('zoom-panel');

    await user.click(closedCapsule);

    expect(
      screen
        .getByRole('button', {
          name: 'Close view options, 125%',
        })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(
      screen.getByRole('region', { name: 'View and zoom options' }),
    ).not.toBeNull();

    await user.click(
      screen.getByRole('button', {
        name: 'Close view options, 125%',
      }),
    );

    expect(
      screen
        .getByRole('button', {
          name: 'Open view options, 125%',
        })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    expect(
      screen.queryByRole('region', { name: 'View and zoom options' }),
    ).toBeNull();
  });

  it('stays mounted while the shared panel toggle hides and restores the inspector', async () => {
    const user = userEvent.setup();
    renderControls();

    expect(
      screen.getByRole('complementary', { name: 'Inspector' }),
    ).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Hide inspector' }));

    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();
    const collapsedToggle = screen.getByRole('button', {
      name: 'Show inspector',
    });
    expect(collapsedToggle).not.toBeNull();
    expect(collapsedToggle.classList.contains('bg-app-surface')).toBe(true);
    expect(collapsedToggle.classList.contains('bg-app-control')).toBe(false);
    expect(
      screen.getByRole('button', { name: /Open view options/ }),
    ).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show inspector' }));

    expect(
      screen.getByRole('complementary', { name: 'Inspector' }),
    ).not.toBeNull();
  });
});

describe('Canvas inspector control', () => {
  afterEach(cleanup);

  it('renders one compact Canvas pill with its disclosure state', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();

    render(<CanvasInspectorTrigger expanded={false} onToggle={onToggle} />);

    const trigger = screen.getByRole('button', {
      name: 'Show canvas settings',
    });

    expect(trigger.textContent).toContain('Canvas');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe('canvas-inspector');
    expect(trigger.classList.contains('bg-app-surface')).toBe(true);
    expect(trigger.classList.contains('rounded-[12px]')).toBe(true);
    expect(trigger.classList.contains('rounded-[10px]')).toBe(false);

    await user.click(trigger);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('keeps the default inspector hidden until the Canvas pill requests it', () => {
    const { result } = renderHook(() =>
      useCanvasInspectorDisclosure({ content: 'default' }),
    );

    expect(result.current.collapsed).toBe(true);
    expect(result.current.showCanvasTrigger).toBe(true);

    act(() => result.current.toggleCanvas());
    expect(result.current.collapsed).toBe(false);

    act(() => result.current.toggleInspector());
    expect(result.current.collapsed).toBe(true);
  });

  it('always shows the inspector for inspectable content', () => {
    const { result } = renderHook(() =>
      useCanvasInspectorDisclosure({ content: 'selection' }),
    );

    expect(result.current.collapsed).toBe(false);
    expect(result.current.showCanvasTrigger).toBe(false);

    act(() => result.current.toggleInspector());
    expect(result.current.collapsed).toBe(false);
  });

  it('resets the Canvas disclosure after inspectable content takes over', () => {
    const { result, rerender } = renderHook(
      ({ content }) => useCanvasInspectorDisclosure({ content }),
      {
        initialProps: {
          content: 'default' as 'default' | 'selection',
        },
      },
    );

    act(() => result.current.toggleCanvas());
    expect(result.current.collapsed).toBe(false);

    rerender({ content: 'selection' });
    expect(result.current.collapsed).toBe(false);

    rerender({ content: 'default' });
    expect(result.current.collapsed).toBe(true);
  });
});
