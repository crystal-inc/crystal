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

function setUserAgent(value: string) {
  Object.defineProperty(window.navigator, 'userAgent', {
    value,
    configurable: true,
  });
}

const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';
const ELECTRON_MAC = `${CHROME_MAC} Electron/30.0.0`;

describe('WindowDragRegion', () => {
  afterEach(() => {
    setPlatform('');
    setUserAgent('');
  });

  it('renders an aria-hidden window-drag strip in the macOS Electron desktop app', () => {
    setPlatform('MacIntel');
    setUserAgent(ELECTRON_MAC);
    const { container } = render(<WindowDragRegion />);

    const region = container.querySelector('div[aria-hidden="true"]');
    expect(region).not.toBeNull();
    // A 32px strip pinned to the top of the viewport, overlapping the hidden
    // title bar so the Electron window can be dragged from here.
    expect(region?.className).toContain('h-8');
    expect(region?.className).toContain('top-0');
  });

  it('renders NOTHING in a macOS browser (no Electron) — the strip must not cover the canvas top', () => {
    // The bug: a plain macOS browser rendered this `-webkit-app-region: drag`
    // strip over the top 32px of the full-bleed canvas, swallowing pointer
    // events so container labels near the top edge became un-hoverable.
    setPlatform('MacIntel');
    setUserAgent(CHROME_MAC);
    const { container } = render(<WindowDragRegion />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing off macOS (even under Electron — no hiddenInset title bar)', () => {
    setPlatform('Win32');
    setUserAgent(ELECTRON_MAC);
    const { container } = render(<WindowDragRegion />);
    expect(container.firstChild).toBeNull();
  });
});
