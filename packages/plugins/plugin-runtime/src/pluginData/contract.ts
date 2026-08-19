import { utf8ByteLength } from '../text/utf8';

export const PLUGIN_DATA_ENTRY_MAX_BYTES = 100 * 1024;
export const PLUGIN_DATA_KEY_MAX_BYTES = 1024;
export const PLUGIN_ID_PATTERN = /^(?=.{3,128}$)[a-z0-9]+(?:[.-][a-z0-9]+)+$/;
export const SHARED_PLUGIN_DATA_NAMESPACE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;

export type PluginDataContractError =
  | { readonly kind: 'InvalidPluginId' }
  | { readonly kind: 'InvalidNamespace' }
  | { readonly kind: 'InvalidKey' }
  | {
      readonly kind: 'QuotaExceeded';
      readonly bytes: number;
      readonly maxBytes: number;
    };

export type PluginDataContractResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: PluginDataContractError };

// Counted, never encoded: a Figma plugin writing plugin data runs this on its
// main thread, which has no TextEncoder to construct — lazily or otherwise.
const byteLength = (...values: readonly string[]): number =>
  values.reduce((total, value) => total + utf8ByteLength(value), 0);

function validateKey(key: string): PluginDataContractResult {
  if (key.length === 0 || key.includes('\0') || byteLength(key) > PLUGIN_DATA_KEY_MAX_BYTES) {
    return { ok: false, error: { kind: 'InvalidKey' } };
  }
  return { ok: true };
}

function validateEntry(identity: string, key: string, value: string): PluginDataContractResult {
  const keyResult = validateKey(key);
  if (!keyResult.ok) return keyResult;
  const bytes = byteLength(identity, key, value);
  return bytes <= PLUGIN_DATA_ENTRY_MAX_BYTES
    ? { ok: true }
    : {
        ok: false,
        error: {
          kind: 'QuotaExceeded',
          bytes,
          maxBytes: PLUGIN_DATA_ENTRY_MAX_BYTES,
        },
      };
}

export function validatePrivatePluginDataEntry(input: {
  readonly pluginId: string;
  readonly key: string;
  readonly value: string;
}): PluginDataContractResult {
  if (!PLUGIN_ID_PATTERN.test(input.pluginId)) return { ok: false, error: { kind: 'InvalidPluginId' } };
  return validateEntry(input.pluginId, input.key, input.value);
}

export function validateSharedPluginDataEntry(input: {
  readonly namespace: string;
  readonly key: string;
  readonly value: string;
}): PluginDataContractResult {
  if (!SHARED_PLUGIN_DATA_NAMESPACE_PATTERN.test(input.namespace)) {
    return { ok: false, error: { kind: 'InvalidNamespace' } };
  }
  return validateEntry(input.namespace, input.key, input.value);
}
