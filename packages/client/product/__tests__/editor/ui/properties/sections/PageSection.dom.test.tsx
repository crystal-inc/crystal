import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { PageSection } from '@/features/editor/ui/properties/sections/PageSection';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';

afterEach(() => {
  cleanup();
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
});

describe('PageSection (empty-state canvas properties section)', () => {
  it('renders collapsed by default — header present, body hidden', async () => {
    await renderWithDoc(<PageSection />);
    // The section header label is always rendered.
    expect(screen.getByText('Canvas properties')).toBeTruthy();
    expect(screen.queryByText('Canvas', { exact: true })).toBeNull();
    // The body (pattern segmented control) is NOT rendered while collapsed.
    expect(screen.queryByTitle('Dotted')).toBeNull();
  });

  it('commits a typed canvas color to the canvas preference', async () => {
    const { user } = await renderWithDoc(<PageSection />);

    await user.click(screen.getByRole('button', { name: 'Canvas properties' }));
    await user.click(screen.getByRole('button', { name: /^#/ }));
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '#336699');
    await user.tab();

    expect(useCanvasPreferencesStore.getState().background.color).toBe(
      '#336699',
    );
  });

  it('commits a canvas color drag when the pointer is released', async () => {
    const { user } = await renderWithDoc(<PageSection />);

    await user.click(screen.getByRole('button', { name: 'Canvas properties' }));
    await user.click(screen.getByRole('button', { name: /^#/ }));
    const area = screen.getByRole('application', {
      name: 'Color saturation and brightness',
    });
    area.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 240, height: 140 }) as DOMRect;
    area.setPointerCapture = () => undefined;
    area.hasPointerCapture = () => true;
    area.releasePointerCapture = () => undefined;

    fireEvent.pointerDown(area, { pointerId: 1, clientX: 120, clientY: 70 });
    fireEvent.pointerUp(area, { pointerId: 1, clientX: 120, clientY: 70 });

    await waitFor(() =>
      expect(useCanvasPreferencesStore.getState().background.color).not.toBe(
        DEFAULT_CANVAS_PREFERENCES.background.color,
      ),
    );
  });
});
