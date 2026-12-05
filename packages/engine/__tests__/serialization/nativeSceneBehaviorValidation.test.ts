import { describe, expect, it } from 'vitest';
import { validateBehaviorPayload } from '../../src/serialization/nativeSceneComponentValidation';

const e = (id: string) => ({ id, kind: 'hover', title: '', enabled: true });

describe('native scene snapshot — behavior payload', () => {
  const lift = {
    key: 'lift',
    label: 'Lift',
    type: 'number',
    value: 2,
    unit: 'px',
    min: 0,
    max: 8,
  };
  const entryLabel = /^n\.behavior\.entries\[0\]/;

  it('accepts canonical params and unresolved navigation through the exact wire cap', () => {
    const navigating = {
      ...e('navigation'),
      kind: 'navigate',
      navigate: { frameId: 'gone' },
    };
    const described = {
      ...e('description'),
      description: 'Lifts on hover',
      params: [lift],
    };
    expect(() =>
      validateBehaviorPayload({ entries: [e('a'), e('b')] }, 'n.behavior'),
    ).not.toThrow();
    expect(() =>
      validateBehaviorPayload(
        {
          entries: [
            navigating,
            described,
            ...Array.from({ length: 30 }, (_, index) => e(`e${index}`)),
          ],
        },
        'n.behavior',
      ),
    ).not.toThrow();
  });

  it('locates invalid lists, discriminators, duplicate IDs and entry overflow', () => {
    const inputs = [
      ['non-array entries', { entries: {} }, /n\.behavior\.entries/],
      [
        'invalid entry',
        { entries: [{ ...e('a'), kind: 'explode' }] },
        entryLabel,
      ],
      ['duplicate id', { entries: [e('a'), e('a')] }, /duplicate id "a"/],
      [
        'too many entries',
        { entries: Array.from({ length: 33 }, (_, index) => e(`e${index}`)) },
        /too many/,
      ],
    ] as const;
    for (const [label, input, diagnostic] of inputs)
      expect
        .soft(() => validateBehaviorPayload(input, 'n.behavior'), label)
        .toThrow(diagnostic);
  });

  it('rejects each repairable or unreadable entry at the canonical wire boundary', () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new TypeError('trap');
        },
      },
    );
    const inputs = [
      ['unknown own key', { ...e('a'), extra: 1 }],
      ['explicitly undefined field', { ...e('a'), css: undefined }],
      ['unreadable entry', hostile],
      ['untrimmed description', { ...e('a'), description: ' Lifts ' }],
      ['invalid param key', { ...e('a'), params: [{ ...lift, key: 'Bad' }] }],
      ['out-of-range param', { ...e('a'), params: [{ ...lift, value: 99 }] }],
      [
        'explicitly undefined param field',
        { ...e('a'), params: [{ ...lift, step: undefined }] },
      ],
    ] as const;
    for (const [label, entry] of inputs)
      expect
        .soft(
          () => validateBehaviorPayload({ entries: [entry] }, 'n.behavior'),
          label,
        )
        .toThrow(entryLabel);
  });
});
