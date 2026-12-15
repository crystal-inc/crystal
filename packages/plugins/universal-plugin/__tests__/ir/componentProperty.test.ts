import { describe, it, expect } from 'vitest';
import { componentPropertyOp } from '../../src/ir/route';
import { validateOps, InvalidOpError } from '../../src/ir/validate';
import { dumpOps } from '../../src/ir/dump';
import { nodeId, type Operation } from '../../src/ir/operation';
import { createCrystalBackend } from '../../src/backends/crystal';
import { createUniversal } from '../../src/frontends/universal/universal';
import { createFakeCrystal } from '../backends/crystal/_fakeCrystal';
import type { DegradeWarning } from '../../src/degrade';

const SEED_INSTANCE = {
  type: 'frame',
  x: 0,
  y: 0,
  width: 100,
  height: 40,
  rotation: 0,
  name: 'Button',
  opacity: 1,
  visible: true,
  locked: false,
} as const;

describe('set-component-property op: construction, validation, dump', () => {
  it('componentPropertyOp builds the discriminated op (route factory)', () => {
    const op = componentPropertyOp(nodeId('inst'), 'cpd:show', false);
    expect(op).toEqual({
      kind: 'set-component-property',
      ref: nodeId('inst'),
      defId: 'cpd:show',
      value: false,
    });
  });

  it('validateOps accepts a well-formed op and rejects malformed defId / value', () => {
    expect(() =>
      validateOps([componentPropertyOp(nodeId('n'), 'cpd:x', 'Large')]),
    ).not.toThrow();

    const badDefId = {
      kind: 'set-component-property',
      ref: nodeId('n'),
      value: true,
    } as unknown as Operation;
    expect(() => validateOps([badDefId])).toThrow(InvalidOpError);

    const badValue = {
      kind: 'set-component-property',
      ref: nodeId('n'),
      defId: 'cpd:x',
      value: 3,
    } as unknown as Operation;
    expect(() => validateOps([badValue])).toThrow(InvalidOpError);
  });

  it('dumpOps summarizes the op (kind + ref + defId=value)', () => {
    const line = dumpOps([
      componentPropertyOp(nodeId('inst'), 'cpd:show', true),
    ]);
    expect(line).toBe('set-component-property inst cpd:show=true');
  });
});

describe('set-component-property → crystal adapter (→ setInstanceProperty)', () => {
  it('an EXISTING instance property write drains through surface.setInstanceProperty', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'inst', ...SEED_INSTANCE });
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.edit(
      'Set component property',
      { hydrate: [nodeId('inst')] },
      (tx) => {
        tx.node(nodeId('inst')).setComponentProperty('cpd:show', false);
        return nodeId('inst');
      },
    );

    expect(fake.setInstancePropertyCalls).toEqual([
      { nodeId: 'inst', defId: 'cpd:show', value: false },
    ]);
    // It is NOT routed through the ECS-bag `updateComponent` path (separate meaning of "component").
    expect(fake.updateComponentCalls).toHaveLength(0);
  });

  it('a property the instance lacks is skipped with a componentProperty warning; the rest of the edit lands', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'inst', ...SEED_INSTANCE });
    const setInstanceProperty = fake.surface.setInstanceProperty;
    fake.surface.setInstanceProperty = async (input) =>
      input.defId === 'Size'
        ? setInstanceProperty(input)
        : {
            ok: false,
            error: {
              code: 'invalid-instance-property',
              message: 'the component has no property "Color"',
            },
          };
    const warnings: DegradeWarning[] = [];
    const universal = createUniversal(createCrystalBackend(fake.surface), {
      onDegrade: (warning) => warnings.push(warning),
    });

    await universal.edit(
      'Set component properties',
      { hydrate: [nodeId('inst')] },
      (tx) => {
        const node = tx.node(nodeId('inst'));
        node.setComponentProperty('Color', 'Red');
        node.setComponentProperty('Size', 'Small');
        node.name = 'Renamed';
        return node.ref;
      },
    );

    expect(fake.setInstancePropertyCalls).toEqual([
      { nodeId: 'inst', defId: 'Size', value: 'Small' },
    ]);
    expect(fake.updateNodeCalls).toEqual([
      { nodeId: 'inst', patch: { name: 'Renamed' } },
    ]);
    expect(warnings).toEqual([
      {
        field: 'componentProperty',
        reason: 'the component has no property "Color"',
        from: { defId: 'Color', value: 'Red' },
        to: null,
        host: 'crystal',
        ref: nodeId('inst'),
      },
    ]);
  });

  it('a non-instance refusal is skipped with its reason as a warning', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'inst', ...SEED_INSTANCE });
    fake.surface.setInstanceProperty = async () => ({
      ok: false,
      error: { code: 'not-instance', message: 'node is not an instance' },
    });
    const warnings: DegradeWarning[] = [];
    const universal = createUniversal(createCrystalBackend(fake.surface), {
      onDegrade: (warning) => warnings.push(warning),
    });

    await universal.edit(
      'Set component property',
      { hydrate: [nodeId('inst')] },
      (tx) => {
        const node = tx.node(nodeId('inst'));
        node.setComponentProperty('cpd:show', false);
        node.name = 'Renamed';
        return node.ref;
      },
    );

    expect(fake.updateNodeCalls).toEqual([
      { nodeId: 'inst', patch: { name: 'Renamed' } },
    ]);
    expect(warnings.map(({ field, reason }) => ({ field, reason }))).toEqual([
      { field: 'componentProperty', reason: 'node is not an instance' },
    ]);
  });

  it('an infrastructure failure rejects the edit', async () => {
    const fake = createFakeCrystal();
    fake.seed({ id: 'inst', ...SEED_INSTANCE });
    fake.surface.setInstanceProperty = async () => ({
      ok: false,
      error: { code: 'storage-failed', message: 'storage is offline' },
    });
    const backend = createCrystalBackend(fake.surface);

    await expect(
      backend.commit('Set component property', [
        componentPropertyOp(nodeId('inst'), 'cpd:show', false),
      ]),
    ).rejects.toThrow('storage is offline');
  });

  it('a NEW node configured in the same stream also drains component properties (post-insert)', async () => {
    const fake = createFakeCrystal();
    const universal = createUniversal(createCrystalBackend(fake.surface));

    await universal.edit('Create + configure', {}, (tx) => {
      const node = tx.createRectangle();
      node.setComponentProperty('cpd:label', 'Submit');
      return node.ref;
    });

    expect(fake.nodes).toHaveLength(1);
    const newId = fake.nodes[0]!.id;
    expect(fake.setInstancePropertyCalls).toEqual([
      { nodeId: newId, defId: 'cpd:label', value: 'Submit' },
    ]);
  });
});

describe('crystal read wiring: CrystalRichNode → RichNodeSnapshot carries the neutral fields', () => {
  it('variantProperties + componentProperties pass through toRich', async () => {
    const fake = createFakeCrystal();
    fake.seedRich({
      id: 'inst',
      type: 'frame',
      x: 0,
      y: 0,
      width: 100,
      height: 40,
      rotation: 0,
      name: 'Button',
      opacity: 1,
      visible: true,
      locked: false,
      fills: [],
      strokes: [],
      effects: [],
      blendMode: 'normal',
      parentId: null,
      childrenIds: [],
      variantProperties: { Size: 'Large' },
      componentProperties: {
        Size: { type: 'variant', value: 'Large' },
        'cpd:show': { type: 'boolean', value: true },
      },
    });

    const backend = createCrystalBackend(fake.surface);
    const snap = await backend.getNodeRich!(nodeId('inst'));

    expect(snap?.variantProperties).toEqual({ Size: 'Large' });
    expect(snap?.componentProperties).toEqual({
      Size: { type: 'variant', value: 'Large' },
      'cpd:show': { type: 'boolean', value: true },
    });
  });
});
