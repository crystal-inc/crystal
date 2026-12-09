import { describe, it, expect, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { useRef } from 'react';
import { DragBounds } from '../../../src/overlays/drag/DragBounds';

function Harness() {
  const ref = useRef<HTMLDivElement | null>(null);
  return (
    <div
      ref={ref}
      data-handle
      style={{ position: 'fixed', left: '0px', top: '0px' }}
    >
      <DragBounds targetRef={ref} handleSelector='[data-handle]' active />
    </div>
  );
}

describe('useDragBounds', () => {
  // jsdom has no layout, so we stub getBoundingClientRect to give the element a
  // size + an off-screen position, then drive a resize to trigger the reclamp.
  // The pixel math itself is covered by clampOffscreen's invariants; this asserts
  // the wiring (reclamp on resize, clamped via clampOffscreen).
  it('re-clamps an off-screen element back into view on window resize', () => {
    const { container } = render(<Harness />);
    const node = container.querySelector('[data-handle]') as HTMLElement;
    Object.defineProperty(node, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        left: 5000,
        top: 5000,
        width: 200,
        height: 100,
        right: 5200,
        bottom: 5100,
        x: 5000,
        y: 5000,
        toJSON() {},
      }),
    });
    node.style.left = '5000px';
    node.style.top = '5000px';

    window.dispatchEvent(new Event('resize'));

    // maxLeft = innerWidth - 200*(1-0.8); maxTop = innerHeight - 100*(1-0.8)
    expect(parseFloat(node.style.left)).toBe(window.innerWidth - 40);
    expect(parseFloat(node.style.top)).toBe(window.innerHeight - 20);
  });

  // jsdom has no ResizeObserver — stub it to capture the callback, so we can
  // assert the element's-OWN-size-change reclamp (the collapse/expand fix).
  afterEach(() => {
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  });

  it('re-clamps when the element shrinks (ResizeObserver — collapse fix)', () => {
    let capturedCallback: (() => void) | null = null;
    let observed: Element | null = null;
    class StubResizeObserver {
      constructor(cb: () => void) {
        capturedCallback = cb;
      }
      observe(el: Element) {
        observed = el;
      }
      disconnect() {}
    }
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver =
      StubResizeObserver;

    const { container } = render(<Harness />);
    const node = container.querySelector('[data-handle]') as HTMLElement;

    // The hook observed the element and captured a reclamp callback.
    expect(observed).toBe(node);
    expect(capturedCallback).toBeTypeOf('function');

    // Element was dragged to the far left while it was WIDE; now it collapses to
    // a narrow 200px bar at the same left — without the resize reclamp it would
    // be fully off-screen (left -2000 + 200 < 0).
    Object.defineProperty(node, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        left: -2000,
        top: 100,
        width: 200,
        height: 100,
        right: -1800,
        bottom: 200,
        x: -2000,
        y: 100,
        toJSON() {},
      }),
    });
    node.style.left = '-2000px';
    node.style.top = '100px';

    // Simulate the size change firing the observer.
    capturedCallback!();

    // minLeft = -200*0.8 = -160 → clamped from -2000 to -160 (≥20% on-screen).
    expect(parseFloat(node.style.left)).toBe(-160);
  });
});
