import { describe, expect, it } from 'vitest';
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
    [
      { pluginId: 'plugin.example', key: 'bad\0key', value: 'ok' },
      'InvalidKey',
    ],
  ] as const)('rejects invalid private identity/key %#', (input, kind) => {
    expect(validatePrivatePluginDataEntry(input)).toMatchObject({
      ok: false,
      error: { kind },
    });
  });

  it.each(['ab', '.invalid', 'has space', 'x'.repeat(65)])(
    'rejects a non-portable shared namespace %s',
    (namespace) => {
      expect(
        validateSharedPluginDataEntry({ namespace, key: 'state', value: 'ok' }),
      ).toMatchObject({
        ok: false,
        error: { kind: 'InvalidNamespace' },
      });
    },
  );

  it('measures the 100 KiB ceiling in UTF-8 bytes across identity, key, and value', () => {
    const prefixBytes = new TextEncoder().encode(
      'plugin.examplestate',
    ).byteLength;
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
