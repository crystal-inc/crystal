import { describe, it, expect } from 'vitest';
import {
  bindingTargetKey,
  narrowBindingTarget,
  parseBindingTargetKey,
  type BindingTarget,
} from '../../../src/tokens/binding/targets';

describe('bindingTargetKey / parseBindingTargetKey', () => {
  const cases: [BindingTarget, string][] = [
    [{ kind: 'transform', field: 'width' }, 'transform:width'],
    [{ kind: 'transform', field: 'height' }, 'transform:height'],
    [{ kind: 'transform', field: 'x' }, 'transform:x'],
    [{ kind: 'transform', field: 'y' }, 'transform:y'],
    [{ kind: 'appearance', field: 'opacity' }, 'appearance:opacity'],
    [{ kind: 'appearance-visibility' }, 'appearance-visibility'],
    [{ kind: 'fill', fillKey: 'f1', field: 'paint' }, 'fill:f1:paint'],
    [{ kind: 'fill', fillKey: 'f2', field: 'opacity' }, 'fill:f2:opacity'],
    [{ kind: 'stroke', strokeKey: 's1', field: 'paint' }, 'stroke:s1:paint'],
    [{ kind: 'stroke', strokeKey: 's1', field: 'width' }, 'stroke:s1:width'],
    [
      { kind: 'stroke', strokeKey: 's1', field: 'opacity' },
      'stroke:s1:opacity',
    ],
    [{ kind: 'effect', effectKey: 'e1', field: 'color' }, 'effect:e1:color'],
    [{ kind: 'effect', effectKey: 'e1', field: 'radius' }, 'effect:e1:radius'],
    [
      { kind: 'effect', effectKey: 'e1', field: 'offsetX' },
      'effect:e1:offsetX',
    ],
    [
      { kind: 'effect', effectKey: 'e1', field: 'offsetY' },
      'effect:e1:offsetY',
    ],
    [{ kind: 'effect', effectKey: 'e1', field: 'spread' }, 'effect:e1:spread'],
    [{ kind: 'cornerRadius', field: 'all' }, 'cornerRadius:all'],
    [{ kind: 'cornerRadius', field: 'topLeft' }, 'cornerRadius:topLeft'],
    [{ kind: 'cornerRadius', field: 'topRight' }, 'cornerRadius:topRight'],
    [
      { kind: 'cornerRadius', field: 'bottomRight' },
      'cornerRadius:bottomRight',
    ],
    [{ kind: 'cornerRadius', field: 'bottomLeft' }, 'cornerRadius:bottomLeft'],
    [{ kind: 'text', field: 'fontSize' }, 'text:fontSize'],
    [{ kind: 'text', field: 'fontFamily' }, 'text:fontFamily'],
    [{ kind: 'text', field: 'fontWeight' }, 'text:fontWeight'],
    [{ kind: 'text', field: 'lineHeight' }, 'text:lineHeight'],
    [{ kind: 'text', field: 'letterSpacing' }, 'text:letterSpacing'],
    [{ kind: 'text', field: 'content' }, 'text:content'],
    [{ kind: 'text', field: 'textCase' }, 'text:textCase'],
    [{ kind: 'text', field: 'textDecoration' }, 'text:textDecoration'],
    [{ kind: 'text', field: 'paragraphSpacing' }, 'text:paragraphSpacing'],
  ];

  for (const [target, key] of cases) {
    it(`round-trips: ${key}`, () => {
      expect(bindingTargetKey(target)).toBe(key);
      expect(parseBindingTargetKey(key)).toEqual(target);
    });
  }

  it('throws on unknown kind', () => {
    expect(() => parseBindingTargetKey('unknown:foo')).toThrow();
  });
});

describe('BindingTarget round-trip', () => {
  // Task 2.1
  it('transform.rotation', () => {
    const t = { kind: 'transform' as const, field: 'rotation' as const };
    expect(parseBindingTargetKey(bindingTargetKey(t))).toEqual(t);
  });
  it('transform.minWidth scaffold', () => {
    const t = { kind: 'transform' as const, field: 'minWidth' as const };
    expect(parseBindingTargetKey(bindingTargetKey(t))).toEqual(t);
  });
  it('transform min/max all 4 round-trip', () => {
    for (const field of [
      'minWidth',
      'maxWidth',
      'minHeight',
      'maxHeight',
    ] as const) {
      const t = { kind: 'transform' as const, field };
      expect(parseBindingTargetKey(bindingTargetKey(t))).toEqual(t);
    }
  });

  // Task 2.2
  it('all bindable layout spacing fields', () => {
    for (const field of [
      'paddingTop',
      'paddingRight',
      'paddingBottom',
      'paddingLeft',
      'gap',
      'counterAxisSpacing',
    ] as const) {
      const t = { kind: 'layout' as const, field };
      expect(parseBindingTargetKey(bindingTargetKey(t))).toEqual(t);
    }
  });

  // Task 2.3
  it('borderSide all 8 combinations', () => {
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      for (const aspect of ['color', 'width'] as const) {
        const t = { kind: 'borderSide' as const, side, aspect };
        expect(parseBindingTargetKey(bindingTargetKey(t))).toEqual(t);
      }
    }
  });

  it('rejects invalid transform field', () => {
    expect(() => parseBindingTargetKey('transform:bogus')).toThrow();
  });
  it('rejects invalid layout field', () => {
    expect(() => parseBindingTargetKey('layout:bogus')).toThrow();
  });
  it('rejects invalid borderSide side', () => {
    expect(() => parseBindingTargetKey('borderSide:bogus:color')).toThrow();
  });
  it('rejects invalid borderSide aspect', () => {
    expect(() => parseBindingTargetKey('borderSide:top:bogus')).toThrow();
  });

  it.each([
    'transform:width:extra',
    'appearance-visibility:extra',
    'fill::paint',
    'fill:f1:paint:extra',
    'stroke::width',
    'effect::radius',
  ])('rejects non-canonical key %s', (key) => {
    expect(() => parseBindingTargetKey(key)).toThrow(/invalid|canonical/i);
  });
});

it('round-trips ranged fill and gradient stop identities without positional row hints', async () => {
  const fc = await import('fast-check');
  fc.assert(
    fc.property(
      fc.record({
        fillKey: fc.string({ minLength: 1 }),
        from: fc.nat({ max: 100 }),
        length: fc.integer({ min: 1, max: 100 }),
        stopId: fc.option(fc.string({ minLength: 1 }), { nil: undefined }),
        rangeId: fc.string({ minLength: 1 }),
      }),
      ({ fillKey, from, length, stopId, rangeId }) => {
        const target: BindingTarget = {
          kind: 'fill',
          fillKey,
          field: 'paint',
          itemIndex: 3,
          ...(stopId === undefined ? {} : { stopId }),
          range: { from, to: from + length, id: rangeId },
        };
        const { itemIndex: _itemIndex, ...stored } = target;
        expect(parseBindingTargetKey(bindingTargetKey(target))).toEqual(stored);
      },
    ),
  );
});

it('narrows complete Fill addresses without accepting incomplete or invalid item addresses', () => {
  const target = {
    kind: 'fill',
    fillKey: 'second',
    itemIndex: 1,
    field: 'paint',
    stopId: 'start',
    range: { from: 1, to: 4, id: 'saved' },
  } as const;
  expect(narrowBindingTarget(target)).toEqual(target);
  expect(narrowBindingTarget({ kind: 'fill', field: 'paint' })).toBeNull();
  expect(narrowBindingTarget({ ...target, itemIndex: -1 })).toBeNull();
  expect(
    narrowBindingTarget({ ...target, range: { from: 4, to: 1 } }),
  ).toBeNull();
});
