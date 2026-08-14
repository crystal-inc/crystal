import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editorSessionStorage } from '@/features/editor/core/storage/editorSessionStorage';

function createSessionStorageMock() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
  };
}

describe('editorSessionStorage', () => {
  let storage: ReturnType<typeof createSessionStorageMock>;

  beforeEach(() => {
    storage = createSessionStorageMock();
    vi.stubGlobal('window', { sessionStorage: storage });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('round-trips a valid value through one editor-namespaced entry', () => {
    editorSessionStorage.write('example', { value: 'saved' });

    expect(editorSessionStorage.read('example')).toEqual({
      value: 'saved',
    });
    expect(storage.setItem).toHaveBeenCalledOnce();
    expect(storage.values.get('editor:example')).toBe('{"value":"saved"}');
  });

  it('returns null for a missing key or malformed JSON', () => {
    expect(editorSessionStorage.read('example')).toBeNull();

    storage.values.set('editor:example', '{broken');
    expect(editorSessionStorage.read('example')).toBeNull();

    storage.values.set('editor:example', '{"value":12}');
    expect(editorSessionStorage.read('example')).toEqual({ value: 12 });
  });

  it('is safe when window or sessionStorage is unavailable', () => {
    vi.stubGlobal('window', undefined);

    expect(editorSessionStorage.read('example')).toBeNull();
    expect(() =>
      editorSessionStorage.write('example', { value: 'saved' }),
    ).not.toThrow();
    expect(() => editorSessionStorage.remove('example')).not.toThrow();

    vi.stubGlobal('window', {});
    expect(editorSessionStorage.read('example')).toBeNull();
    expect(() =>
      editorSessionStorage.write('example', { value: 'saved' }),
    ).not.toThrow();
    expect(() => editorSessionStorage.remove('example')).not.toThrow();
  });

  it('contains getItem, setItem, and removeItem failures', () => {
    storage.getItem.mockImplementation(() => {
      throw new Error('read blocked');
    });
    storage.setItem.mockImplementation(() => {
      throw new Error('write blocked');
    });
    storage.removeItem.mockImplementation(() => {
      throw new Error('remove blocked');
    });

    expect(editorSessionStorage.read('example')).toBeNull();
    expect(() =>
      editorSessionStorage.write('example', { value: 'saved' }),
    ).not.toThrow();
    expect(() => editorSessionStorage.remove('example')).not.toThrow();
  });
});
