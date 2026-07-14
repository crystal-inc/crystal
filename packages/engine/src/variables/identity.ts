import { generateId } from '@repo/shared';

import type { VariableId } from './types';

const LEGACY_ID_DOMAIN = 'glaze-variable-v2';
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const UINT32_MAX = 0xffff_ffff;
const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;
const LOW_SURROGATE_START = 0xdc00;
const LOW_SURROGATE_END = 0xdfff;

/** @internal Narrow dependency-injection seam for deterministic unit tests. */
export function createVariableIdFrom(generator: () => string): VariableId {
  return generator() as VariableId;
}

export function createVariableId(): VariableId {
  return createVariableIdFrom(generateId);
}

/** Validate an untyped persistence/protocol string at the VariableId boundary. */
export function parseVariableId(value: unknown): VariableId {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError('VariableId must be a non-empty string');
  }
  return value as VariableId;
}

export function encodeLegacyVariableIdentityInput(
  setId: string,
  originalPath: string,
): Uint8Array<ArrayBuffer> {
  assertWellFormedUtf16(setId, 'setId');
  assertWellFormedUtf16(originalPath, 'originalPath');

  const textEncoder = new TextEncoder();
  return encodeLegacyVariableIdentityInputFromBytes(
    textEncoder.encode(setId),
    textEncoder.encode(originalPath),
  );
}

function assertWellFormedUtf16(value: string, fieldName: 'setId' | 'originalPath'): void {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);

    if (codeUnit >= HIGH_SURROGATE_START && codeUnit <= HIGH_SURROGATE_END) {
      const nextCodeUnit = value.charCodeAt(index + 1);
      if (!(nextCodeUnit >= LOW_SURROGATE_START && nextCodeUnit <= LOW_SURROGATE_END)) {
        throw new RangeError(`${fieldName} must be well-formed UTF-16`);
      }
      index += 1;
    } else if (codeUnit >= LOW_SURROGATE_START && codeUnit <= LOW_SURROGATE_END) {
      throw new RangeError(`${fieldName} must be well-formed UTF-16`);
    }
  }
}

/** @internal Byte-level seam for framing-boundary tests. */
export function encodeLegacyVariableIdentityInputFromBytes(
  setIdBytes: Uint8Array,
  originalPathBytes: Uint8Array,
): Uint8Array<ArrayBuffer> {
  assertUint32Length(setIdBytes.byteLength, 'setId');
  assertUint32Length(originalPathBytes.byteLength, 'originalPath');

  const domainBytes = new TextEncoder().encode(`${LEGACY_ID_DOMAIN}\0`);
  const input = new Uint8Array(
    domainBytes.byteLength
      + 4 + setIdBytes.byteLength
      + 4 + originalPathBytes.byteLength,
  );
  const lengths = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let offset = 0;

  input.set(domainBytes, offset);
  offset += domainBytes.byteLength;
  lengths.setUint32(offset, setIdBytes.byteLength, false);
  offset += 4;
  input.set(setIdBytes, offset);
  offset += setIdBytes.byteLength;
  lengths.setUint32(offset, originalPathBytes.byteLength, false);
  offset += 4;
  input.set(originalPathBytes, offset);

  return input;
}

export async function deriveLegacyVariableId(
  setId: string,
  originalPath: string,
): Promise<VariableId> {
  const input = encodeLegacyVariableIdentityInput(setId, originalPath);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', input);

  return `var_${encodeBase64Url(new Uint8Array(digest))}` as VariableId;
}

function assertUint32Length(byteLength: number, fieldName: string): void {
  if (byteLength > UINT32_MAX) {
    throw new RangeError(`${fieldName} UTF-8 byte length exceeds uint32 framing`);
  }
}

function encodeBase64Url(bytes: Uint8Array): string {
  let encoded = '';

  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1] ?? 0;
    const third = bytes[index + 2] ?? 0;
    const chunk = (first << 16) | (second << 8) | third;

    encoded += BASE64URL_ALPHABET.charAt((chunk >>> 18) & 63);
    encoded += BASE64URL_ALPHABET.charAt((chunk >>> 12) & 63);

    if (index + 1 < bytes.length) {
      encoded += BASE64URL_ALPHABET.charAt((chunk >>> 6) & 63);
    }
    if (index + 2 < bytes.length) {
      encoded += BASE64URL_ALPHABET.charAt(chunk & 63);
    }
  }

  return encoded;
}
