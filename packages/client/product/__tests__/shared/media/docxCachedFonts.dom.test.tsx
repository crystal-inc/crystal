import { Blob as NodeBlob } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { renderHook, waitFor } from '@testing-library/react';
import {
  parseDocxForViewer,
  setWasmSource,
  useDocxEditor,
} from '@extend-ai/react-docx';
import { expect, it, vi } from 'vitest';
import { docxWithEmbeddedFont } from './_docxCacheFixtures';

it('loads embedded fonts in each mounted editor and releases them on close while the parsed snapshot remains reusable', async () => {
  const require = createRequire(import.meta.url);
  setWasmSource(
    new Uint8Array(
      await readFile(
        require.resolve('@extend-ai/react-docx/docx_wasm_bg.wasm'),
      ),
    ),
  );
  vi.stubGlobal('Blob', NodeBlob);
  const previousFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const add = vi.fn();
  const remove = vi.fn();
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { add, delete: remove, ready: Promise.resolve() },
  });
  const load = vi.fn();
  class TestFontFace {
    readonly family: string;
    constructor(family: string) {
      this.family = family;
    }
    async load() {
      load(this.family);
      return this;
    }
  }
  vi.stubGlobal('FontFace', TestFontFace);
  let unmount: (() => void) | undefined;
  try {
    const bytes = await docxWithEmbeddedFont(new Uint8Array([0, 1, 2, 3]));
    const parsed = await parseDocxForViewer(bytes, {
      useWorker: false,
      loadEmbeddedFonts: false,
    });
    expect(parsed.embeddedFontsLoaded).toBe(false);
    expect(add).not.toHaveBeenCalled();
    for (let open = 1; open <= 2; open++) {
      const hook = renderHook(() => useDocxEditor({ document: parsed }));
      unmount = hook.unmount;
      await waitFor(() => expect(add).toHaveBeenCalledTimes(open));
      // A name of the document's own, so the file's font never replaces one of the app's.
      expect(load).toHaveBeenLastCalledWith(
        expect.stringMatching(/^PreviewEmbedded docx-/),
      );
      expect(hook.result.current.model).toBeDefined();
      hook.unmount();
      unmount = undefined;
      expect(remove).toHaveBeenCalledTimes(open);
    }
    expect(add.mock.calls[0]?.[0]).not.toBe(add.mock.calls[1]?.[0]);
    parsed.dispose();
    expect(remove).toHaveBeenCalledTimes(2);
  } finally {
    unmount?.();
    if (previousFonts) Object.defineProperty(document, 'fonts', previousFonts);
    else Reflect.deleteProperty(document, 'fonts');
    vi.unstubAllGlobals();
  }
});
