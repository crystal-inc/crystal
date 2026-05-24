import React from 'react';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { WindowDragRegion } from '@/shared/components/WindowDragRegion';

function setPlatform(value: string) {
  Object.defineProperty(window.navigator, 'platform', {
    value,
    configurable: true,
  });
}

describe('WindowDragRegion', () => {
  afterEach(() => setPlatform(''));

  it('renders an aria-hidden macOS window-drag strip on macOS', () => {
    setPlatform('MacIntel');
    const { container } = render(<WindowDragRegion />);

    const region = container.querySelector('div[aria-hidden="true"]');
    expect(region).not.toBeNull();
    // A 32px strip pinned to the top of the viewport, overlapping the hidden
    // title bar so the Electron window can be dragged from here.
    expect(region?.className).toContain('h-8');
    expect(region?.className).toContain('top-0');
  });

  it('renders nothing off macOS', () => {
    setPlatform('Win32');
    const { container } = render(<WindowDragRegion />);
    expect(container.firstChild).toBeNull();
  });
});
