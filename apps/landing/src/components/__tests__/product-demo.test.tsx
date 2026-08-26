import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProductDemo } from '../product-demo';

const requiredParts = [
  'toolbar',
  'layers',
  'canvas',
  'artboards',
  'selection',
  'agent',
  'variants',
] as const;

describe('ProductDemo', () => {
  it('shows the complete professional-canvas proof', () => {
    const { container } = render(<ProductDemo />);

    for (const part of requiredParts) {
      expect(container.querySelector(`[data-demo-part="${part}"]`)).toBeTruthy();
    }
  });

  it('does not expose simulated controls as working buttons', () => {
    const { container } = render(<ProductDemo />);

    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(
      container.querySelectorAll('[aria-disabled="true"]').length,
    ).toBeGreaterThan(0);
  });
});
