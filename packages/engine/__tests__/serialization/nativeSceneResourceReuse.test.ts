import { afterEach, expect, it, vi } from 'vitest';
import * as shared from '@repo/shared';
import {
  createNativeSceneResourceBundle,
  decodeNativeSceneResourceBundle,
  hashNativeSceneResourceEntry,
} from '../../src/serialization';

afterEach(() => vi.restoreAllMocks());

function font(bytes: readonly number[]) {
  return {
    id: 'font',
    family: 'Inter',
    weight: 400,
    style: 'normal' as const,
    bytes,
  };
}

it('computes a certified immutable binary entry digest once across bundle construction and decoding', () => {
  const bytes = shared.createCanonicalByteArray(new Uint8Array([1, 2, 255]), 3);
  const entry = font(bytes);
  const digest = vi.spyOn(shared, 'hashCanonicalJsonValue');
  const input = {
    schemaVersion: 2 as const,
    fonts: [entry],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  };
  const checked = vi.spyOn(Object, 'isFrozen');
  const enumerated = vi.spyOn(Object, 'values');
  const first = createNativeSceneResourceBundle(input);
  const second = createNativeSceneResourceBundle(input);
  const decoded = decodeNativeSceneResourceBundle({ ...second });
  const inspectedBytes = [...checked.mock.calls, ...enumerated.mock.calls].some(
    ([value]) => value === bytes,
  );
  checked.mockRestore();
  enumerated.mockRestore();
  expect(inspectedBytes).toBe(false);
  expect(digest).toHaveBeenCalledTimes(1);
  expect(first.fonts[0]!.contentHash).toBe(second.fonts[0]!.contentHash);
  expect(decoded.fonts[0]!.bytes).toBe(bytes);
  expect(() =>
    decodeNativeSceneResourceBundle({
      ...first,
      fonts: [{ ...first.fonts[0]!, contentHash: `sha256:${'0'.repeat(64)}` }],
    }),
  ).toThrow('mismatch');
});

it.each([
  { id: 'other' },
  { family: 'Other' },
  { weight: 700 },
  { style: 'italic' },
  { subsetTag: 'latin-ext' },
  { isFallback: true },
])('revalidates changed metadata %j on the same immutable bytes', (change) => {
  const bytes = shared.createCanonicalByteArray(new Uint8Array([1, 2, 255]), 3);
  const original = font(bytes);
  const originalHash = hashNativeSceneResourceEntry('font', original);
  const changed = { ...original, ...change };
  const expected = shared.hashCanonicalJsonValue({
    kind: 'font',
    payload: changed,
  });
  expect(hashNativeSceneResourceEntry('font', changed)).toBe(expected);
  expect(expected).not.toBe(originalHash);
  expect(() =>
    hashNativeSceneResourceEntry('font', {
      ...changed,
      contentHash: originalHash,
    }),
  ).toThrow('mismatch');
  expect(() =>
    hashNativeSceneResourceEntry('font', {
      ...original,
      contentHash: 'forged',
    }),
  ).toThrow('invalid content hash');
  expect(hashNativeSceneResourceEntry('font', original)).toBe(originalHash);
});

it('never certifies mutable or merely frozen caller arrays, and notices later byte changes', () => {
  const mutable = [1, 2, 255];
  const frozen = Object.freeze([1, 2, 255]);
  const digest = vi.spyOn(shared, 'hashCanonicalJsonValue');
  for (const bytes of [mutable, frozen]) {
    hashNativeSceneResourceEntry('font', font(bytes));
    hashNativeSceneResourceEntry('font', font(bytes));
  }
  expect(digest).toHaveBeenCalledTimes(4);
  const before = hashNativeSceneResourceEntry('font', font(mutable));
  mutable[0] = 9;
  expect(hashNativeSceneResourceEntry('font', font(mutable))).not.toBe(before);
  mutable[0] = 256;
  expect(() => hashNativeSceneResourceEntry('font', font(mutable))).toThrow(
    'byte',
  );
});

it('keeps one last digest per owned binary across font/image metadata changes', () => {
  const bytes = shared.createCanonicalByteArray(new Uint8Array([1, 2, 255]), 3);
  const entry = font(bytes);
  const image = {
    id: 'image',
    mimeType: 'image/png',
    width: 2,
    height: 3,
    bytes,
  };
  const digest = vi.spyOn(shared, 'hashCanonicalJsonValue');
  const originalHash = hashNativeSceneResourceEntry('font', entry);
  const imageHash = hashNativeSceneResourceEntry('image', image);
  expect(hashNativeSceneResourceEntry('image', image)).toBe(imageHash);
  expect(hashNativeSceneResourceEntry('font', entry)).toBe(originalHash);
  expect(digest).toHaveBeenCalledTimes(3);
  const changed = { ...image, width: 4 };
  const changedHash = hashNativeSceneResourceEntry('image', changed);
  expect(changedHash).not.toBe(imageHash);
  expect(() =>
    hashNativeSceneResourceEntry('image', {
      ...changed,
      contentHash: imageHash,
    }),
  ).toThrow('mismatch');
});
