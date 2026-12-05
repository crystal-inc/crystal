import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import {
  AspectPreview,
  aspectPreviewShape,
} from '../../src/graphics/AspectPreview';

afterEach(() => cleanup());

describe('aspectPreviewShape', () => {
  it('fits landscape, portrait and square shapes inside the inset box', () => {
    const landscape = aspectPreviewShape(1920, 1080, 20, 3)!;
    const portrait = aspectPreviewShape(393, 852, 20, 3)!;
    const square = aspectPreviewShape(1080, 1080, 20, 3)!;
    expect(landscape.width).toBeGreaterThan(landscape.height);
    expect(portrait.height).toBeGreaterThan(portrait.width);
    expect(square.width).toBe(square.height);

    for (const [width, height] of [
      [2560, 1440],
      [1584, 396],
      [136, 170],
    ] as const) {
      const shape = aspectPreviewShape(width, height, 20, 3)!;
      expect(shape.width).toBeLessThanOrEqual(16);
      expect(shape.height).toBeLessThanOrEqual(16);
    }
  });

  it('keeps thin shapes visible at default and custom sizes', () => {
    expect(aspectPreviewShape(1000, 10, 20, 3)?.height).toBe(3);
    // Deliberately off the defaults (box 20, minSide 3): at the defaults an
    // assertion cannot tell "parameter honoured" from "parameter ignored", so
    // do not simplify these values back down.
    expect(aspectPreviewShape(1000, 500, 32, 6)).toEqual({
      width: 28,
      height: 14,
    });
    expect(aspectPreviewShape(1000, 10, 32, 6)).toEqual({
      width: 28,
      height: 6,
    });
  });

  it('rejects non-finite and non-positive input', () => {
    expect(aspectPreviewShape(Number.NaN, 100, 20, 3)).toBeNull();
    expect(aspectPreviewShape(100, Number.POSITIVE_INFINITY, 20, 3)).toBeNull();
    expect(aspectPreviewShape(0, 100, 20, 3)).toBeNull();
    expect(aspectPreviewShape(100, -5, 20, 3)).toBeNull();
  });
});

describe('AspectPreview', () => {
  it('renders a decorative proportional shape and removes it for unusable sizes', () => {
    const { container, rerender } = render(
      <AspectPreview width={393} height={852} />,
    );
    const box = container.firstElementChild as HTMLElement;
    expect(box.getAttribute('aria-hidden')).toBe('true');
    expect(box.style.width).toBe('20px');
    expect(box.style.height).toBe('20px');

    const shape = box.firstElementChild as HTMLElement;
    expect(shape.style.width).toBe('7px');
    expect(shape.style.height).toBe('16px');

    rerender(<AspectPreview width={0} height={0} />);
    expect(container.firstElementChild?.children).toHaveLength(0);
  });
});
