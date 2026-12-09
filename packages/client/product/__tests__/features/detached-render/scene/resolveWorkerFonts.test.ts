import { describe, expect, it, vi } from 'vitest';
import { resolveWorkerFonts } from '@/features/detached-render/scene/resolveWorkerFonts';
import type { LocalEditorFontFace } from '@/features/detached-render/scene/sceneFonts';

const latin: LocalEditorFontFace = {
  family: 'Face',
  weight: 400,
  italic: false,
  bytes: Uint8Array.of(42),
  hash: 'authored',
  unicodeRanges: [[0, 127]],
};
const usage = { family: 'Face', weight: 400, italic: false };
const signal = new AbortController().signal;

describe('font residency for detached look', () => {
  it('uses the exact resident face if coverage is complete', async () => {
    const source = {
      ensureResident: vi.fn(),
      faces: vi.fn(),
      fallbacks: vi.fn(),
    };
    const resident = { faces: [latin], missing: [] };
    expect(
      await resolveWorkerFonts(
        [{ ...usage, codepoints: [65] }],
        resident,
        signal,
        source,
      ),
    ).toBe(resident);
    expect(source.ensureResident).not.toHaveBeenCalled();
  });

  it('loads missing tuples and codepoints in the worker while preserving the original face', async () => {
    const other = { ...usage, family: 'Other' };
    const greek = {
      ...latin,
      subsetTag: 'greek',
      unicodeRanges: [[880, 1023]] as const,
    };
    const newFamily = { ...latin, ...other };
    const source = {
      ensureResident: vi.fn().mockResolvedValue(undefined),
      faces: (family: string) =>
        family === 'Other'
          ? [newFamily]
          : [{ ...latin, hash: 'cached' }, greek],
      fallbacks: vi.fn(),
    };
    const resolved = await resolveWorkerFonts(
      [
        { ...usage, codepoints: [65, 900] },
        { ...other, codepoints: [66] },
      ],
      { faces: [latin], missing: [other] },
      signal,
      source,
    );
    expect(source.ensureResident).toHaveBeenCalledWith(
      [
        { ...usage, codepoints: [900] },
        { ...other, codepoints: [66] },
      ],
      signal,
    );
    expect(resolved).toEqual({ faces: [latin, greek, newFamily], missing: [] });
  });
});
