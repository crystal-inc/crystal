import { describe, expect, it, vi } from 'vitest';
import {
  PLUGIN_DATA_ENTRY_MAX_BYTES,
  validatePrivatePluginDataEntry,
  validateSharedPluginDataEntry,
} from '../../src/pluginData/contract';

describe('plugin data contract', () => {
  it('accepts portable private and shared entries', () => {
    expect(
      validatePrivatePluginDataEntry({
        pluginId: 'plugin.example',
        key: 'state',
        value: 'ok',
      }),
    ).toEqual({ ok: true });
    expect(
      validateSharedPluginDataEntry({
        namespace: 'com.example',
        key: 'state',
        value: 'ok',
      }),
    ).toEqual({ ok: true });
  });

  it.each([
    [{ pluginId: '', key: 'state', value: 'ok' }, 'InvalidPluginId'],
    [{ pluginId: 'plugin.example', key: '', value: 'ok' }, 'InvalidKey'],
    [{ pluginId: 'plugin.example', key: 'bad\0key', value: 'ok' }, 'InvalidKey'],
  ] as const)('rejects invalid private identity/key %#', (input, kind) => {
    expect(validatePrivatePluginDataEntry(input)).toMatchObject({
      ok: false,
      error: { kind },
    });
  });

  it.each(['ab', '.invalid', 'has space', 'x'.repeat(65)])(
    'rejects a non-portable shared namespace %s',
    (namespace) => {
      expect(validateSharedPluginDataEntry({ namespace, key: 'state', value: 'ok' })).toMatchObject({
        ok: false,
        error: { kind: 'InvalidNamespace' },
      });
    },
  );

  it('measures the 100 KiB ceiling in UTF-8 bytes across identity, key, and value', () => {
    const prefixBytes = new TextEncoder().encode('plugin.examplestate').byteLength;
    const fits = 'x'.repeat(PLUGIN_DATA_ENTRY_MAX_BYTES - prefixBytes);
    expect(
      validatePrivatePluginDataEntry({
        pluginId: 'plugin.example',
        key: 'state',
        value: fits,
      }),
    ).toEqual({ ok: true });
    expect(
      validatePrivatePluginDataEntry({
        pluginId: 'plugin.example',
        key: 'state',
        value: `${fits}€`,
      }),
    ).toMatchObject({ ok: false, error: { kind: 'QuotaExceeded' } });
  });
});

/**
 * The Figma adapter calls these validators on the plugin-data WRITE path, which
 * is a Figma plugin's main thread — a runtime with no `TextEncoder`. Constructing
 * one lazily was not enough: deferring a codec only moves the `ReferenceError`
 * from import to first write. So the quota is COUNTED, and this pins that.
 *
 * The module must be re-imported inside the codec-free scope. A lazy accessor
 * caches, so a validator any earlier test already called would keep working off
 * the cached codec and this would pass while the shipped plugin still died. That
 * false pass was observed — `vi.resetModules()` is what makes the test real.
 */
describe('plugin data contract on a thread with no text codecs', () => {
  const withoutTextCodecs = async <T,>(run: () => Promise<T>): Promise<T> => {
    const globals = globalThis as unknown as Record<string, unknown>;
    const savedEncoder = globals.TextEncoder;
    const savedDecoder = globals.TextDecoder;
    vi.resetModules();
    delete globals.TextEncoder;
    delete globals.TextDecoder;
    try {
      return await run();
    } finally {
      globals.TextEncoder = savedEncoder;
      globals.TextDecoder = savedDecoder;
      vi.resetModules();
    }
  };

  it('validates a private entry, including its quota', async () => {
    await withoutTextCodecs(async () => {
      const contract = await import('../../src/pluginData/contract');

      expect(contract.validatePrivatePluginDataEntry({ pluginId: 'plugin.example', key: 'state', value: '😀' })).toEqual(
        { ok: true },
      );
      expect(
        contract.validatePrivatePluginDataEntry({
          pluginId: 'plugin.example',
          key: 'state',
          value: 'x'.repeat(PLUGIN_DATA_ENTRY_MAX_BYTES + 1),
        }),
      ).toMatchObject({ ok: false, error: { kind: 'QuotaExceeded' } });
    });
  });

  it('validates a shared entry', async () => {
    await withoutTextCodecs(async () => {
      const contract = await import('../../src/pluginData/contract');

      expect(contract.validateSharedPluginDataEntry({ namespace: 'com.example', key: 'state', value: '😀' })).toEqual({
        ok: true,
      });
    });
  });
});
