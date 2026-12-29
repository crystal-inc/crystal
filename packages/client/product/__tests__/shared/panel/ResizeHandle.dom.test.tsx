/**
 * Panel resize: drag handle behaviour, clamping, and persistence.
 *
 * Pointer drags use `fireEvent` (not userEvent) because we need precise
 * `clientX` control across a down → move → up sequence: the one case the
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
  handleProps: React.ComponentProps<typeof Panel.ResizeHandle> = {},
) {
  return render(
    <TestPanelProvider
      side='left'
      defaultSize={240}
      minSize={200}
      maxSize={600}
      {...props}
    >
      <Panel.Docked>
        <div>content</div>
        <Panel.ResizeHandle {...handleProps} />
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

  it('tabs to the left separator and resizes with arrows, Home, and End', async () => {
    const user = userEvent.setup();
    renderPanel({ side: 'left', defaultSize: 240 });
    await user.tab();

    const handle = screen.getByRole('separator');
    expect(document.activeElement).toBe(handle);
    expect(handle.className).toContain('outline-none');
    expect(handle.getAttribute('aria-valuemin')).toBe('200');
    expect(handle.getAttribute('aria-valuemax')).toBe('600');
    expect(handle.getAttribute('aria-valuenow')).toBe('240');
    expect(handle.getAttribute('aria-orientation')).toBe('vertical');

    await user.keyboard('{ArrowRight}');
    expect(aside().style.width).toBe('248px');
    expect(handle.getAttribute('aria-valuenow')).toBe('248');

    await user.keyboard('{Home}');
    expect(aside().style.width).toBe('200px');

    await user.keyboard('{End}');
    expect(aside().style.width).toBe('600px');
  });

  it('uses the right panel’s inner edge for keyboard and pointer resizing', async () => {
    const user = userEvent.setup();
    renderPanel({ side: 'right', defaultSize: 240 });
    const handle = screen.getByRole('separator');
    handle.focus();

    await user.keyboard('{ArrowLeft}');
    expect(aside().style.width).toBe('248px');

    await user.keyboard('{ArrowRight}');
    expect(aside().style.width).toBe('240px');
    drag(240, 180);
    expect(aside().style.width).toBe('300px');
    drag(300, 240);
    expect(aside().style.width).toBe('360px');
  });

  it('grows a left panel with the pointer and clamps both limits', () => {
    renderPanel({ side: 'left', defaultSize: 240 });
    drag(240, 300); // +60
    expect(aside().style.width).toBe('300px');
    drag(300, 5000);
    expect(aside().style.width).toBe('600px');

    drag(600, 0);
    expect(aside().style.width).toBe('200px');
  });

  it('reads the initial width from the injected persistence port', () => {
    const sizeKey = 'panel:left:width';
    const { storage } = createPanelStorage({ [sizeKey]: 420 });
    renderPanel({
      defaultSize: 240,
      persistence: { storage, sizeKey },
    });
    expect(aside().style.width).toBe('420px');
  });

  it('clamps a persisted width that is out of range', () => {
    const sizeKey = 'panel:left:width';
    const { storage } = createPanelStorage({ [sizeKey]: 9999 });
    renderPanel({
      defaultSize: 240,
      maxSize: 600,
      persistence: { storage, sizeKey },
    });
    expect(aside().style.width).toBe('600px');
  });

  it('saves a pending keyboard resize on unmount without repeating a completed save', async () => {
    const user = userEvent.setup();
    const sizeKey = 'panel:left:width';
    const { storage, set } = createPanelStorage({ [sizeKey]: 240 });
    const first = renderPanel({ persistence: { storage, sizeKey } });
    screen.getByRole('separator').focus();
    await user.keyboard('{ArrowRight}');
    expect(aside().style.width).toBe('248px');
    first.unmount();
    expect(set).toHaveBeenCalledExactlyOnceWith(sizeKey, 248);
    const second = renderPanel({ persistence: { storage, sizeKey } });
    expect(aside().style.width).toBe('248px');
    drag(248, 260);
    expect(set).toHaveBeenCalledTimes(2);
    second.unmount();
    expect(set).toHaveBeenCalledTimes(2);
  });

  it('coalesces pointer moves and persists the final clamped width on pointer-up', () => {
    vi.useFakeTimers();
    try {
      const sizeKey = 'panel:left:width';
      const { storage, set } = createPanelStorage();
      renderPanel({
        side: 'left',
        defaultSize: 240,
        maxSize: 600,
        persistence: { storage, sizeKey },
      });

      const handle = screen.getByRole('separator');
      fireEvent.pointerDown(handle, { clientX: 240, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 280, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 360, pointerId: 1 });
      fireEvent.pointerMove(handle, { clientX: 5000, pointerId: 1 });
      expect(set).not.toHaveBeenCalled();

      fireEvent.pointerUp(handle, { clientX: 5000, pointerId: 1 });
      expect(set).toHaveBeenCalledOnce();
      expect(set).toHaveBeenCalledWith(sizeKey, 600);

      act(() => vi.advanceTimersByTime(200));
      expect(set).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * The same handle, measured on the other axis. `side` names the edge the panel
 * is anchored to, so `top` is to `left` what `bottom` is to `right`: the handle
 * sits on the far edge, and dragging away from the anchor grows the panel.
 */
describe('Panel.ResizeHandle: vertical axis', () => {
  afterEach(() => {
    cleanup();
  });

  function renderVertical(
    props: Partial<Omit<TestPanelProviderProps, 'children'>> = {},
    handleProps: React.ComponentProps<typeof Panel.ResizeHandle> = {},
  ) {
    return render(
      <TestPanelProvider
        side='top'
        defaultSize={240}
        minSize={100}
        maxSize={400}
        {...props}
      >
        <Panel.Docked>
          <div>content</div>
          <Panel.ResizeHandle {...handleProps} />
        </Panel.Docked>
      </TestPanelProvider>,
    );
  }

  function dragY(fromY: number, ...positions: number[]) {
    const handle = screen.getByRole('separator');
    fireEvent.pointerDown(handle, { clientY: fromY, pointerId: 1 });
    for (const clientY of positions) {
      fireEvent.pointerMove(handle, { clientY, pointerId: 1 });
    }
    fireEvent.pointerUp(handle, {
      clientY: positions.at(-1) ?? fromY,
      pointerId: 1,
    });
  }

  it('grows a top panel when dragged DOWN and shrinks it when dragged up', () => {
    renderVertical({ side: 'top', defaultSize: 240 });

    dragY(500, 560);
    expect(aside().style.height).toBe('300px');

    dragY(560, 500);
    expect(aside().style.height).toBe('240px');

    dragY(500, 5000);
    expect(aside().style.height).toBe('400px');

    dragY(500, -5000);
    expect(aside().style.height).toBe('100px');
  });

  it('inverts the sign for a bottom panel: dragging UP grows it', () => {
    renderVertical({ side: 'bottom', defaultSize: 240 });

    dragY(500, 440);
    expect(aside().style.height).toBe('300px');
  });

  it('resizes with the vertical arrows, and ignores the horizontal ones', async () => {
    const user = userEvent.setup();
    renderVertical({ side: 'top', defaultSize: 240 });
    const handle = screen.getByRole('separator');
    expect(handle.getAttribute('aria-orientation')).toBe('horizontal');
    expect(aside().style.height).toBe('240px');
    expect(aside().style.width).toBe('');
    handle.focus();

    await user.keyboard('{ArrowDown}');
    expect(aside().style.height).toBe('248px');

    await user.keyboard('{ArrowUp}');
    expect(aside().style.height).toBe('240px');

    // Left/Right belong to the other axis and must not move this panel.
    await user.keyboard('{ArrowRight}{ArrowLeft}');
    expect(aside().style.height).toBe('240px');
  });
});
