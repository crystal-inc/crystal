import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolPlayground } from '../../src/components/tool-playground';

// jsdom lays nothing out, so each layer reports a real box for the
// pointer-to-canvas math the component runs on every event.
const SURFACE = { width: 800, height: 600 } as const;

function mockBox(element: HTMLElement, width: number, height: number): HTMLElement {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect);
  return element;
}

/** The drawable canvas — pointer target for creating/moving/resizing. */
function canvasOf(container: HTMLElement): HTMLElement {
  const canvas = container.querySelector<HTMLElement>('[data-playground-canvas]');
  if (!canvas) throw new Error('playground canvas not rendered');
  return mockBox(canvas, SURFACE.width, SURFACE.height);
}

/** The tool window's boundary — crossing it sprays the particles. */
function toolOf(container: HTMLElement): HTMLElement {
  const tool = container.querySelector<HTMLElement>('[data-tool-playground]');
  if (!tool) throw new Error('playground boundary not rendered');
  return mockBox(tool, SURFACE.width, 640);
}

/** Drag-creates the single rect: (350, 250) → (450, 350) = a 100×100. */
function createRect(surface: HTMLElement) {
  fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 350, clientY: 250 });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 450, clientY: 350 });
  fireEvent.pointerUp(surface, { pointerId: 1, clientX: 450, clientY: 350 });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Raw pointer events on purpose: userEvent resolves coordinates through
// layout, which jsdom does not perform; a drawing surface is exactly the
// "specific synthetic event" case fireEvent exists for.
describe('ToolPlayground', () => {
  it('draws the rect from a left-button drag and selects it with a size badge', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);

    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 300, clientY: 250 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 300, clientY: 250 });

    const rect = container.querySelector<HTMLElement>('[data-playground-rect]');
    expect(rect).toBeTruthy();
    expect(rect?.style.left).toBe('12.5%'); // 100 / 800
    expect(rect?.style.width).toBe('25%'); // 200 / 800
    expect(rect?.style.top).toBe(`${(100 / 600) * 100}%`);
    expect(rect?.style.height).toBe('25%'); // 150 / 600
    expect(rect?.textContent).toContain('200 × 150');
  });

  it('the agent turns the drawn shape into the element its proportions suggest', () => {
    // jsdom has no WAAPI, so the staged flight is skipped and the element
    // lands instantly — which is exactly the reduced-motion contract.
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);

    // A long flat strip → button.
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 420, clientY: 150 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 420, clientY: 150 });
    const button = container.querySelector('[data-playground-element="button"]');
    expect(button).toBeTruthy();
    expect(button?.textContent).toContain('Get started');

    // A card-shaped drag → card, with REAL copy, not placeholder bars.
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 500, clientY: 200 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 700, clientY: 400 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 700, clientY: 400 });
    const card = container.querySelector('[data-playground-element="card"]');
    expect(card).toBeTruthy();
    expect(card?.textContent).toContain('Weekly analytics');
  });

  it('reads the composition: a strip drawn above an existing button becomes a heading', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);

    // The button first…
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 100, clientY: 300 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 420, clientY: 350 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 420, clientY: 350 });
    expect(container.querySelector('[data-playground-element="button"]')).toBeTruthy();

    // …then a strip directly above it: same proportions would normally be a
    // button too, but over a button it reads as the composition's heading.
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 100, clientY: 190 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 420, clientY: 245 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 420, clientY: 245 });
    const heading = container.querySelector('[data-playground-element="heading"]');
    expect(heading).toBeTruthy();
    expect(heading?.textContent).toContain('Design without limits');
  });

  it('creates nothing on a plain click — only a real drag draws', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);

    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 400, clientY: 300 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 400, clientY: 300 });

    expect(container.querySelectorAll('[data-playground-rect]')).toHaveLength(0);
  });

  it('moves the existing rect on a body drag instead of creating another', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);
    createRect(surface);
    const rect = container.querySelector<HTMLElement>('[data-playground-rect]')!;

    fireEvent.pointerDown(rect, { button: 0, pointerId: 1, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 500, clientY: 380 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 500, clientY: 380 });

    const rects = container.querySelectorAll<HTMLElement>('[data-playground-rect]');
    expect(rects).toHaveLength(1);
    expect(rects[0]?.style.left).toBe(`${(450 / 800) * 100}%`); // grabbed 50px in
    expect(rects[0]?.style.top).toBe(`${(330 / 600) * 100}%`);
    expect(rects[0]?.style.width).toBe('12.5%'); // size untouched by a move
  });

  it('resizes from a corner handle about the opposite corner, badge tracking live size', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);
    createRect(surface); // rect at (350, 250), 100×100
    const handle = container.querySelector<HTMLElement>('[data-handle="se"]')!;

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 450, clientY: 350 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 650, clientY: 550 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 650, clientY: 550 });

    const rect = container.querySelector<HTMLElement>('[data-playground-rect]');
    expect(rect?.style.left).toBe(`${(350 / 800) * 100}%`); // anchor (nw) fixed
    expect(rect?.style.width).toBe(`${(300 / 800) * 100}%`);
    expect(rect?.style.height).toBe('50%'); // 300 / 600
    expect(rect?.textContent).toContain('300 × 300');
  });

  it('resizes only one axis from an edge-midpoint handle', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);
    createRect(surface); // rect at (350, 250), 100×100
    const handle = container.querySelector<HTMLElement>('[data-handle="e"]')!;

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 450, clientY: 300 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 600, clientY: 500 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 600, clientY: 500 });

    const rect = container.querySelector<HTMLElement>('[data-playground-rect]');
    expect(rect?.style.width).toBe(`${(250 / 800) * 100}%`); // 350 → 600
    expect(rect?.style.height).toBe(`${(100 / 600) * 100}%`); // untouched
    expect(rect?.style.top).toBe(`${(250 / 600) * 100}%`); // untouched
    expect(rect?.textContent).toContain('250 × 100');
  });

  it('swaps the tool cursor per context: move over the body, directional arrows over handles', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);
    // The cursor is measured against the WINDOW (it covers the whole tool,
    // chrome included), so the boundary needs a real box too.
    toolOf(container);
    createRect(surface); // rect at (350, 250), 100×100
    const cursor = () =>
      container.querySelector('[data-playground-cursor]')?.getAttribute('data-cursor-kind');

    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 50, clientY: 50 });
    expect(cursor()).toBe('default');

    const rect = container.querySelector<HTMLElement>('[data-playground-rect]')!;
    fireEvent.pointerMove(rect, { pointerId: 1, clientX: 400, clientY: 300 });
    expect(cursor()).toBe('move');

    fireEvent.pointerMove(container.querySelector('[data-handle="e"]')!, {
      pointerId: 1, clientX: 450, clientY: 300,
    });
    expect(cursor()).toBe('ew');

    fireEvent.pointerMove(container.querySelector('[data-handle="n"]')!, {
      pointerId: 1, clientX: 400, clientY: 250,
    });
    expect(cursor()).toBe('ns');

    fireEvent.pointerMove(container.querySelector('[data-handle="se"]')!, {
      pointerId: 1, clientX: 450, clientY: 350,
    });
    expect(cursor()).toBe('nwse');

    fireEvent.pointerMove(container.querySelector('[data-handle="ne"]')!, {
      pointerId: 1, clientX: 450, clientY: 250,
    });
    expect(cursor()).toBe('nesw');
  });

  it('empty-canvas click with a selection only deselects; a rect click reselects it', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);
    createRect(surface);
    expect(container.querySelector('[data-handle="nw"]')).toBeTruthy();

    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 50, clientY: 50 });
    expect(container.querySelector('[data-handle="nw"]')).toBeNull();
    expect(container.querySelectorAll('[data-playground-rect]')).toHaveLength(1);

    const rect = container.querySelector<HTMLElement>('[data-playground-rect]')!;
    fireEvent.pointerDown(rect, { button: 0, pointerId: 1, clientX: 400, clientY: 300 });
    fireEvent.pointerUp(rect, { pointerId: 1, clientX: 400, clientY: 300 });
    expect(container.querySelector('[data-handle="nw"]')).toBeTruthy();
  });

  it('adds another rect: an empty-canvas drag draws a second one and selects it', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);
    createRect(surface);

    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 60, clientY: 60 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 200, clientY: 160 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 200, clientY: 160 });

    const rects = container.querySelectorAll<HTMLElement>('[data-playground-rect]');
    expect(rects).toHaveLength(2);
    // The new rect carries the selection; the first is deselected.
    expect(rects[1]!.querySelector('[data-handle="nw"]')).toBeTruthy();
    expect(rects[0]!.querySelector('[data-handle="nw"]')).toBeNull();
    // Each rect stays independently editable: dragging the FIRST body moves
    // and selects it, without touching the second.
    fireEvent.pointerDown(rects[0]!, { button: 0, pointerId: 1, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 500, clientY: 300 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 500, clientY: 300 });
    expect(rects[0]!.style.left).toBe('56.25%');
    expect(rects[0]!.querySelector('[data-handle="nw"]')).toBeTruthy();
    expect(rects[1]!.querySelector('[data-handle="nw"]')).toBeNull();
  });

  // The Layers panel + Inspector are the REAL product panels inside the
  // snapshot iframe, driven through contentDocument — jsdom loads no iframe
  // content, so their mirroring is covered by editor-panel-sync.dom.test.ts
  // against the embed file itself.

  it('never click-creates, selected or not — clicks only manage selection', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);
    createRect(surface);
    // First empty click: deselect only.
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 100, clientY: 100 });
    expect(container.querySelectorAll('[data-playground-rect]')).toHaveLength(1);
    // Second empty click, nothing selected: STILL no new shape.
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 100, clientY: 100 });
    expect(container.querySelectorAll('[data-playground-rect]')).toHaveLength(1);
  });

  it('sprays gradient particles at the entry point and clears them after the burst', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<ToolPlayground />);
      const surface = toolOf(container);

      fireEvent.pointerEnter(surface, { pointerId: 1, clientX: 200, clientY: 0 });
      const particles = container.querySelectorAll<HTMLElement>('[data-playground-particle]');
      expect(particles.length).toBeGreaterThan(0);
      expect(particles[0]?.style.left).toBe('200px');

      // Re-entering within the cooldown does not stack a second burst.
      fireEvent.pointerLeave(surface);
      fireEvent.pointerEnter(surface, { pointerId: 1, clientX: 300, clientY: 0 });
      expect(
        container.querySelectorAll('[data-playground-particle]'),
      ).toHaveLength(particles.length);

      act(() => vi.advanceTimersByTime(1200));
      expect(container.querySelector('[data-playground-particle]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sprays outward from the crossed edge: sideways on a side, 45° in a corner', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<ToolPlayground />);
      const surface = toolOf(container);

      // Left-edge entry, far from corners → every particle flies left.
      fireEvent.pointerEnter(surface, { pointerId: 1, clientX: 0, clientY: 300 });
      const sideways = [...container.querySelectorAll<HTMLElement>('[data-playground-particle]')];
      expect(sideways.length).toBeGreaterThan(0);
      for (const particle of sideways) {
        expect(parseFloat(particle.style.getPropertyValue('--particle-x'))).toBeLessThan(0);
      }

      act(() => vi.advanceTimersByTime(1200));

      // Top-left corner entry → up-and-left on both axes.
      fireEvent.pointerEnter(surface, { pointerId: 1, clientX: 10, clientY: 10 });
      const corner = [...container.querySelectorAll<HTMLElement>('[data-playground-particle]')];
      expect(corner.length).toBeGreaterThan(0);
      for (const particle of corner) {
        expect(parseFloat(particle.style.getPropertyValue('--particle-x'))).toBeLessThan(0);
        expect(parseFloat(particle.style.getPropertyValue('--particle-y'))).toBeLessThan(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('switches the spray to white when the entry point sits inside the preview background', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(
        <div data-hero-visual><ToolPlayground /></div>,
      );
      mockBox(container.firstElementChild as HTMLElement, 800, 600);
      const surface = toolOf(container);

      fireEvent.pointerEnter(surface, { pointerId: 1, clientX: 300, clientY: 590 });
      const white = [...container.querySelectorAll<HTMLElement>('[data-playground-particle]')];
      expect(white.length).toBeGreaterThan(0);
      for (const particle of white) {
        expect(particle.style.backgroundColor).toBe('rgb(255, 255, 255)');
      }

      act(() => vi.advanceTimersByTime(1200));

      fireEvent.pointerEnter(surface, { pointerId: 1, clientX: 300, clientY: -10 });
      const colored = [...container.querySelectorAll<HTMLElement>('[data-playground-particle]')];
      expect(colored.length).toBeGreaterThan(0);
      expect(
        colored.some((p) => p.style.backgroundColor !== 'rgb(255, 255, 255)'),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('sprays ink-black particles at the exit edge when the cursor leaves', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<ToolPlayground />);
      const surface = toolOf(container);

      fireEvent.pointerEnter(surface, { pointerId: 1, clientX: 300, clientY: 0 });
      act(() => vi.advanceTimersByTime(1200)); // past cooldown + entry burst lifetime

      fireEvent.pointerLeave(surface, { pointerId: 1, clientX: 0, clientY: 300 });
      const particles = [...container.querySelectorAll<HTMLElement>('[data-playground-particle]')];
      expect(particles.length).toBeGreaterThan(0);
      for (const particle of particles) {
        expect(particle.style.backgroundColor).toBe('rgb(11, 11, 11)');
        // Left-edge exit → the spray flies outward, to the left.
        expect(parseFloat(particle.style.getPropertyValue('--particle-x'))).toBeLessThan(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores non-primary buttons and stays a decorative surface', () => {
    const { container } = render(<ToolPlayground />);
    const surface = canvasOf(container);

    fireEvent.pointerDown(surface, { button: 2, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 200, clientY: 200 });

    expect(container.querySelector('[data-playground-rect]')).toBeNull();
    expect(
      surface.closest('[data-tool-playground]')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });
});
