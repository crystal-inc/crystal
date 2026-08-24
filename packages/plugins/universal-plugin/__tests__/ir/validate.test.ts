import { describe, it, expect } from 'vitest';
import { nodeId, type Operation } from '../../src/ir/operation';
import { validateOps, InvalidOpError } from '../../src/ir/validate';
import { colorVariable, numberVariable, variableRef, variableSetRef } from '../../src/variable';

describe('validateOps', () => {
  it('accepts an empty stream', () => {
    expect(() => validateOps([])).not.toThrow();
  });

  it('accepts a well-formed stream', () => {
    const ops: Operation[] = [
      { kind: 'create', ref: nodeId('n1'), nodeKind: 'rect', config: {} },
      { kind: 'set-fills', ref: nodeId('n1'), value: [] },
      { kind: 'remove', ref: nodeId('n1') },
    ];
    expect(() => validateOps(ops)).not.toThrow();
  });

  it('rejects a create op missing nodeKind', () => {
    const bad = { kind: 'create', ref: nodeId('n1'), config: {} } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects a set-scalar whose value is a non-scalar', () => {
    const bad = { kind: 'set-scalar', ref: nodeId('n1'), prop: 'width', value: {} } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects a set-fills whose value is not an array', () => {
    const bad = { kind: 'set-fills', ref: nodeId('n1'), value: 'nope' } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects a malformed image paint even when the fills container is an array', () => {
    const bad = {
      kind: 'set-fills',
      ref: nodeId('n1'),
      value: [{ type: 'image', imageHash: '', scaleMode: 'tile', tileScale: 0 }],
    } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects an unknown op kind', () => {
    const bad = { kind: 'teleport', ref: nodeId('n1') } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects malformed corner tuples and unknown constraint enum values at runtime', () => {
    const badCorner = { kind: 'set-corner', ref: nodeId('n1'), value: [1, 2] } as unknown as Operation;
    const badConstraint = {
      kind: 'set-constraints',
      ref: nodeId('n1'),
      value: { horizontal: 'sideways', vertical: 'min' },
    } as unknown as Operation;

    expect(() => validateOps([badCorner])).toThrow(InvalidOpError);
    expect(() => validateOps([badConstraint])).toThrow(InvalidOpError);
  });

  it('rejects scalar values whose runtime type does not match the property domain', () => {
    const bad = { kind: 'set-scalar', ref: nodeId('n1'), prop: 'x', value: 'ten' } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects duplicate produced refs and use of an internal ref before materialization', () => {
    const duplicate: Operation[] = [
      { kind: 'create', ref: nodeId('same'), nodeKind: 'rect', config: {} },
      { kind: 'group', ref: nodeId('same'), nodes: [nodeId('external')], parent: null },
    ];
    const useBeforeCreate: Operation[] = [
      { kind: 'place-node', ref: nodeId('later'), parent: null },
      { kind: 'create', ref: nodeId('later'), nodeKind: 'rect', config: {} },
    ];

    expect(() => validateOps(duplicate)).toThrow(/produced more than once/);
    expect(() => validateOps(useBeforeCreate)).toThrow(/before it is materialized/);
  });

  it('rejects dependencies that were removed or ungrouped earlier in the stream', () => {
    const removedParent: Operation[] = [
      { kind: 'remove', ref: nodeId('parent') },
      { kind: 'place-node', ref: nodeId('child'), parent: nodeId('parent') },
    ];
    const ungrouped: Operation[] = [
      { kind: 'ungroup', ref: nodeId('group') },
      { kind: 'set-scalar', ref: nodeId('group'), prop: 'x', value: 1 },
    ];

    expect(() => validateOps(removedParent)).toThrow(/already removed/);
    expect(() => validateOps(ungrouped)).toThrow(/already removed/);
  });

  it('rejects grouping a parent into its own new child group', () => {
    expect(() => validateOps([
      { kind: 'group', ref: nodeId('group'), nodes: [nodeId('parent')], parent: nodeId('parent') },
    ])).toThrow(/parent cannot be one of the grouped nodes/);
  });

  it('rejects open-ended or incomplete image-node patches', () => {
    const unknown = {
      kind: 'set-image-properties', ref: nodeId('image'), value: { magic: true },
    } as unknown as Operation;
    const incomplete = {
      kind: 'set-image-properties', ref: nodeId('image'), value: { adjustments: { exposure: 0.2 } },
    } as unknown as Operation;
    const undefinedField = {
      kind: 'set-image-properties', ref: nodeId('image'), value: { fit: undefined },
    } as unknown as Operation;
    expect(() => validateOps([unknown])).toThrow(InvalidOpError);
    expect(() => validateOps([incomplete])).toThrow(InvalidOpError);
    expect(() => validateOps([undefinedField])).toThrow(InvalidOpError);
  });

  it('accepts canonical flex container and child operations and rejects open shapes', () => {
    const layout = {
      mode: 'horizontal',
      primaryAxisAlign: 'space-between',
      crossAxisAlign: 'center',
      paddingTop: 1,
      paddingRight: 2,
      paddingBottom: 3,
      paddingLeft: 4,
      gap: 8,
      itemReverseZIndex: false,
      widthSizing: 'fixed',
      heightSizing: 'hug',
    };
    const valid = [
      { kind: 'set-flex-layout', ref: nodeId('frame'), value: layout },
      {
        kind: 'set-flex-child',
        ref: nodeId('child'),
        parent: nodeId('frame'),
        value: { sizingAlongPrimary: 'fill', sizingAlongCross: 'fixed', isAbsolute: false, primaryGrow: 2 },
      },
    ] as unknown as Operation[];
    const open = {
      kind: 'set-flex-layout', ref: nodeId('frame'), value: { ...layout, wrap: true },
    } as unknown as Operation;

    expect(() => validateOps(valid)).not.toThrow();
    expect(() => validateOps([open])).toThrow(InvalidOpError);
  });

  it('accepts ordered variable creation and rejects missing sets or malformed literals', () => {
    const set = variableSetRef('set');
    const variable = variableRef('variable');
    const valid = [
      { kind: 'create-variable-set', ref: set, name: 'Core' },
      { kind: 'create-variable', ref: variable, set, name: 'brand.primary', value: colorVariable('#ff00aa') },
    ] as unknown as Operation[];
    const missingSet = [
      { kind: 'create-variable', ref: variable, set, name: 'space.base', value: numberVariable(8) },
    ] as unknown as Operation[];
    const malformed = [
      { kind: 'create-variable-set', ref: set, name: 'Core' },
      { kind: 'create-variable', ref: variable, set, name: 'bad', value: { type: 'number', value: Infinity } },
    ] as unknown as Operation[];

    expect(() => validateOps(valid)).not.toThrow();
    expect(() => validateOps(missingSet)).toThrow(/variable set/);
    expect(() => validateOps(malformed)).toThrow(InvalidOpError);
  });
  it('accepts a component set built from components made first, and rejects one built from nothing', () => {
    const large = nodeId('large');
    const small = nodeId('small');
    const set = nodeId('set');

    const valid = [
      { kind: 'create-component', ref: large, config: {} },
      { kind: 'create-component', ref: small, config: {} },
      { kind: 'create-component-set', ref: set, variants: [large, small], parent: null },
    ] as unknown as Operation[];

    // A set is made BY combining, so there is nothing to validate about an
    // empty one — and no host could carry it out.
    const empty = [
      { kind: 'create-component-set', ref: set, variants: [], parent: null },
    ] as unknown as Operation[];
    // Its variants have to exist by the time it names them.
    const early = [
      { kind: 'create-component-set', ref: set, variants: [large], parent: null },
      { kind: 'create-component', ref: large, config: {} },
    ] as unknown as Operation[];
    const itself = [
      { kind: 'create-component', ref: large, config: {} },
      { kind: 'create-component-set', ref: set, variants: [large, set], parent: null },
    ] as unknown as Operation[];

    expect(() => validateOps(valid)).not.toThrow();
    expect(() => validateOps(empty)).toThrow(/at least one component/);
    expect(() => validateOps(early)).toThrow(/before it is materialized/);
    expect(() => validateOps(itself)).toThrow(InvalidOpError);
  });

  it('rejects an instance of nothing, and an instance of itself', () => {
    const component = nodeId('component');
    const use = nodeId('use');

    const valid = [
      { kind: 'create-component', ref: component, config: {} },
      { kind: 'create-instance', ref: use, component, config: {} },
    ] as unknown as Operation[];
    const nameless = [{ kind: 'create-instance', ref: use, config: {} }] as unknown as Operation[];
    const itself = [{ kind: 'create-instance', ref: use, component: use, config: {} }] as unknown as Operation[];

    expect(() => validateOps(valid)).not.toThrow();
    expect(() => validateOps(nameless)).toThrow(/missing component ref/);
    expect(() => validateOps(itself)).toThrow(/instance of itself/);
  });
});
