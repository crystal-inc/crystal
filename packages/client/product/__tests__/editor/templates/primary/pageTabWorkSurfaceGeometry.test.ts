import { describe, expect, it } from 'vitest';
import {
  resolvePageTabWorkSurfaceCutout,
  resolvePageTabWorkSurfaceExtension,
} from '@/features/editor/templates/primary/page-tabs/pageTabWorkSurfaceGeometry';

describe('resolvePageTabWorkSurfaceExtension', () => {
  const frame = { left: 100, top: 42, width: 900, height: 600 };

  it('returns tab geometry relative to the work-surface frame', () => {
    expect(
      resolvePageTabWorkSurfaceExtension(
        { left: 320, top: 6, width: 120, height: 37 },
        frame,
      ),
    ).toEqual({
      frameWidth: 900,
      frameHeight: 600,
      left: 220,
      width: 120,
      height: 38,
      shoulderRadius: 12,
      topRadius: 12,
    });
  });

  it('rejects a tab whose left shoulder overlaps the surface corner', () => {
    expect(
      resolvePageTabWorkSurfaceExtension(
        { left: 105, top: 0, width: 120, height: 42 },
        frame,
      ),
    ).toBeNull();
  });

  it('rejects a tab whose right shoulder overlaps the surface corner', () => {
    expect(
      resolvePageTabWorkSurfaceExtension(
        { left: 875, top: 0, width: 120, height: 42 },
        frame,
      ),
    ).toBeNull();
  });

  it('rejects zero-sized frame geometry', () => {
    expect(
      resolvePageTabWorkSurfaceExtension(
        { left: 320, top: 0, width: 120, height: 42 },
        { left: 100, top: 42, width: 0, height: 600 },
      ),
    ).toBeNull();
  });
});

describe('resolvePageTabWorkSurfaceCutout with a wider frame corner', () => {
  const cutout = {
    left: 32,
    width: 120,
    height: 36,
    shoulderRadius: 12,
    topRadius: 12,
  };
  const frame = { width: 900, height: 600 };

  it('keeps a tab that clears the standard corner', () => {
    // 32 = gutter 6 + corner 12 + shoulder 12, exactly clear.
    expect(resolvePageTabWorkSurfaceCutout(cutout, frame)).not.toBeNull();
  });

  it('refuses the same tab once the frame draws a wider corner', () => {
    expect(resolvePageTabWorkSurfaceCutout(cutout, frame, 18)).toBeNull();
    expect(
      resolvePageTabWorkSurfaceCutout({ ...cutout, left: 38 }, frame, 18),
    ).not.toBeNull();
  });
});
