import { describe, expect, it, vi } from 'vitest';
import {
  cloneCanonicalJson,
  sha256,
  sha256Bytes,
} from '../src/canonicalJson';

describe('cloneCanonicalJson', () => {
  it('clones one captured descriptor view without invoking ordinary Get', () => {
    const get = vi.fn(() => 'shifted');
    const source = new Proxy({ value: 'captured' }, { get });

    const clone = cloneCanonicalJson(source);

    expect(clone).toEqual({ value: 'captured' });
    expect(get).not.toHaveBeenCalled();
  });

  it('rejects accessors and reflection traps without invoking a getter', () => {
    const getter = vi.fn(() => 'hidden');
    const accessor = {};
    Object.defineProperty(accessor, 'value', { enumerable: true, get: getter });
    expect(() => cloneCanonicalJson(accessor)).toThrow(/data property/i);
    expect(getter).not.toHaveBeenCalled();

    const trapped = new Proxy({}, {
      ownKeys: () => {
        throw new Error('reflection trap');
      },
    });
    expect(() => cloneCanonicalJson(trapped)).toThrow('reflection trap');
  });

  it('enforces its byte bound during the clone traversal', () => {
    expect(() =>
      cloneCanonicalJson(
        { payload: 'x'.repeat(64) },
        { label: 'bounded clone', maxBytes: 16 },
      ),
    ).toThrow(/byte bound/i);
  });

  it('runs the captured array-shape guard before allocating the clone array', () => {
    const source = [1, 2, 3];
    const NativeArray = globalThis.Array;
    const matchingAllocations = vi.fn();
    const InstrumentedArray = new Proxy(NativeArray, {
      construct: (target, argumentsList, newTarget) => {
        if (argumentsList.length === 1 && argumentsList[0] === source.length) {
          matchingAllocations();
        }
        return Reflect.construct(target, argumentsList, newTarget);
      },
    });
    const guardError = new Error('array guard');
    const beforeArrayAllocation = vi.fn(() => {
      throw guardError;
    });
    vi.stubGlobal('Array', InstrumentedArray);
    try {
      expect(() =>
        cloneCanonicalJson(source, {
          label: 'guarded',
          beforeArrayAllocation,
        }),
      ).toThrow(guardError);
      expect(beforeArrayAllocation).toHaveBeenCalledWith({
        path: 'guarded',
        length: 3,
      });
      expect(matchingAllocations).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('Array', NativeArray);
    }
  });

  it('runs the captured object-key guard before reading or copying properties', () => {
    const descriptorReads = vi.fn(() => {
      throw new Error('property descriptor must not be read');
    });
    const source = new Proxy({}, {
      ownKeys: () => ['first', Symbol('hostile')],
      getOwnPropertyDescriptor: descriptorReads,
    });
    const guardError = new Error('object guard');
    const beforeObjectAllocation = vi.fn(() => {
      throw guardError;
    });

    expect(() =>
      cloneCanonicalJson(source, {
        label: 'guarded object',
        beforeObjectAllocation,
      }),
    ).toThrow(guardError);
    expect(beforeObjectAllocation).toHaveBeenCalledWith({
      path: 'guarded object',
      keyCount: 2,
    });
    expect(descriptorReads).not.toHaveBeenCalled();
  });
});

describe('sha256Bytes', () => {
  it('digests bytes and the equivalent ASCII string identically', () => {
    expect(sha256Bytes(new TextEncoder().encode('abc'))).toBe(sha256('abc'));
  });

  it('digests non-UTF-8 bytes without corrupting them', () => {
    // 0xFF is not valid UTF-8. Round-tripping through a string would replace it
    // with U+FFFD and silently hash a different payload.
    const a = sha256Bytes(new Uint8Array([0xff, 0x00, 0xfe]));
    const b = sha256Bytes(new Uint8Array([0xff, 0x00, 0xfd]));
    expect(a).not.toBe(b);
  });

  it('matches a known SHA-256 vector', () => {
    expect(sha256('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
