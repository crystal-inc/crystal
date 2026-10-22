import { expect, it, vi } from 'vitest';
const register = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@repo/renderer', async () => ({
  ...(await vi.importActual<typeof import('@repo/renderer')>('@repo/renderer')),
  registerFont: register,
}));
import { registerDocumentFonts } from '@/features/editor/core/fonts/findDocumentFont';
it('restores all embedded subsets and their axes without consulting a font cache', async () => {
  await registerDocumentFonts(
    [
      {
        id: 'latin',
        family: 'Face',
        weight: 400,
        italic: false,
        subsetTag: 'latin',
        unicodeRanges: [[0, 127]],
        axes: { wght: 400 },
        bytes: new Uint8Array([0, 255]),
      },
      {
        id: 'extended',
        family: 'Face',
        weight: 400,
        italic: false,
        subsetTag: 'latin-ext',
        unicodeRanges: [[128, 600]],
        axes: { wght: 400 },
        bytes: new Uint8Array([255, 0]),
      },
    ],
    'Face',
    400,
    false,
  );
  expect(register).toHaveBeenCalledTimes(2);
  expect(register).toHaveBeenCalledWith(
    'Face',
    expect.any(ArrayBuffer),
    expect.objectContaining({
      subsetTag: 'latin-ext',
      unicodeRanges: [[128, 600]],
      axes: { wght: 400 },
    }),
  );
});
