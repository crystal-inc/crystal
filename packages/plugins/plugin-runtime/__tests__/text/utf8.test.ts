import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * A plugin's main thread is not a browser. Figma's exposes neither `TextEncoder`
 * nor `TextDecoder`, and a module-scope `new TextEncoder()` in this package
 * therefore threw `ReferenceError: 'TextEncoder' is not defined` on import — for
 * every plugin this SDK builds, before any plugin code ran. These tests evaluate
 * the package with both codecs removed from the global scope, so a module-scope
 * construction cannot come back unnoticed.
 */

const sourceRoot = fileURLToPath(new URL('../../src', import.meta.url));

/**
 * Worker entry scripts, which install `self.onmessage` at module scope and are
 * therefore evaluable only inside a Worker realm. They are never imported by the
 * barrel and never reach a plugin's main thread, so the codec rule below cannot
 * be checked against them by import.
 */
const WORKER_ENTRY_MODULES: readonly string[] = ['web/pluginWorker.ts'];

async function sourceModules(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const found = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return sourceModules(path);
      if (!entry.name.endsWith('.ts')) return [];
      return WORKER_ENTRY_MODULES.includes(relative(sourceRoot, path)) ? [] : [path];
    }),
  );
  return found.flat().sort();
}

type MutableGlobals = Record<string, unknown>;

/** Evaluate `load` in a scope where neither codec exists, as a plugin main thread does. */
async function withoutTextCodecs<T>(load: () => Promise<T>): Promise<T> {
  const globals = globalThis as unknown as MutableGlobals;
  const savedEncoder = globals.TextEncoder;
  const savedDecoder = globals.TextDecoder;
  delete globals.TextEncoder;
  delete globals.TextDecoder;
  try {
    return await load();
  } finally {
    globals.TextEncoder = savedEncoder;
    globals.TextDecoder = savedDecoder;
  }
}

afterEach(() => {
  vi.resetModules();
});

describe('importing @glaze/plugin-runtime without browser text codecs', () => {
  it('resolves the public barrel', async () => {
    // Warm the transform cache first: the assertion is about the package's own
    // module scope, not about the test runner's ability to compile TypeScript.
    await import('../../src/index');
    vi.resetModules();

    const barrel = await withoutTextCodecs(() => import('../../src/index'));

    expect(barrel.RPC_PROTOCOL).toBe('glaze.plugin-rpc');
    expect(typeof barrel.validatePrivatePluginDataEntry).toBe('function');
  });

  it('resolves every module under src/, so a new one cannot reintroduce the crash', async () => {
    const modules = await sourceModules(sourceRoot);
    expect(modules.length).toBeGreaterThan(10);
    for (const path of modules) await import(/* @vite-ignore */ path);
    vi.resetModules();

    const failures: string[] = [];
    await withoutTextCodecs(async () => {
      for (const path of modules) {
        try {
          await import(/* @vite-ignore */ path);
        } catch (error) {
          failures.push(`${relative(sourceRoot, path)}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    });

    expect(failures).toEqual([]);
  });
});

describe('the lazily constructed codecs', () => {
  it('encode and decode UTF-8 once a host provides them', async () => {
    const { strictUtf8Decoder, utf8Encoder } = await import('../../src/text/utf8');
    const bytes = utf8Encoder().encode('héllo · 🌍');

    expect(bytes).toEqual(new TextEncoder().encode('héllo · 🌍'));
    expect(strictUtf8Decoder().decode(bytes)).toBe('héllo · 🌍');
    expect(() => strictUtf8Decoder().decode(new Uint8Array([0xff]))).toThrow();
  });

  it('construct one codec per kind and reuse it', async () => {
    const { strictUtf8Decoder, utf8Encoder } = await import('../../src/text/utf8');

    expect(utf8Encoder()).toBe(utf8Encoder());
    expect(strictUtf8Decoder()).toBe(strictUtf8Decoder());
  });

  it('construct nothing until first use', async () => {
    vi.resetModules();
    await import('../../src/text/utf8');
    vi.resetModules();

    const module = await withoutTextCodecs(() => import('../../src/text/utf8'));

    expect(typeof module.utf8Encoder).toBe('function');
    await withoutTextCodecs(async () => {
      expect(() => module.utf8Encoder()).toThrow(ReferenceError);
      expect(() => module.strictUtf8Decoder()).toThrow(ReferenceError);
    });
  });
});
