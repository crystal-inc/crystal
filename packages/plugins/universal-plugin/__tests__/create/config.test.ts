import { describe, it, expect } from 'vitest';
import { configToOps, resolveCreateConfig } from '../../src/frontends/universal/create/config';
import { InvalidConfigFieldError } from '../../src/ir/route';
import { DEFAULTS } from '../../src/frontends/universal/create/defaults';
import { nodeId } from '../../src/ir/operation';
import { solid } from '../../src/paint';
import { effect } from '../../src/effect';

describe('configToOps', () => {
  it('turns a rect config into one self-contained create op', () => {
    const ops = configToOps('rect', nodeId('n1'), { x: 10, fills: [solid('#f00')], cornerRadius: 8 });

    const head = ops[0]!;
    expect(head).toMatchObject({ kind: 'create', ref: nodeId('n1'), nodeKind: 'rect' });
    if (head.kind !== 'create') throw new Error('create expected');
    // create CARRIES the fully-resolved config (defaults ⊕ overrides)
    expect(head.config).toMatchObject({ ...DEFAULTS.rect, x: 10 });

    expect(head.config).toMatchObject({ fills: [solid('#f00')], cornerRadius: 8 });
    expect(ops).toHaveLength(1);
  });

  it('emits only a create op for an empty config', () => {
    const ops = configToOps('ellipse', nodeId('n2'), {});
    expect(ops).toHaveLength(1);
    expect(ops[0]!.kind).toBe('create');
  });

  it('carries transform aliases in the create config without granular twins', () => {
    const ops = configToOps('rect', nodeId('n3'), { width: 50, name: 'Box' });
    expect(ops).toEqual([
      expect.objectContaining({ kind: 'create', config: expect.objectContaining({ width: 50, name: 'Box' }) }),
    ]);
  });

  it('carries frame-only fields in the create config', () => {
    const ops = configToOps('frame', nodeId('n4'), { clipContent: true });
    expect(ops).toEqual([
      expect.objectContaining({ kind: 'create', config: expect.objectContaining({ clipContent: true }) }),
    ]);
  });

  it('carries effects in the create config (shared `effects` field, all kinds)', () => {
    const shadow = effect({ type: 'dropShadow', visible: true, radius: 8, color: '#000000' });
    const ops = configToOps('rect', nodeId('n4b'), { effects: [shadow] });
    expect(ops).toEqual([
      expect.objectContaining({ kind: 'create', config: expect.objectContaining({ effects: [shadow] }) }),
    ]);
  });

  it('refuses text characters as a create field (READ-ONLY getter; no host writes it)', () => {
    // `text.characters` is a getter-only capability — no adapter implements the
    // write — so it is NOT a create-config field. Passing it is a never-silent
    // throw at plan-build time, not a set-scalar op that would throw at commit.
    // @ts-expect-error characters is not a TextConfig create field
    expect(() => configToOps('text', nodeId('n5'), { characters: 'hi' })).toThrow(InvalidConfigFieldError);
  });

  it('skips undefined-valued fields', () => {
    const ops = configToOps('rect', nodeId('n6'), { x: undefined, width: 20 });
    expect(ops).toEqual([
      expect.objectContaining({ kind: 'create', config: expect.objectContaining({ width: 20 }) }),
    ]);
    expect((ops[0] as Extract<(typeof ops)[number], { kind: 'create' }>).config.x).toBe(DEFAULTS.rect.x);
  });

  it('throws InvalidConfigFieldError on an unknown field (never silent)', () => {
    // @ts-expect-error zzz is not a valid rect-config field
    expect(() => configToOps('rect', nodeId('n7'), { zzz: 1 })).toThrow(InvalidConfigFieldError);
  });
});

describe('resolveCreateConfig', () => {
  it('merges a user config over its type defaults', () => {
    expect(resolveCreateConfig('text', { name: 'Heading' })).toMatchObject({
      ...DEFAULTS.text,
      name: 'Heading',
    });
  });
});
