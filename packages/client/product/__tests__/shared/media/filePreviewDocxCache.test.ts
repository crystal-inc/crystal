import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { parseDocxForViewer, setWasmSource } from '@extend-ai/react-docx';
import { QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import {
  attachFilePreviewCachePolicy,
  previewBytesQueryOptions,
  previewDocumentQueryOptions,
  PREVIEW_CACHE_BYTES,
} from '@/shared/file-preview/queries/filePreviewCache';
import { docxWithEmbeddedFont } from './_docxCacheFixtures';

it('retains and reuses the actual WASM-parsed DOCX graph across fresh reads', async () => {
  const require = createRequire(import.meta.url);
  setWasmSource(
    new Uint8Array(
      await readFile(
        require.resolve('@extend-ai/react-docx/docx_wasm_bg.wasm'),
      ),
    ),
  );
  const font = new Uint8Array(
    await readFile(
      new URL('../../../src/assets/fonts/InterVariable.ttf', import.meta.url),
    ),
  );
  const source = await docxWithEmbeddedFont(font);
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(source.slice(0)));
  const client = new QueryClient();
  const retire = attachFilePreviewCachePolicy(client);
  const parse = vi.fn((bytes: ArrayBuffer, signal: AbortSignal) =>
    parseDocxForViewer(bytes, {
      useWorker: false,
      loadEmbeddedFonts: false,
      signal,
    }),
  );
  const src = 'asset://mutable/real.docx';
  try {
    const read = async () => {
      const bytes = await client.fetchQuery(previewBytesQueryOptions(src));
      return client.fetchQuery(previewDocumentQueryOptions(src, bytes, parse));
    };
    const first = await read();
    expect(JSON.stringify(first.document.model)).toContain('Preview document');
    expect(first.document.package.parts).toBeInstanceOf(Map);
    expect(
      first.document.package.binaryAssets.get('word/fonts/preview.ttf'),
    ).toBeInstanceOf(Uint8Array);
    expect(first.retainedBytes).toBeGreaterThan(font.byteLength);
    expect(first.document.embeddedFontsLoaded).toBe(false);
    expect(first.retainedBytes).toBeLessThan(PREVIEW_CACHE_BYTES);
    expect(
      client.getQueryCache().findAll({ queryKey: ['file-preview-docx'] }),
    ).toHaveLength(1);
    expect(await read()).toBe(first);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    retire();
    client.clear();
    fetch.mockRestore();
  }
});
