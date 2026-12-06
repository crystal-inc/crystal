import { describe, expect, it } from 'vitest';
import {
  BEHAVIOR_KINDS,
  MAX_BEHAVIOR_CODE_BYTES,
  MAX_BEHAVIOR_TITLE_LENGTH,
  behaviorCodeByteLength,
  createBehaviorEntry,
  diagnoseBehaviorEntry,
  isBehaviorCodeWithinCap,
  validateBehaviorEntry,
} from '../../src/nodes';

const ok = {
  id: 'e1',
  kind: 'hover',
  title: 'Scale 1.08, 150 ms',
  enabled: true,
  css: '&:hover{scale:1.08}',
};

describe('behavior entries', () => {
  it('lists the seven kinds in contract order', () => {
    expect(BEHAVIOR_KINDS).toEqual([
      'hover',
      'press',
      'scroll',
      'load',
      'always',
      'navigate',
      'custom',
    ]);
  });

  it('copies valid entries and preserves the actual optional fields', () => {
    const out = validateBehaviorEntry(ok);
    expect(out).toEqual(ok);
    expect(out).not.toBe(ok);
    const input = {
      ...ok,
      kind: 'navigate',
      navigate: { frameId: 'f2' },
      js: 'x',
      html: '<b>a</b>',
    };
    const navigating = validateBehaviorEntry(input);
    expect(navigating).toEqual(input);
    expect(navigating?.navigate).not.toBe(input.navigate);

    const absent = validateBehaviorEntry({ ...ok, js: undefined });
    expect(absent).toEqual(ok);
    expect(absent).not.toHaveProperty('js');
  });

  it('accepts the exact UTF-8 code and title limits', () => {
    expect(
      validateBehaviorEntry({ ...ok, js: 'x'.repeat(MAX_BEHAVIOR_CODE_BYTES) }),
    ).not.toBeNull();
    expect(
      validateBehaviorEntry({
        ...ok,
        css: 'ł'.repeat(MAX_BEHAVIOR_CODE_BYTES / 2),
      }),
    ).not.toBeNull();

    expect(
      validateBehaviorEntry({
        ...ok,
        title: 'x'.repeat(MAX_BEHAVIOR_TITLE_LENGTH),
      }),
    ).not.toBeNull();
  });

  it('rejects invalid authored values and reports the owning field', () => {
    const cases = [
      ['non-object', 'x', 'not an object'],
      ['array', [], 'not an object'],
      ['null', null, 'not an object'],
      ['unknown kind', { ...ok, kind: 'explode' }, 'kind must be one of'],
      ['empty id', { ...ok, id: '' }, 'id must be a non-empty string'],
      [
        'missing id',
        { kind: 'hover', title: '', enabled: true },
        'id must be a non-empty string',
      ],
      [
        'non-boolean enabled',
        { ...ok, enabled: 'yes' },
        'enabled must be true or false',
      ],
      [
        'missing enabled',
        { ...ok, enabled: undefined },
        'enabled must be true or false',
      ],
      ['non-string title', { ...ok, title: 1 }, 'title must be a string'],
      [
        'title too long',
        { ...ok, title: 'x'.repeat(MAX_BEHAVIOR_TITLE_LENGTH + 1) },
        `title is ${MAX_BEHAVIOR_TITLE_LENGTH + 1} characters`,
      ],
      [
        'js over the byte cap',
        { ...ok, js: 'x'.repeat(MAX_BEHAVIOR_CODE_BYTES + 1) },
        `js is ${MAX_BEHAVIOR_CODE_BYTES + 1} bytes`,
      ],
      [
        'ascii css over the byte cap',
        { ...ok, css: 'a'.repeat(MAX_BEHAVIOR_CODE_BYTES + 1) },
        `css is ${MAX_BEHAVIOR_CODE_BYTES + 1} bytes`,
      ],
      [
        'css over only the UTF-8 byte cap',
        { ...ok, css: 'ł'.repeat(MAX_BEHAVIOR_CODE_BYTES / 2 + 1) },
        `css is ${MAX_BEHAVIOR_CODE_BYTES + 2} bytes`,
      ],
      ['non-string html', { ...ok, html: 3 }, 'html must be a string'],
      ['navigate without frameId', { ...ok, navigate: {} }, 'navigate must be'],
      [
        'navigate with incorrect frame key',
        { ...ok, navigate: { frame: 'f' } },
        'navigate must be',
      ],
      [
        'navigate with empty frameId',
        { ...ok, navigate: { frameId: '' } },
        'navigate must be',
      ],
      [
        'navigate with extra key',
        { ...ok, navigate: { frameId: 'f', x: 1 } },
        'navigate must be',
      ],
      ['navigate as an array', { ...ok, navigate: [] }, 'navigate must be'],
      ['unknown top-level key', { ...ok, extra: true }, 'unknown key "extra"'],
      ['unknown trigger key', { ...ok, trigger: 'x' }, 'unknown key "trigger"'],
    ] as const;
    for (const [label, value, reason] of cases) {
      expect.soft(validateBehaviorEntry(value), label).toBeNull();
      expect.soft(diagnoseBehaviorEntry(value), label).toEqual({
        ok: false,
        reason: expect.stringContaining(reason),
      });
    }
  });

  it('drops unreadable entries for each independent getter or proxy failure', () => {
    const unreadable = () => {
      throw new Error('boom');
    };
    const inputs = [
      [
        'getter',
        {
          ...ok,
          get js(): string {
            return unreadable();
          },
        },
      ],
      ['getPrototypeOf', new Proxy({ ...ok }, { getPrototypeOf: unreadable })],
      ['ownKeys', new Proxy({ ...ok }, { ownKeys: unreadable })],
      ['get', new Proxy({ ...ok }, { get: unreadable })],
    ] as const;
    for (const [label, input] of inputs) {
      expect.soft(validateBehaviorEntry(input), label).toBeNull();
      expect.soft(diagnoseBehaviorEntry(input), label).toEqual({
        ok: false,
        reason: 'unreadable',
      });
    }
  });

  it('creates an entry with a fresh id, enabled and an empty title by default', () => {
    const a = createBehaviorEntry({ kind: 'press' });
    const b = createBehaviorEntry({ kind: 'press' });
    expect(a).toMatchObject({ kind: 'press', title: '', enabled: true });
    expect(a.id).not.toBe(b.id);
    expect(validateBehaviorEntry(a)).toEqual(a);
    expect(
      createBehaviorEntry({ kind: 'load', enabled: false, js: 'x' }),
    ).toMatchObject({ enabled: false, js: 'x' });
  });

  it('measures code in UTF-8 bytes against the per-field cap', () => {
    expect(behaviorCodeByteLength('aé€')).toBe(1 + 2 + 3);
    expect(isBehaviorCodeWithinCap('a'.repeat(MAX_BEHAVIOR_CODE_BYTES))).toBe(
      true,
    );
    expect(
      isBehaviorCodeWithinCap('a'.repeat(MAX_BEHAVIOR_CODE_BYTES + 1)),
    ).toBe(false);
    expect(isBehaviorCodeWithinCap('€'.repeat(5462))).toBe(false);
    expect(isBehaviorCodeWithinCap('€'.repeat(5461))).toBe(true);
  });
});
