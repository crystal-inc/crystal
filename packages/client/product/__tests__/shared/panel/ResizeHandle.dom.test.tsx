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

/** The invisible proximity target centred on the edge being resized. */
function proximityTarget() {
  const element = screen.getByRole('separator').children.item(1);
  if (!(element instanceof HTMLElement)) {
    throw new Error('handle drew no proximity target');
  }
  return element;
}

/** The gradient line revealed when that proximity target is hovered. */
function hoverLine() {
  const element = proximityTarget().firstElementChild;
  if (!(element instanceof HTMLElement)) {
    throw new Error('proximity target drew no hover line');
  }
  return element;
}

/** The masked full-surface border used when an edge belongs to a rounded card. */
function roundedOutline() {
  const element = screen
    .getByRole('separator')
    .querySelector('[data-panel-resize-outline]');
  if (!(element instanceof HTMLElement)) {
    throw new Error('handle drew no rounded surface outline');
  }
  return element;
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

  it('reveals a fading vertical line only when the cursor nears the edge', () => {
    renderPanel();

    const handle = screen.getByRole('separator');
    expect(handle.className).toContain('w-6');
    expect(handle.className).toContain('translate-x-1/2');
    expect(proximityTarget().className).toContain('inset-0');
    expect(hoverLine().className).toContain('opacity-0');
    expect(hoverLine().className).toContain('group-hover:opacity-100');
    expect(hoverLine().className).toContain('h-1/3');
    expect(hoverLine().className).toContain('max-h-64');
    expect(hoverLine().className).not.toContain('rounded-full');
    expect(hoverLine().style.width).toBe('1px');
    expect(hoverLine().style.backgroundImage).toContain(
      'linear-gradient(to bottom',
    );
    expect(hoverLine().style.backgroundImage).toContain('35%');
    expect(hoverLine().style.backgroundImage).toContain('65%');
  });

  it('moves the vertical hover line with the cursor along the edge', () => {
    renderPanel();

    const handle = screen.getByRole('separator');
    vi.spyOn(handle, 'getBoundingClientRect').mockReturnValue({
      x: 240,
      y: 100,
      top: 100,
      right: 246,
      bottom: 400,
      left: 240,
      width: 6,
      height: 300,
      toJSON: () => ({}),
    });

    fireEvent.pointerMove(proximityTarget(), { clientY: 180 });
    expect(
      handle.style.getPropertyValue('--panel-resize-indicator-position'),
    ).toBe('80px');

    fireEvent.pointerMove(proximityTarget(), { clientY: 320 });
    expect(
      handle.style.getPropertyValue('--panel-resize-indicator-position'),
    ).toBe('220px');
  });

  it('keeps the moving line within the edge at both ends', () => {
    renderPanel();

    const handle = screen.getByRole('separator');
    vi.spyOn(handle, 'getBoundingClientRect').mockReturnValue({
      x: 240,
      y: 100,
      top: 100,
      right: 246,
      bottom: 400,
      left: 240,
      width: 6,
      height: 300,
      toJSON: () => ({}),
    });

    fireEvent.pointerMove(proximityTarget(), { clientY: 50 });
    expect(
      handle.style.getPropertyValue('--panel-resize-indicator-position'),
    ).toBe('0px');

    fireEvent.pointerMove(proximityTarget(), { clientY: 450 });
    expect(
      handle.style.getPropertyValue('--panel-resize-indicator-position'),
    ).toBe('300px');
  });

  it('follows a rounded card border instead of drawing a separate straight line', () => {
    renderPanel({}, { surfaceRadius: 10 });

    const outline = roundedOutline();
    expect(outline.className).toContain('group-hover:opacity-100');
    expect(outline.style.width).toBe('240px');
    expect(outline.style.height).toBe('100%');
    expect(outline.style.borderRadius).toBe('10px');
    expect(outline.style.border).toContain('var(--foreground)');
    expect(outline.style.maskImage).toContain(
      'radial-gradient(circle 56px at 100% var(--panel-resize-indicator-position, 50%)',
    );
    expect(proximityTarget().childElementCount).toBe(0);
  });

  it('can move the visible line outward to an adjacent surface boundary', () => {
    renderPanel({}, { indicatorOffset: 12 });

    expect(hoverLine().style.left).toBe('calc(50% + 12px)');
  });

  it('exposes its current width and constraints to assistive technology', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.tab();

    const handle = screen.getByRole('separator');
    expect(document.activeElement).toBe(handle);
    expect(handle.className).toContain('outline-none');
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
describe('Panel.ResizeHandle — vertical axis', () => {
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

  it('separates a vertically-sized panel with a HORIZONTAL rule', () => {
    renderVertical();
    expect(screen.getByRole('separator').getAttribute('aria-orientation')).toBe(
      'horizontal',
    );
  });

  it('turns the hover-only fading line horizontally on a bottom edge', () => {
    renderVertical();

    const handle = screen.getByRole('separator');
    expect(handle.className).toContain('h-6');
    expect(handle.className).toContain('translate-y-1/2');
    expect(proximityTarget().className).toContain('inset-0');
    expect(hoverLine().className).toContain('opacity-0');
    expect(hoverLine().className).toContain('group-hover:opacity-100');
    expect(hoverLine().className).toContain('w-1/3');
    expect(hoverLine().className).toContain('max-w-64');
    expect(hoverLine().className).not.toContain('rounded-full');
    expect(hoverLine().style.height).toBe('1px');
    expect(hoverLine().style.backgroundImage).toContain(
      'linear-gradient(to right',
    );
  });

  it('positions the horizontal line when the cursor enters from outside', () => {
    renderVertical();

    const handle = screen.getByRole('separator');
    vi.spyOn(handle, 'getBoundingClientRect').mockReturnValue({
      x: 40,
      y: 240,
      top: 240,
      right: 340,
      bottom: 246,
      left: 40,
      width: 300,
      height: 6,
      toJSON: () => ({}),
    });

    fireEvent.pointerEnter(proximityTarget(), { clientX: 250 });
    expect(
      handle.style.getPropertyValue('--panel-resize-indicator-position'),
    ).toBe('210px');
  });

  it('wraps the hover affordance around both bottom corners', () => {
    renderVertical({}, { surfaceRadius: 10 });

    const outline = roundedOutline();
    expect(outline.style.width).toBe('100%');
    expect(outline.style.height).toBe('240px');
    expect(outline.style.borderRadius).toBe('10px');
    expect(outline.style.maskImage).toContain(
      'radial-gradient(circle 56px at var(--panel-resize-indicator-position, 50%) 100%',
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
    renderVertical({
      side: 'top',
      defaultSize: 240,
      minSize: 100,
      maxSize: 400,
    });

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
      <TestPanelProvider
        side='top'
        defaultSize={240}
        minSize={100}
        maxSize={400}
      >
        <Panel.Region>
          <div>content</div>
          <Panel.ResizeHandle showSeparator={showSeparator} />
        </Panel.Region>
      </TestPanelProvider>,
    );
  }

  /** The optional static rule remains separate from the hover affordance. */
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

  it('leaves the separator static and reveals a separate line on proximity', () => {
    renderWithHandle(true);
    expect(rule().className).not.toContain('group-hover:bg-primary');
    expect(hoverLine().className).toContain('group-hover:opacity-100');
    expect(hoverLine().className).toContain('group-active:opacity-100');
  });
});
