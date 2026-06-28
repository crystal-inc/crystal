import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { ViewStackView } from '@/shared/components/ViewStack';

// `globals` is off in this project's vitest config, so RTL's auto-cleanup
// doesn't register — unmount explicitly between tests so rendered views don't
// accumulate in the shared document.
afterEach(cleanup);

describe('ViewStackView', () => {
  it('renders the children for the current view key', () => {
    render(
      <ViewStackView viewKey="a" direction={1}>
        <p>View A content</p>
      </ViewStackView>,
    );

    expect(screen.getByText('View A content')).toBeDefined();
  });

  it('shows the new view content after the key changes', async () => {
    const { rerender } = render(
      <ViewStackView viewKey="a" direction={1}>
        <p>View A content</p>
      </ViewStackView>,
    );

    expect(screen.getByText('View A content')).toBeDefined();

    rerender(
      <ViewStackView viewKey="b" direction={1}>
        <p>View B content</p>
      </ViewStackView>,
    );

    // The incoming view's content must render (animation itself isn't asserted
    // under jsdom — the outgoing view may briefly linger while its exit
    // animation "completes", which is why we query for the unique new text).
    expect(await screen.findByText('View B content')).toBeDefined();
  });

  it('renders the new content after a back navigation (direction -1)', async () => {
    const { rerender } = render(
      <ViewStackView viewKey="b" direction={1}>
        <p>Detail view</p>
      </ViewStackView>,
    );

    rerender(
      <ViewStackView viewKey="a" direction={-1}>
        <p>List view</p>
      </ViewStackView>,
    );

    expect(await screen.findByText('List view')).toBeDefined();
  });

  it('renders content under prefers-reduced-motion (opacity-only swap, no crash)', async () => {
    // framer-motion's useReducedMotion reads this media query.
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    try {
      const { rerender } = render(
        <ViewStackView viewKey="a" direction={1}>
          <p>Reduced A</p>
        </ViewStackView>,
      );
      expect(screen.getByText('Reduced A')).toBeDefined();

      rerender(
        <ViewStackView viewKey="b" direction={1}>
          <p>Reduced B</p>
        </ViewStackView>,
      );
      expect(await screen.findByText('Reduced B')).toBeDefined();
    } finally {
      window.matchMedia = original;
    }
  });

  it('forwards a className to the clipping container', () => {
    const { container } = render(
      <ViewStackView viewKey="a" direction={1} className="custom-class">
        <p>Hello</p>
      </ViewStackView>,
    );

    expect(container.querySelector('.custom-class')).not.toBeNull();
  });
});
