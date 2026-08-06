import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import {
  AspectPreview,
  aspectPreviewShape,
} from '../../src/graphics/AspectPreview';

afterEach(() => cleanup());

describe('aspectPreviewShape', () => {
  it('makes a landscape size wider than it is tall', () => {
    const shape = aspectPreviewShape(1920, 1080, 20, 3);

    expect(shape).not.toBeNull();
    expect(shape!.width).toBeGreaterThan(shape!.height);
  });

  it('makes a portrait size taller than it is wide', () => {
    const shape = aspectPreviewShape(393, 852, 20, 3);

    expect(shape!.height).toBeGreaterThan(shape!.width);
  });

  it('makes a square size equal on both sides', () => {
    const shape = aspectPreviewShape(1080, 1080, 20, 3);

    expect(shape!.width).toBe(shape!.height);
  });

  it('keeps every side inside the box, insets included', () => {
    for (const [w, h] of [
      [2560, 1440],
      [1584, 396],
      [136, 170],
    ] as const) {
      const shape = aspectPreviewShape(w, h, 20, 3);

      expect(shape!.width).toBeLessThanOrEqual(16);
      expect(shape!.height).toBeLessThanOrEqual(16);
    }
  });

  it('floors an extreme ratio at minSide instead of rounding it to nothing', () => {
    // No built-in preset is this extreme — the widest is the 1584 × 396
    // LinkedIn banner at 4:1 — so the floor exists for user-entered sizes.
    const shape = aspectPreviewShape(1000, 10, 20, 3);

    expect(shape!.height).toBe(3);
  });

  it('honours a non-default box and minSide rather than merely accepting them', () => {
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
  it('renders a box-sized container holding the proportional shape', () => {
    const { container } = render(<AspectPreview width={393} height={852} />);

    const box = container.firstElementChild as HTMLElement;
    expect(box.style.width).toBe('20px');
    expect(box.style.height).toBe('20px');

    const shape = box.firstElementChild as HTMLElement;
    expect(shape.style.width).toBe('7px');
    expect(shape.style.height).toBe('16px');
  });

  it('renders an empty box rather than NaN sizes for unusable input', () => {
    const { container } = render(<AspectPreview width={0} height={0} />);

    const box = container.firstElementChild as HTMLElement;
    expect(box.children).toHaveLength(0);
  });

  it('hides itself from assistive tech, since the row states its name and size', () => {
    const { container } = render(<AspectPreview width={393} height={852} />);

    expect(container.firstElementChild!.getAttribute('aria-hidden')).toBe('true');
  });
});
