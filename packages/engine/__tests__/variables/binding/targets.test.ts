import { describe, it, expect } from 'vitest';
import { bindingTargetKey, parseBindingTargetKey, type BindingTarget } from '../../../src/variables/binding/targets';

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
    [{ kind: 'stroke', strokeKey: 's1', field: 'opacity' }, 'stroke:s1:opacity'],
    [{ kind: 'effect', effectKey: 'e1', field: 'color' }, 'effect:e1:color'],
    [{ kind: 'effect', effectKey: 'e1', field: 'radius' }, 'effect:e1:radius'],
    [{ kind: 'effect', effectKey: 'e1', field: 'offsetX' }, 'effect:e1:offsetX'],
    [{ kind: 'effect', effectKey: 'e1', field: 'offsetY' }, 'effect:e1:offsetY'],
    [{ kind: 'effect', effectKey: 'e1', field: 'spread' }, 'effect:e1:spread'],
    [{ kind: 'cornerRadius', field: 'all' }, 'cornerRadius:all'],
    [{ kind: 'cornerRadius', field: 'topLeft' }, 'cornerRadius:topLeft'],
    [{ kind: 'cornerRadius', field: 'topRight' }, 'cornerRadius:topRight'],
    [{ kind: 'cornerRadius', field: 'bottomRight' }, 'cornerRadius:bottomRight'],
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
