import { expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import {
  LOCAL_GEOMETRY_LIMITS,
  measureIsolatedGeometry,
  type IsolatedGeometryDeps,
  type LocalGeometryRequest,
} from '@/features/agent/local/editor-requests/measureIsolatedGeometry';
import { collectUsedSceneFonts } from '@/features/agent/local/editor-requests/sceneFonts';
import { crystalPage, fixedGlyphProvider, noFonts } from './_fixtures';

function request(
  body: string,
  rootIds: string[] = ['root'],
): LocalGeometryRequest {
  return {
    op: 'geometry',
    documentId: 'request-file',
    rootIds,
    crystal: crystalPage(body),
  };
}

it('resolves only font usages from the requested layout island and preserves missing-face diagnostics', async () => {
  const input =
    request(`<Frame id="root" w={200} h={100} layout="row" padding={8}>
    <Text id="label" autoResize="auto-width"><span family="Anton" weight={700}>AąA</span></Text>
  </Frame><Text id="unrelated"><span family="Other">Ω</span></Text>`);
  const loadFonts = vi.fn<IsolatedGeometryDeps['loadFonts']>(
    async (usages) => ({
      fonts: await collectUsedSceneFonts(usages, noFonts),
      provider: fixedGlyphProvider,
    }),
  );
  const result = await measureIsolatedGeometry(input, { loadFonts });
  expect(loadFonts).toHaveBeenCalledTimes(1);
  expect(loadFonts.mock.calls[0]![0]).toEqual([
    { family: 'Anton', weight: 700, italic: false, codepoints: [65, 261] },
  ]);
  expect(result.substitutedFontIds).toEqual(['label']);
  expect(result.textExtents).toEqual([['label', { width: 50, height: 20 }]]);
  expect(new Map(result.boxes).get('label')).toMatchObject({
    x: 8,
    y: 8,
    width: 50,
    height: 20,
  });
  expect(new Map(result.boxes).has('unrelated')).toBe(false);
});

it('measures empty paragraphs with the canonical provider and skips font transfer for shapes', async () => {
  const loadFonts = vi.fn<IsolatedGeometryDeps['loadFonts']>(async () => ({
    fonts: { faces: [], missing: [] },
    provider: fixedGlyphProvider,
  }));
  const shape = await measureIsolatedGeometry(
    request('<Rect id="root" w={30} h={20}/>'),
    { loadFonts },
  );
  expect(shape.boxes[0]?.[1]).toMatchObject({ width: 30, height: 20 });
  expect(loadFonts).not.toHaveBeenCalled();
  const text = await measureIsolatedGeometry(
    request('<Text id="root" autoResize="auto-width"></Text>'),
    { loadFonts },
  );
  expect(loadFonts).toHaveBeenCalledOnce();
  expect(text.textExtents).toEqual([['root', { width: 50, height: 20 }]]);
});

it('handles absent and oversized scopes before consulting either font registry or metrics', async () => {
  const loadFonts = vi.fn<IsolatedGeometryDeps['loadFonts']>();
  expect(
    await measureIsolatedGeometry(request('<Rect id="absent"/>'), {
      loadFonts,
    }),
  ).toEqual({
    op: 'geometry',
    boxes: [],
    textExtents: [],
    substitutedFontIds: [],
    diagnostics: ['empty-scope'],
  });
  const children = Array.from(
    { length: LOCAL_GEOMETRY_LIMITS.maxNodes },
    (_, id) => `<Rect id="n${id}"/>`,
  ).join('');
  await expect(
    measureIsolatedGeometry(request(`<Frame id="root">${children}</Frame>`), {
      loadFonts,
    }),
  ).rejects.toMatchObject({ code: 'too-large' });
  expect(loadFonts).not.toHaveBeenCalled();
});

it('disposes the request-owned workspace when cancelled during font resolution', async () => {
  const controller = new AbortController();
  const dispose = vi.spyOn(WorkspaceDoc.prototype, 'destroy');
  const measureText = vi.fn(fixedGlyphProvider.measureText);
  try {
    await expect(
      measureIsolatedGeometry(request('<Text id="root">Sample</Text>'), {
        signal: controller.signal,
        loadFonts: async (_usages, signal) => {
          expect(signal).toBe(controller.signal);
          controller.abort(new DOMException('Cancelled', 'AbortError'));
          return {
            fonts: { faces: [], missing: [] },
            provider: { ...fixedGlyphProvider, measureText },
          };
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(dispose).toHaveBeenCalledOnce();
    expect(measureText).not.toHaveBeenCalled();
  } finally {
    dispose.mockRestore();
  }
});
