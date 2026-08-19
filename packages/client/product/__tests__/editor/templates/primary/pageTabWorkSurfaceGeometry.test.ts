import { RADIUS } from '@repo/ui-kit/theme/radius';
import { describe, expect, it } from 'vitest';
import { resolvePageTabWorkSurfaceExtension } from '@/features/editor/templates/primary/page-tabs/pageTabWorkSurfaceGeometry';

describe('resolvePageTabWorkSurfaceExtension', () => {
  const frame = { left: 100, top: 42, width: 900, height: 600 };

  it('returns tab geometry relative to the work-surface frame', () => {
    expect(
      resolvePageTabWorkSurfaceExtension(
        { left: 320, top: 0, width: 120, height: 42 },
        frame,
      ),
    ).toEqual({
      frameWidth: 900,
      frameHeight: 600,
      left: 220,
      width: 120,
      height: 36,
      shoulderRadius: RADIUS.surface,
      topRadius: RADIUS.surface,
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
