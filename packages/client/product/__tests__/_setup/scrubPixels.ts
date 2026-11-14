import { vi } from 'vitest';

/**
 * Product tests state a scrub a pixel per step: their numbers describe what a
 * drag of N steps previews and commits (an affine parent's box, the Shift
 * grid, a token's source), not how far the pointer had to travel for it. How
 * many steps a pixel is worth is ui-kit's tuning (`SCRUB_STEPS_PER_PIXEL`),
 * tested there; holding it at 1 here keeps these tests about the product.
 */
vi.mock(
  '../../../ui-kit/src/inputs/Input/hooks/useScrub',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../ui-kit/src/inputs/Input/hooks/useScrub')
      >();
    return {
      ...actual,
      useScrub: (options: Parameters<typeof actual.useScrub>[0]) =>
        actual.useScrub({
          ...options,
          stepsPerPixel: options.stepsPerPixel ?? 1,
        }),
    };
  },
);
