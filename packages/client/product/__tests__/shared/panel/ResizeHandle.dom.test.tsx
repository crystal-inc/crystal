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
      defaultSize={240}
      minSize={200}
      maxSize={600}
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
    renderPanel({ side: 'left', defaultSize: 240 });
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
    renderPanel({ side: 'right', defaultSize: 240 });
    const handle = screen.getByRole('separator');
    handle.focus();

    await user.keyboard('{ArrowLeft}');
    expect(aside().style.width).toBe('248px');

    await user.keyboard('{ArrowRight}');
    expect(aside().style.width).toBe('240px');
  });

  it('grows a left panel when dragged right', () => {
    renderPanel({ side: 'left', defaultSize: 240 });
    drag(240, 300); // +60
    expect(aside().style.width).toBe('300px');
  });

  it('grows a right panel when dragged left', () => {
    renderPanel({ side: 'right', defaultSize: 300 });
    drag(300, 240); // -60 clientX → right panel grows by 60
    expect(aside().style.width).toBe('360px');
  });

  it('clamps to maxSize', () => {
    renderPanel({ side: 'left', defaultSize: 240, maxSize: 600 });
    drag(240, 5000);
    expect(aside().style.width).toBe('600px');
  });

  it('clamps to minSize', () => {
    renderPanel({ side: 'left', defaultSize: 240, minSize: 200 });
    drag(240, 0); // would be -240 → 0, clamped to 200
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

  it('coalesces resize persistence and writes the final clamped width after 200ms', () => {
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

      drag(240, 280, 360, 5000);
      expect(set).not.toHaveBeenCalled();

      act(() => vi.advanceTimersByTime(199));
      expect(set).not.toHaveBeenCalled();

      act(() => vi.advanceTimersByTime(1));
      expect(set).toHaveBeenCalledOnce();
      expect(set).toHaveBeenCalledWith(sizeKey, 600);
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
describe('Panel.ResizeHandle — vertical axis', () => {
  afterEach(() => {
    cleanup();
  });

  function renderVertical(
    props: Partial<Omit<TestPanelProviderProps, 'children'>> = {},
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
          <Panel.ResizeHandle />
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

  it('separates a vertically-sized panel with a HORIZONTAL rule', () => {
    renderVertical();
    expect(screen.getByRole('separator').getAttribute('aria-orientation')).toBe(
      'horizontal',
    );
  });

  it('sizes the panel by HEIGHT, leaving width to the container', () => {
    renderVertical();
    expect(aside().style.height).toBe('240px');
    expect(aside().style.width).toBe('');
  });

  it('grows a top panel when dragged DOWN and shrinks it when dragged up', () => {
    renderVertical({ side: 'top', defaultSize: 240 });

    dragY(500, 560);
    expect(aside().style.height).toBe('300px');

    dragY(560, 500);
    expect(aside().style.height).toBe('240px');
  });

  it('inverts the sign for a bottom panel — dragging UP grows it', () => {
    renderVertical({ side: 'bottom', defaultSize: 240 });

    dragY(500, 440);
    expect(aside().style.height).toBe('300px');
  });

  it('resizes with the vertical arrows, and ignores the horizontal ones', async () => {
    const user = userEvent.setup();
    renderVertical({ side: 'top', defaultSize: 240 });
    const handle = screen.getByRole('separator');
    handle.focus();

    await user.keyboard('{ArrowDown}');
    expect(aside().style.height).toBe('248px');

    await user.keyboard('{ArrowUp}');
    expect(aside().style.height).toBe('240px');

    // Left/Right belong to the other axis and must not move this panel.
    await user.keyboard('{ArrowRight}{ArrowLeft}');
    expect(aside().style.height).toBe('240px');
  });

  it('clamps a vertical drag to its own min and max', () => {
    renderVertical({ side: 'top', defaultSize: 240, minSize: 100, maxSize: 400 });

    dragY(500, 5000);
    expect(aside().style.height).toBe('400px');

    dragY(500, -5000);
    expect(aside().style.height).toBe('100px');
  });
});

/**
 * The rule at rest. A handle on a panel's OUTER edge sits against a border its
 * surface already draws; a handle DIVIDING one surface has none, and without a
 * rule the split is invisible.
 */
describe('Panel.ResizeHandle — resting rule', () => {
  afterEach(() => {
    cleanup();
  });

  function renderWithHandle(showSeparator: boolean) {
    return render(
      <TestPanelProvider side='top' defaultSize={240} minSize={100} maxSize={400}>
        <Panel.Region>
          <div>content</div>
          <Panel.ResizeHandle showSeparator={showSeparator} />
        </Panel.Region>
      </TestPanelProvider>,
    );
  }

  /** The rule is the handle's only child. */
  function rule() {
    const line = screen.getByRole('separator').firstElementChild;
    if (!(line instanceof HTMLElement)) throw new Error('handle drew no rule');
    return line;
  }

  it('draws nothing at rest by default', () => {
    renderWithHandle(false);
    expect(rule().className).toContain('bg-transparent');
    expect(rule().className).not.toContain('--panel-separator');
  });

  it('draws the panel separator at rest when asked', () => {
    renderWithHandle(true);
    expect(rule().className).toContain('bg-[var(--panel-separator)]');
    expect(rule().className).not.toContain('bg-transparent');
  });

  it('keeps the rule a hairline — half a pixel, not a whole one', () => {
    renderWithHandle(true);
    // `h-px` would be one CSS pixel, i.e. twice the section separator on a 2x
    // display. The thickness is set explicitly for that reason.
    expect(rule().style.height).toBe('0.5px');
  });

  it('still brightens on hover and while dragging', () => {
    renderWithHandle(true);
    expect(rule().className).toContain('group-hover:bg-primary/60');
    expect(rule().className).toContain('group-active:bg-primary');
  });
});

/**
 * A region divided from a neighbour by a rule has a different relationship to
 * its size than a docked panel does. A panel's edge is where the user put it,
 * full or empty. A rule that floats below the content, with a band of nothing
 * above it and the neighbour going without, is just wrong.
 */
describe('Panel.Region — size as a ceiling', () => {
  afterEach(() => {
    cleanup();
  });

  function renderRegion(fit: 'exact' | 'content') {
    return render(
      <TestPanelProvider side='top' defaultSize={240} minSize={10} maxSize={400}>
        <Panel.Region as='section' fit={fit} aria-label='Region'>
          <div>content</div>
          <Panel.ResizeHandle />
        </Panel.Region>
      </TestPanelProvider>,
    );
  }

  const region = () => screen.getByRole('region', { name: 'Region' });

  it('takes the whole size by default, however little it holds', () => {
    renderRegion('exact');

    expect(region().style.height).toBe('240px');
    expect(region().style.maxHeight).toBe('');
  });

  it('spends the size as a limit when asked to fit its content', () => {
    renderRegion('content');

    // No fixed height: the region is as tall as what it holds, and the size
    // only says how tall it may get.
    expect(region().style.height).toBe('');
    expect(region().style.maxHeight).toBe('240px');
  });

  it('still resizes — the ceiling is what the drag moves', () => {
    renderRegion('content');
    const handle = screen.getByRole('separator');
    handle.focus();

    fireEvent.pointerDown(handle, { clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 440, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 440, pointerId: 1 });

    expect(region().style.maxHeight).toBe('180px');
  });
});
