/**
 * Panel resize — drag handle behaviour, clamping, and persistence.
 *
 * Pointer drags use `fireEvent` (not userEvent) because we need precise
 * `clientX` control across a down → move → up sequence — the one case the
 * testing conventions reserve fireEvent for.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  act,
  render,
  screen,
  fireEvent,
  cleanup,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Panel,
  usePanelController,
  type PanelControllerOptions,
} from '@/shared/panel';
import { createPanelStorage } from './_testStorage';

interface TestPanelProviderProps extends PanelControllerOptions {
  children: React.ReactNode;
}

function TestPanelProvider({ children, ...options }: TestPanelProviderProps) {
  const value = usePanelController(options);
  return <Panel.Provider {...value}>{children}</Panel.Provider>;
}

function renderPanel(
  props: Partial<Omit<TestPanelProviderProps, 'children'>> = {},
) {
  return render(
    <TestPanelProvider
      side='left'
      defaultWidth={240}
      minWidth={200}
      maxWidth={600}
      {...props}
    >
      <Panel.Docked>
        <div>content</div>
        <Panel.ResizeHandle />
      </Panel.Docked>
    </TestPanelProvider>,
  );
}

function aside() {
  return screen.getByRole('complementary');
}

function drag(fromX: number, ...positions: number[]) {
  const handle = screen.getByRole('separator');
  fireEvent.pointerDown(handle, { clientX: fromX, pointerId: 1 });
  for (const clientX of positions) {
    fireEvent.pointerMove(handle, { clientX, pointerId: 1 });
  }
  fireEvent.pointerUp(handle, {
    clientX: positions.at(-1) ?? fromX,
    pointerId: 1,
  });
}

describe('Panel.ResizeHandle', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders a vertical separator handle', () => {
    renderPanel();
    const handle = screen.getByRole('separator');
    expect(handle.getAttribute('aria-orientation')).toBe('vertical');
  });

  it('exposes its current width and constraints to assistive technology', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.tab();

    const handle = screen.getByRole('separator');
    expect(document.activeElement).toBe(handle);
    expect(handle.getAttribute('aria-valuemin')).toBe('200');
    expect(handle.getAttribute('aria-valuemax')).toBe('600');
    expect(handle.getAttribute('aria-valuenow')).toBe('240');
  });

  it('resizes a left panel with arrows, Home, and End', async () => {
    const user = userEvent.setup();
    renderPanel({ side: 'left', defaultWidth: 240 });
    const handle = screen.getByRole('separator');
    handle.focus();

    await user.keyboard('{ArrowRight}');
    expect(aside().style.width).toBe('248px');
    expect(handle.getAttribute('aria-valuenow')).toBe('248');

    await user.keyboard('{Home}');
    expect(aside().style.width).toBe('200px');

    await user.keyboard('{End}');
    expect(aside().style.width).toBe('600px');
  });

  it('maps arrow direction to the inner edge of a right panel', async () => {
    const user = userEvent.setup();
    renderPanel({ side: 'right', defaultWidth: 240 });
    const handle = screen.getByRole('separator');
    handle.focus();

    await user.keyboard('{ArrowLeft}');
    expect(aside().style.width).toBe('248px');

    await user.keyboard('{ArrowRight}');
    expect(aside().style.width).toBe('240px');
  });

  it('grows a left panel when dragged right', () => {
    renderPanel({ side: 'left', defaultWidth: 240 });
    drag(240, 300); // +60
    expect(aside().style.width).toBe('300px');
  });

  it('grows a right panel when dragged left', () => {
    renderPanel({ side: 'right', defaultWidth: 300 });
    drag(300, 240); // -60 clientX → right panel grows by 60
    expect(aside().style.width).toBe('360px');
  });

  it('clamps to maxWidth', () => {
    renderPanel({ side: 'left', defaultWidth: 240, maxWidth: 600 });
    drag(240, 5000);
    expect(aside().style.width).toBe('600px');
  });

  it('clamps to minWidth', () => {
    renderPanel({ side: 'left', defaultWidth: 240, minWidth: 200 });
    drag(240, 0); // would be -240 → 0, clamped to 200
    expect(aside().style.width).toBe('200px');
  });

  it('reads the initial width from the injected persistence port', () => {
    const widthKey = 'panel:left:width';
    const { storage } = createPanelStorage({ [widthKey]: 420 });
    renderPanel({
      defaultWidth: 240,
      persistence: { storage, widthKey },
    });
    expect(aside().style.width).toBe('420px');
  });

  it('clamps a persisted width that is out of range', () => {
    const widthKey = 'panel:left:width';
    const { storage } = createPanelStorage({ [widthKey]: 9999 });
    renderPanel({
      defaultWidth: 240,
      maxWidth: 600,
      persistence: { storage, widthKey },
    });
    expect(aside().style.width).toBe('600px');
  });

  it('coalesces resize persistence and writes the final clamped width after 200ms', () => {
    vi.useFakeTimers();
    try {
      const widthKey = 'panel:left:width';
      const { storage, set } = createPanelStorage();
      renderPanel({
        side: 'left',
        defaultWidth: 240,
        maxWidth: 600,
        persistence: { storage, widthKey },
      });

      drag(240, 280, 360, 5000);
      expect(set).not.toHaveBeenCalled();

      act(() => vi.advanceTimersByTime(199));
      expect(set).not.toHaveBeenCalled();

      act(() => vi.advanceTimersByTime(1));
      expect(set).toHaveBeenCalledOnce();
      expect(set).toHaveBeenCalledWith(widthKey, 600);
    } finally {
      vi.useRealTimers();
    }
  });
});
