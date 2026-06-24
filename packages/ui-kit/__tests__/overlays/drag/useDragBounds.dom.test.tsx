import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { useRef } from 'react';
import { DragBounds } from '../../../src/overlays/drag/DragBounds';

function Harness() {
  const ref = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={ref} data-handle style={{ position: 'fixed', left: '0px', top: '0px' }}>
      <DragBounds targetRef={ref} handleSelector="[data-handle]" active />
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
        left: 5000, top: 5000, width: 200, height: 100,
        right: 5200, bottom: 5100, x: 5000, y: 5000, toJSON() {},
      }),
    });
    node.style.left = '5000px';
    node.style.top = '5000px';

    window.dispatchEvent(new Event('resize'));

    // maxLeft = innerWidth - 200*(1-0.8); maxTop = innerHeight - 100*(1-0.8)
    expect(parseFloat(node.style.left)).toBe(window.innerWidth - 40);
    expect(parseFloat(node.style.top)).toBe(window.innerHeight - 20);
  });
});
