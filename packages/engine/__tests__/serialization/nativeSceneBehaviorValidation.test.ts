import { describe, expect, it } from 'vitest';
import { validateBehaviorPayload } from '../../src/serialization/nativeSceneComponentValidation';

const e = (id: string) => ({ id, kind: 'hover', title: '', enabled: true });

describe('native scene snapshot — behavior payload', () => {
  it('accepts a valid entry list', () => {
    expect(() =>
      validateBehaviorPayload({ entries: [e('a'), e('b')] }, 'n.behavior'),
    ).not.toThrow();
  });

  it('accepts exactly the per-node entry cap', () => {
    const entries = Array.from({ length: 32 }, (_, i) => e(`e${i}`));
    expect(() =>
      validateBehaviorPayload({ entries }, 'n.behavior'),
    ).not.toThrow();
  });

  it('accepts a navigate entry whose target is not in the snapshot', () => {
    const entry = {
      ...e('a'),
      kind: 'navigate',
      navigate: { frameId: 'gone' },
    };
    expect(() =>
      validateBehaviorPayload({ entries: [entry] }, 'n.behavior'),
    ).not.toThrow();
  });

  it.each([
    ['non-array entries', { entries: {} }, /n\.behavior\.entries/],
    [
      'an invalid entry',
      { entries: [{ ...e('a'), kind: 'explode' }] },
      /n\.behavior\.entries\[0\]/,
    ],
    ['a duplicate id', { entries: [e('a'), e('a')] }, /duplicate id "a"/],
    [
      'too many entries',
      { entries: Array.from({ length: 33 }, (_, i) => e(`e${i}`)) },
      /too many/,
    ],
  ])('rejects %s', (_l, value, message) => {
    expect(() => validateBehaviorPayload(value, 'n.behavior')).toThrow(message);
  });

  it('rejects an entry the validator would have to normalize (unknown key)', () => {
    expect(() =>
      validateBehaviorPayload(
        { entries: [{ ...e('a'), extra: 1 }] },
        'n.behavior',
      ),
    ).toThrow();
  });

  it('rejects an entry carrying an explicitly undefined field', () => {
    expect(() =>
      validateBehaviorPayload(
        { entries: [{ ...e('a'), css: undefined }] },
        'n.behavior',
      ),
    ).toThrow(/n\.behavior\.entries\[0\]/);
  });

  it('fails with a labelled error, never a foreign throw, on a hostile entry', () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new TypeError('trap');
        },
      },
    );
    expect(() =>
      validateBehaviorPayload({ entries: [hostile] }, 'n.behavior'),
    ).toThrow(/^n\.behavior\.entries\[0\]/);
  });
});
