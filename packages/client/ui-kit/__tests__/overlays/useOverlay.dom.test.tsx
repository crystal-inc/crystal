import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { useOverlay } from '../../src/overlays/useOverlay';
import type { OverlayAnchor, OverlayVirtualAnchor } from '../../src/overlays/useOverlay';

function Harness({
  anchor,
  viewportPadding,
}: {
  anchor: OverlayAnchor | null;
  viewportPadding?: number;
}) {
  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: () => {},
    anchor,
    role: 'dialog',
    viewportPadding,
  });
  return (
    <div ref={setFloating} style={floatingStyles} {...getFloatingProps()} data-overlay>
      content
    </div>
  );
}

describe('useOverlay', () => {
  // Regression guard for the positioning-loop fix: a null anchor (trigger not
  // mounted yet) must skip positioning instead of crashing or looping. The
  // `if (!anchor) return` guard replaced the `?? new DOMRect()` fallback that
  // re-ran the effect every render ("Maximum update depth exceeded").
  it('renders without crashing or looping when the anchor is null', () => {
    const { container } = render(<Harness anchor={null} />);
    expect(container.querySelector('[data-overlay]')).not.toBeNull();
  });

  it('renders with a stable element anchor', () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    const { container } = render(<Harness anchor={el} />);
    expect(container.querySelector('[data-overlay]')).not.toBeNull();
    document.body.removeChild(el);
  });

  it('renders with a stable DOMRect anchor', () => {
    const rect = new DOMRect(10, 20, 0, 0);
    const { container } = render(<Harness anchor={rect} />);
    expect(container.querySelector('[data-overlay]')).not.toBeNull();
  });

  it('renders with a virtual anchor and custom viewport padding without looping', () => {
    const anchor: OverlayVirtualAnchor = {
      contextElement: document.createElement('button'),
      getBoundingClientRect: () => new DOMRect(10, 20, 0, 0),
    };

    const { container } = render(<Harness anchor={anchor} viewportPadding={12} />);

    expect(container.querySelector('[data-overlay]')).not.toBeNull();
  });
});
