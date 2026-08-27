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

  it('exposes full and compact placement without changing agent state', () => {
    const full = render(<ProductDemo />);
    const fullDemo = full.container.querySelector('[data-demo-placement]');

    expect(fullDemo?.getAttribute('data-demo-placement')).toBe('full');
    expect(fullDemo?.getAttribute('data-compact')).toBe('false');
    expect(fullDemo?.getAttribute('data-agent-state')).toBe('agent-active');
    full.unmount();

    const compact = render(<ProductDemo compact focus="selection" />);
    const compactDemo = compact.container.querySelector('[data-demo-placement]');

    expect(compactDemo?.getAttribute('data-demo-placement')).toBe('compact');
    expect(compactDemo?.getAttribute('data-compact')).toBe('true');
    expect(compactDemo?.getAttribute('data-agent-state')).toBe('agent-active');
  });

  it.each(['selection', 'variants', 'agent'] as const)(
    'keeps %s focus tied to selection, variants, and lens state',
    (focus) => {
      const { container } = render(<ProductDemo compact focus={focus} />);
      const demo = container.querySelector('[data-demo-focus]');
      const selection = container.querySelector('[data-demo-part="selection"]');
      const variants = container.querySelector('[data-demo-part="variants"]');
      const lens = variants?.querySelector('[data-visual="crystal-lens"]');

      expect(demo?.getAttribute('data-demo-focus')).toBe(focus);
      expect(selection?.getAttribute('data-agent-state')).toBe('agent-active');
      expect(variants?.getAttribute('data-agent-state')).toBe('agent-active');
      expect(variants?.getAttribute('data-lens-phase')).toBe('separate-resolve');
      expect(lens?.getAttribute('data-agent-state')).toBe('agent-active');
    },
  );
});
