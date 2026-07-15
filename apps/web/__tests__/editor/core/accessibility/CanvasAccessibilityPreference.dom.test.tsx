import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';
import { CanvasAccessibilityPreference } from '@/features/editor/ui/properties/sections/CanvasAccessibilityPreference';

describe('CanvasAccessibilityPreference', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useCanvasAccessibilityStore.setState(useCanvasAccessibilityStore.getInitialState(), true);
  });

  it('persists the user-visible screen-reader adaptation setting', async () => {
    render(<CanvasAccessibilityPreference />);
    const toggle = screen.getByRole('checkbox', {
      name: 'Adapt canvas for screen readers',
    }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);

    await userEvent.click(toggle);

    expect(toggle.checked).toBe(true);
    expect(window.localStorage.getItem('editor:canvasAccessibility')).toBe('true');
  });
});
