import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parse } from '@repo/crystal-format';
import { buildRasterScene } from '@repo/design-render/rasterScene';
import { preflightSceneRasterizerRequest, registerFont } from '@repo/renderer';
import {
  clearFontRegistry,
  getRegistered,
} from '../../../../../../renderer/src/shapes/text/harfbuzzjs/fontRegistry';
import {
  collectSceneFonts,
  editorFontResourceSource,
  measurableFaces,
} from '@/features/detached-render/scene/editorFonts';
import { renderDetached } from '@/features/detached-render/renderDetached';
import {
  crystalPage,
  fakeRasterizer,
  fixedGlyphProvider,
} from '../../agent/local/editor-requests/_fixtures';

afterEach(() => {
  clearFontRegistry();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    },
  );
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { add: vi.fn(), delete: vi.fn() },
  });
});

it('collects and measures resident fallback faces without expanding their binary into JSON bytes', async () => {
  await registerFont('Resident', new Uint8Array([1, 2, 255]).buffer, {
    isFallback: true,
  });
  const readResourceBytes = vi.spyOn(
    getRegistered('Resident')!,
    'resourceBytes',
    'get',
  );
  const built = await buildRasterScene(
    parse(
      crystalPage(
        '<Text id="text" w={100} h={50}><span family="Resident" weight={400}>Hello</span></Text>',
      ),
      { mode: 'strict' },
    ).doc,
    { rootIds: ['text'], maxNodes: 10 },
  );
  if (!built.ok) throw new Error(built.detail);
  try {
    const faces = vi.fn(editorFontResourceSource.faces);
    const fonts = await collectSceneFonts(built.scene.graph, {
      ...editorFontResourceSource,
      faces,
      ensureResident: async () => {},
    });
    expect(faces).toHaveBeenCalledWith('Resident', 400, false);
    expect(measurableFaces(fonts.faces)).toHaveLength(1);
    expect(readResourceBytes).not.toHaveBeenCalled();
  } finally {
    await built.scene.dispose();
  }
});

it('passes the registered immutable face through editor font collection and repeated render preparation', async () => {
  const original = new Uint8Array([1, 2, 255]);
  await registerFont('Resident', original.buffer, { isFallback: true });
  original.fill(11);
  const registered = getRegistered('Resident')!;
  new Uint8Array(registered.buffer).fill(17);
  const { rasterizer, rasterize } = fakeRasterizer();
  const fonts = { ...editorFontResourceSource, ensureResident: async () => {} };
  const request = {
    op: 'render' as const,
    documentId: 'doc',
    crystal: crystalPage(
      '<Text id="text" w={100} h={50}><span family="Resident" weight={400}>Hello</span></Text>',
    ),
    rootIds: ['text'],
    maxEdgePx: 500,
    maxScale: 2,
    background: '#ffffff',
  };
  const deps = {
    provider: fixedGlyphProvider,
    rasterizer,
    fonts,
    images: async () => undefined,
  };
  expect((await renderDetached(request, deps)).ok).toBe(true);
  expect((await renderDetached(request, deps)).ok).toBe(true);
  const preparedFont = (index: number) => {
    const prepared = preflightSceneRasterizerRequest(
      rasterize.mock.calls[index]![0],
    );
    if (!prepared.ok) throw new Error(JSON.stringify(prepared.error));
    return prepared.value.resources.fonts[0]!;
  };
  const first = preparedFont(0);
  const second = preparedFont(1);
  expect(first.bytes).toBe(registered.resourceBytes);
  expect(second.bytes).toBe(first.bytes);
  expect(first.bytes).toEqual([1, 2, 255]);
  expect(second.contentHash).toBe(first.contentHash);

  await registerFont('Resident', new Uint8Array([4, 5, 6]).buffer, {
    isFallback: true,
  });
  expect((await renderDetached(request, deps)).ok).toBe(true);
  const replacement = preparedFont(2);
  expect(replacement.bytes).toBe(getRegistered('Resident')!.resourceBytes);
  expect(replacement.bytes).toEqual([4, 5, 6]);
  expect(replacement.contentHash).not.toBe(first.contentHash);
});

it('returns nothing-painted without preparing immutable font resources', async () => {
  await registerFont('Resident', new Uint8Array([1, 2, 255]).buffer, {
    isFallback: true,
  });
  const readResourceBytes = vi.spyOn(
    getRegistered('Resident')!,
    'resourceBytes',
    'get',
  );
  const { rasterizer, rasterize } = fakeRasterizer();
  const result = await renderDetached(
    {
      op: 'render',
      documentId: 'doc',
      crystal: crystalPage('<Rect id="empty" w={0} h={0} />'),
      rootIds: ['empty'],
      maxEdgePx: 500,
      maxScale: 2,
      background: '#ffffff',
    },
    {
      provider: fixedGlyphProvider,
      rasterizer,
      images: async () => undefined,
      fonts: { ...editorFontResourceSource, ensureResident: async () => {} },
    },
  );
  expect(result).toMatchObject({ ok: false, reason: 'nothing-painted' });
  expect(readResourceBytes).not.toHaveBeenCalled();
  expect(rasterize).not.toHaveBeenCalled();
});
