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

  it('accepts a well-formed entry and returns a copy', () => {
    const out = validateBehaviorEntry(ok);
    expect(out).toEqual(ok);
    expect(out).not.toBe(ok);
  });

  it('accepts navigate and the optional code fields', () => {
    const input = {
      ...ok,
      kind: 'navigate',
      navigate: { frameId: 'f2' },
      js: 'x',
      html: '<b>a</b>',
    };
    const out = validateBehaviorEntry(input);
    expect(out).toEqual(input);
    expect(out?.navigate).not.toBe(input.navigate);
  });

  it('accepts code fields exactly at the UTF-8 byte cap', () => {
    expect(
      validateBehaviorEntry({ ...ok, js: 'x'.repeat(MAX_BEHAVIOR_CODE_BYTES) }),
    ).not.toBeNull();
    expect(
      validateBehaviorEntry({
        ...ok,
        css: 'ł'.repeat(MAX_BEHAVIOR_CODE_BYTES / 2),
      }),
    ).not.toBeNull();
  });

  it('accepts a title at exactly the length cap', () => {
    expect(
      validateBehaviorEntry({
        ...ok,
        title: 'x'.repeat(MAX_BEHAVIOR_TITLE_LENGTH),
      }),
    ).not.toBeNull();
  });

  it.each([
    ['non-object', 'x'],
    ['array', []],
    ['null', null],
    ['unknown kind', { ...ok, kind: 'explode' }],
    ['empty id', { ...ok, id: '' }],
    ['missing id', { kind: 'hover', title: '', enabled: true }],
    ['non-boolean enabled', { ...ok, enabled: 'yes' }],
    ['non-string title', { ...ok, title: 1 }],
    [
      'title too long',
      { ...ok, title: 'x'.repeat(MAX_BEHAVIOR_TITLE_LENGTH + 1) },
    ],
    [
      'js over the byte cap',
      { ...ok, js: 'x'.repeat(MAX_BEHAVIOR_CODE_BYTES + 1) },
    ],
    [
      'css over the byte cap in UTF-8, under it in code units',
      { ...ok, css: 'ł'.repeat(MAX_BEHAVIOR_CODE_BYTES / 2 + 1) },
    ],
    ['non-string html', { ...ok, html: 3 }],
    ['navigate without frameId', { ...ok, navigate: {} }],
    ['navigate with empty frameId', { ...ok, navigate: { frameId: '' } }],
    ['navigate with extra key', { ...ok, navigate: { frameId: 'f', x: 1 } }],
    ['navigate as an array', { ...ok, navigate: [] }],
    ['unknown top-level key', { ...ok, extra: true }],
  ])('rejects %s', (_label, value) => {
    expect(validateBehaviorEntry(value)).toBeNull();
  });

  it('drops an object whose getter throws instead of throwing', () => {
    const hostile = {
      id: 'e',
      kind: 'hover',
      title: '',
      enabled: true,
      get js(): string {
        throw new Error('boom');
      },
    };
    expect(validateBehaviorEntry(hostile)).toBeNull();
  });

  it.each([
    [
      'getPrototypeOf',
      {
        getPrototypeOf: () => {
          throw new Error('boom');
        },
      },
    ],
    [
      'ownKeys',
      {
        ownKeys: () => {
          throw new Error('boom');
        },
      },
    ],
    [
      'get',
      {
        get: () => {
          throw new Error('boom');
        },
      },
    ],
  ])('drops a Proxy whose %s trap throws', (_label, handler) => {
    expect(validateBehaviorEntry(new Proxy({ ...ok }, handler))).toBeNull();
  });

  it('treats an undefined optional field as absent', () => {
    const out = validateBehaviorEntry({ ...ok, js: undefined });
    expect(out).toEqual(ok);
    expect(out && 'js' in out).toBe(false);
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
    expect(isBehaviorCodeWithinCap('a'.repeat(MAX_BEHAVIOR_CODE_BYTES))).toBe(true);
    expect(isBehaviorCodeWithinCap('a'.repeat(MAX_BEHAVIOR_CODE_BYTES + 1))).toBe(false);
    expect(isBehaviorCodeWithinCap('€'.repeat(5462))).toBe(false);
    expect(isBehaviorCodeWithinCap('€'.repeat(5461))).toBe(true);
  });

  it.each([
    [{ ...ok, trigger: 'x' }, 'unknown key "trigger"'],
    [{ ...ok, id: '' }, 'id must be a non-empty string'],
    [{ ...ok, kind: 'explode' }, 'kind must be one of'],
    [{ ...ok, enabled: undefined }, 'enabled must be true or false'],
    [{ ...ok, title: 't'.repeat(MAX_BEHAVIOR_TITLE_LENGTH + 1) }, `title is ${MAX_BEHAVIOR_TITLE_LENGTH + 1} characters`],
    [{ ...ok, css: 'a'.repeat(MAX_BEHAVIOR_CODE_BYTES + 1) }, `css is ${MAX_BEHAVIOR_CODE_BYTES + 1} bytes`],
    [{ ...ok, navigate: { frame: 'f' } }, 'navigate must be'],
  ])('says why an entry is invalid (%#)', (value, reason) => {
    const result = diagnoseBehaviorEntry(value);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toContain(reason);
  });
});
