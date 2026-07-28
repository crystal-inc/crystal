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
import {
  Panel,
  usePanelController,
  type PanelControllerOptions,
} from '@/shared/panel';
import { createPanelStorage } from './testStorage';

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
      <Panel.Root>
        <div>content</div>
        <Panel.ResizeHandle />
      </Panel.Root>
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
