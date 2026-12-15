import { describe, expect, it, vi } from 'vitest';
import type { FontLoader } from '@repo/renderer';
import { createFontsPort } from '@/features/plugin-host/core/ports/fontsPort';

describe('createFontsPort.load', () => {
  it.each([
    ['Semi Bold', 600, false],
    ['SemiBold', 600, false],
    ['Extra Bold Italic', 800, true],
    ['Bold Oblique', 700, true],
    ['Bold Condensed', 700, false],
  ])(
    'loads the style %j as weight %d, italic %s',
    async (style, weight, italic) => {
      const ensureFontLoaded = vi.fn(() => Promise.resolve());
      const port = createFontsPort(
        {} as never,
        () => ({ ensureFontLoaded }) as unknown as FontLoader,
      );
      await port.load('Inter', style);
      expect(ensureFontLoaded).toHaveBeenCalledWith('Inter', weight, italic);
    },
  );
});
