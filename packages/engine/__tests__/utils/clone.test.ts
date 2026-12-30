import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { deepClone } from '../../src/utils/clone';

it('copies what a document holds as structuredClone does, without serializing it', () => {
  const native = globalThis.structuredClone;
  const spy = vi.fn(native);
  vi.stubGlobal('structuredClone', spy);
  try {
    fc.assert(
      fc.property(
        fc.jsonValue({ maxDepth: 4 }),
        fc.option(fc.constant(undefined)),
        (json, extra) => {
          const value = { json, extra };
          const copy = deepClone(value);
          expect(copy).toStrictEqual(native(value));
          expect(copy).not.toBe(value);
        },
      ),
    );
    expect(spy).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('shares nothing with the value it copies, a frozen one included', () => {
  const value = Object.freeze({
    color: '#ff0000',
    stops: Object.freeze([Object.freeze({ at: 0 }), Object.freeze({ at: 1 })]),
  });
  const copy = deepClone(value) as { color: string; stops: { at: number }[] };
  copy.color = '#0000ff';
  copy.stops[0]!.at = 0.5;
  copy.stops.push({ at: 2 });
  expect(value).toEqual({ color: '#ff0000', stops: [{ at: 0 }, { at: 1 }] });
});

it('keeps an own __proto__ key as data, and other kinds of value whole', () => {
  const parsed = JSON.parse('{"__proto__":{"polluted":true}}') as object;
  const copy = deepClone(parsed);
  expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
  expect(Object.keys(copy)).toEqual(['__proto__']);

  const bytes = deepClone({ bytes: new Uint8Array([1, 2]), at: new Date(5) });
  expect(bytes).toStrictEqual({
    bytes: new Uint8Array([1, 2]),
    at: new Date(5),
  });
  expect(() => deepClone({ run: () => 1 })).toThrow();
});
