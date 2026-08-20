import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EmptyCanvasIntro } from '@/features/editor/ui/empty-canvas/EmptyCanvasIntro';

describe('EmptyCanvasIntro', () => {
  it('centers a decorative Crystal mark without intercepting canvas input', () => {
    const { container } = render(<EmptyCanvasIntro />);
    const intro = container.querySelector<HTMLElement>(
      '[data-empty-canvas-intro]',
    );
    const logo = intro?.querySelector('svg');

    expect(intro).not.toBeNull();
    expect(intro?.getAttribute('aria-hidden')).toBe('true');
    expect(intro?.classList.contains('pointer-events-none')).toBe(true);
    expect(intro?.classList.contains('absolute')).toBe(true);
    expect(intro?.classList.contains('inset-0')).toBe(true);
    expect(intro?.classList.contains('items-center')).toBe(true);
    expect(intro?.classList.contains('justify-center')).toBe(true);
    expect(logo?.getAttribute('focusable')).toBe('false');
  });
});
