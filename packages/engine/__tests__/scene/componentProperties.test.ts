import { describe, it, expect } from 'vitest';
import type { BaseNode, ComponentPropertyDef } from '../../src/nodes/types';
import {
  variantValuesFor,
  resolveVariantId,
  resolveComponentPropertyValue,
  isChildVisibleInInstance,
  resolveTextOverride,
  resolveInstanceSwapTarget,
} from '../../src/scene/componentProperties';
import {
  establishVariantIdentityFromNames,
  variantAxisId,
} from '../../src/scene/componentIdentity';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../src/testing';

function variant(
  id: string,
  name: string,
  coordinates: Record<string, string> = {},
): BaseNode {
  return {
    id,
    type: 'frame',
    name,
    parentId: 'set',
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      componentVariant: {
        coordinates: coordinates as NonNullable<
          BaseNode['components']['componentVariant']
        >['coordinates'],
      },
    },
  };
}

const namedVariants = [
  { id: 'v1', name: 'Size=Small, State=Default' },
  { id: 'v2', name: 'Size=Large, State=Default' },
  { id: 'v3', name: 'Size=Small, State=Hover' },
] as const;

const established = establishVariantIdentityFromNames(
  namedVariants,
  'v1',
  (name) => variantAxisId(`axis-${name.toLowerCase()}`),
);

const variants = namedVariants.map(({ id, name }) =>
  variant(
    id,
    name,
    established.coordinatesByVariantId[id] as Record<string, string>,
  ),
);

describe('establishVariantIdentityFromNames', () => {
  it('establishes stable axis ids and explicit coordinates once at the boundary', () => {
    const axes = established.axes;
    expect(axes.map((a) => a.name)).toEqual(['Size', 'State']);
    const size = axes.find((a) => a.name === 'Size')!;
    const state = axes.find((a) => a.name === 'State')!;
    expect(size.values).toEqual(['Small', 'Large']);
    expect(state.values).toEqual(['Default', 'Hover']);
    expect(size.id).toBe('axis-size');
    expect(established.coordinatesByVariantId.v3).toEqual({
      'axis-size': 'Small',
      'axis-state': 'Hover',
    });
  });

  it('defaultValue comes from the default variant when supplied', () => {
    const axes = establishVariantIdentityFromNames(
      namedVariants,
      'v2',
      (name) => variantAxisId(`axis-${name.toLowerCase()}`),
    ).axes;
    const size = axes.find((a) => a.name === 'Size')!;
    expect(size.defaultValue).toBe('Large');
  });

  it('fills a missing coordinate from the axis default at the boundary', () => {
    const identity = establishVariantIdentityFromNames(
      [
        { id: 'default', name: 'Size=Small, State=Default' },
        { id: 'large', name: 'Size=Large' },
      ],
      'default',
      (name) => variantAxisId(`axis-${name.toLowerCase()}`),
    );

    expect(identity.coordinatesByVariantId.large).toEqual({
      'axis-size': 'Large',
      'axis-state': 'Default',
    });
  });

  it('gives a variant whose name spells no property its name as a value', () => {
    const identity = establishVariantIdentityFromNames(
      [
        { id: 'default', name: 'Default' },
        { id: 'hover', name: ' Hover ' },
        { id: 'large', name: 'Size=Large, State=Hover' },
        { id: 'unnamed', name: ' ' },
      ],
      'default',
      (name) => variantAxisId(`axis-${name.toLowerCase()}`),
    );

    expect(identity.axes).toMatchObject([
      {
        name: 'Size',
        values: ['Default', 'Hover', 'Large'],
        defaultValue: 'Default',
      },
      { name: 'State', values: ['Default', 'Hover'], defaultValue: 'Default' },
    ]);
    expect(identity.coordinatesByVariantId).toEqual({
      default: { 'axis-size': 'Default', 'axis-state': 'Default' },
      hover: { 'axis-size': 'Hover', 'axis-state': 'Default' },
      large: { 'axis-size': 'Large', 'axis-state': 'Hover' },
      unnamed: { 'axis-size': 'Default', 'axis-state': 'Default' },
    });
  });

  it('tells a variant that leaves a property out from one that names it', () => {
    const identity = establishVariantIdentityFromNames(
      [
        { id: 'small', name: 'Size=Small' },
        { id: 'large', name: 'Size=Large' },
        { id: 'hover', name: 'Size=Large, State=Hover' },
      ],
      'small',
      (name) => variantAxisId(`axis-${name.toLowerCase()}`),
    );

    expect(identity.axes[1]).toMatchObject({
      values: ['Default', 'Hover'],
      defaultValue: 'Default',
    });
    expect(identity.coordinatesByVariantId).toMatchObject({
      small: { 'axis-state': 'Default' },
      large: { 'axis-state': 'Default' },
      hover: { 'axis-state': 'Hover' },
    });
  });

  it('reads a property called like a member of every object', () => {
    const identity = establishVariantIdentityFromNames(
      [
        { id: 'a', name: 'Size=Small' },
        { id: 'b', name: 'Size=Large, constructor=Steel' },
      ],
      'a',
      (name) => variantAxisId(`axis-${name}`),
    );

    expect(identity.axes[1]).toMatchObject({
      name: 'constructor',
      values: ['Default', 'Steel'],
      defaultValue: 'Default',
    });
    expect(identity.coordinatesByVariantId.a).toEqual({
      'axis-Size': 'Small',
      'axis-constructor': 'Default',
    });
  });

  it('creates an explicit axis-less identity for opaque names', () => {
    expect(
      establishVariantIdentityFromNames(
        [
          { id: 'a', name: 'Variant 1' },
          { id: 'b', name: 'Variant 2' },
        ],
        'a',
      ),
    ).toMatchObject({ axes: [], coordinatesByVariantId: { a: {}, b: {} } });
  });
});

describe('variantValuesFor', () => {
  it('projects a variant onto its axis coordinates keyed by def id', () => {
    expect(variantValuesFor(variants[2]!, established.axes)).toEqual({
      'axis-size': 'Small',
      'axis-state': 'Hover',
    });
  });

  it.each([
    [true, 'true'],
    [false, 'false'],
    [24, '24'],
    [null, 'Default'],
    ['', 'Default'],
    [{ on: true }, 'Default'],
  ])('reads a stored %j as %j', (stored, value) => {
    expect(
      variantValuesFor(
        variant('v', 'V', { 'axis-state': stored as string }),
        established.axes,
      ),
    ).toEqual({ 'axis-size': 'Small', 'axis-state': value });
  });

  it('reads a stored default that is a boolean as its text', () => {
    expect(
      variantValuesFor(variant('v', 'V', {}), [
        { ...established.axes[0]!, defaultValue: false as never },
      ]),
    ).toEqual({ 'axis-size': 'false' });
  });

  it('reads only what the variant holds on an axis called like a member of every object', () => {
    const id = variantAxisId('constructor');
    expect(
      variantValuesFor(variant('v', 'V', {}), [
        { id, name: 'Material', values: ['Steel'], defaultValue: 'Steel' },
      ]),
    ).toEqual({ [id]: 'Steel' });
  });
});

describe('resolveVariantId', () => {
  const axes = established.axes;

  it('returns the exact match when the combo exists', () => {
    const id = resolveVariantId(
      axes,
      { 'axis-size': 'Large', 'axis-state': 'Default' },
      variants,
      'v1',
    );
    expect(id).toBe('v2');
  });

  it('closest-match: an unavailable combo resolves to the nearest variant', () => {
    // {Large, Hover} does not exist. Nearest: v2 (Large) or v3 (Hover) both score 1.
    // Tie-break: default variant is v1 (Small, Default); v2 agrees with v1 on State,
    // v3 agrees on Size: both agree on exactly one axis → earliest wins → v2.
    const id = resolveVariantId(
      axes,
      { 'axis-size': 'Large', 'axis-state': 'Hover' },
      variants,
      'v1',
    );
    expect(['v2', 'v3']).toContain(id);
  });

  it('falls back to the def default for an unspecified axis', () => {
    // Size default (first variant v1) = Small; only State supplied = Hover → v3.
    const id = resolveVariantId(
      axes,
      { 'axis-state': 'Hover' },
      variants,
      'v1',
    );
    expect(id).toBe('v3');
  });

  it('returns defaultVariantId when there are no variants', () => {
    expect(resolveVariantId(axes, {}, [], 'fallback')).toBe('fallback');
  });
});

// ── CP-C: typed-property resolution + child visibility ──────────────────────

const BOOL_DEFS: ComponentPropertyDef[] = [
  { id: 'b1', name: 'Show icon', type: 'boolean', defaultValue: true },
  { id: 'b2', name: 'Show label', type: 'boolean', defaultValue: false },
];

function instanceNode(values?: Record<string, string | boolean>): BaseNode {
  return {
    id: 'inst',
    type: 'frame',
    name: 'Instance',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      instance: { componentSetId: 'set', variantId: 'v1' },
      ...(values ? { componentProperties: { values } } : {}),
    },
  };
}

function childNode(
  opts: { visibleRef?: string; ownVisible?: boolean } = {},
): BaseNode {
  return {
    id: 'child',
    type: 'rect',
    name: 'Icon',
    parentId: 'v1',
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: opts.ownVisible ?? true,
        locked: false,
        blendMode: 'normal',
      },
      ...(opts.visibleRef
        ? { componentPropertyRefs: { visible: opts.visibleRef } }
        : {}),
    },
  };
}

describe('resolveComponentPropertyValue', () => {
  it('falls back to the def default when the instance has no stored value', () => {
    expect(resolveComponentPropertyValue(instanceNode(), 'b1', BOOL_DEFS)).toBe(
      true,
    );
    expect(
      resolveComponentPropertyValue(instanceNode({}), 'b2', BOOL_DEFS),
    ).toBe(false);
  });

  it("a stored `false` wins over the def's `true` default (own-value precedence)", () => {
    expect(
      resolveComponentPropertyValue(
        instanceNode({ b1: false }),
        'b1',
        BOOL_DEFS,
      ),
    ).toBe(false);
  });

  it('returns undefined for an unknown def (dangling ref)', () => {
    expect(
      resolveComponentPropertyValue(instanceNode(), 'missing', BOOL_DEFS),
    ).toBeUndefined();
  });
});

describe('isChildVisibleInInstance', () => {
  it('no ref → the child’s own appearance.visible (passthrough)', () => {
    expect(
      isChildVisibleInInstance(
        childNode({ ownVisible: true }),
        instanceNode(),
        BOOL_DEFS,
      ),
    ).toBe(true);
    expect(
      isChildVisibleInInstance(
        childNode({ ownVisible: false }),
        instanceNode(),
        BOOL_DEFS,
      ),
    ).toBe(false);
  });

  it('bound ref resolving false → hidden, regardless of own visible', () => {
    const child = childNode({ visibleRef: 'b1', ownVisible: true });
    expect(
      isChildVisibleInInstance(child, instanceNode({ b1: false }), BOOL_DEFS),
    ).toBe(false);
  });

  it('bound ref resolving true → shown, regardless of own visible', () => {
    const child = childNode({ visibleRef: 'b1', ownVisible: false });
    expect(
      isChildVisibleInInstance(child, instanceNode({ b1: true }), BOOL_DEFS),
    ).toBe(true);
  });

  it('bound ref with no instance value → the def default drives it', () => {
    // b1 default = true → shown; b2 default = false → hidden.
    expect(
      isChildVisibleInInstance(
        childNode({ visibleRef: 'b1' }),
        instanceNode(),
        BOOL_DEFS,
      ),
    ).toBe(true);
    expect(
      isChildVisibleInInstance(
        childNode({ visibleRef: 'b2' }),
        instanceNode(),
        BOOL_DEFS,
      ),
    ).toBe(false);
  });

  it('dangling ref (def missing) → falls back to own visible', () => {
    const child = childNode({ visibleRef: 'gone', ownVisible: false });
    expect(isChildVisibleInInstance(child, instanceNode(), BOOL_DEFS)).toBe(
      false,
    );
  });
});

// ── CP-D: text (characters) override resolution ─────────────────────────────

const TEXT_DEFS: ComponentPropertyDef[] = [
  { id: 't1', name: 'Label', type: 'text', defaultValue: 'Button' },
];

/** A text child carrying a `characters` ref (or none). */
function textChild(opts: { charactersRef?: string } = {}): BaseNode {
  return {
    id: 'label',
    type: 'text',
    name: 'Label',
    parentId: 'v1',
    components: {
      transform: { x: 0, y: 0, width: 40, height: 16, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      ...(opts.charactersRef
        ? { componentPropertyRefs: { characters: opts.charactersRef } }
        : {}),
    },
  };
}

describe('resolveTextOverride', () => {
  it('no characters ref → null (the text node keeps its own content)', () => {
    expect(
      resolveTextOverride(
        instanceNode({ t1: 'Submit' }),
        textChild(),
        TEXT_DEFS,
      ),
    ).toBeNull();
  });

  it('two instances: A overrides, B falls back to the default', () => {
    const child = textChild({ charactersRef: 't1' });
    // Instance A set to "Submit"; instance B never touched → the default "Button".
    expect(
      resolveTextOverride(instanceNode({ t1: 'Submit' }), child, TEXT_DEFS),
    ).toBe('Submit');
    expect(resolveTextOverride(instanceNode(), child, TEXT_DEFS)).toBe(
      'Button',
    );
  });

  it('dangling ref (def missing) → null (falls back to own content)', () => {
    const child = textChild({ charactersRef: 'gone' });
    expect(resolveTextOverride(instanceNode(), child, TEXT_DEFS)).toBeNull();
  });
});

// ── CP-E: instance-swap target resolution ───────────────────────────────────

describe('resolveInstanceSwapTarget', () => {
  /** A graph of named componentSets, each with a given default variant. */
  function makeGraphWithSets(sets: Record<string, string>) {
    const g = createStandaloneSceneGraph();
    const ids = new Map<string, string>();
    for (const [key, defaultVariantId] of Object.entries(sets)) {
      const set = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        componentSet: { defaultVariantId, variantAxes: [] },
      });
      g.addNode(set, null);
      ids.set(key, set.id);
    }
    return { g, id: (key: string): string => ids.get(key) ?? '' };
  }

  /** A nested instance carrying a `mainComponent` ref (or none). */
  function nested(mainRef?: string): BaseNode {
    return {
      id: 'nested',
      type: 'frame',
      name: 'Nested',
      parentId: 'v1',
      components: {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        instance: { componentSetId: 'src', variantId: 'own-variant' },
        ...(mainRef
          ? { componentPropertyRefs: { mainComponent: mainRef } }
          : {}),
      },
    };
  }

  it('uses the override or definition default, and leaves instances without a swap ref alone', () => {
    const { g, id } = makeGraphWithSets({ X: 'x-default', Y: 'y-default' });
    const defs: ComponentPropertyDef[] = [
      { id: 's1', name: 'Icon', type: 'instanceSwap', defaultValue: id('X') },
    ];
    // Instance overrides s1 → set Y → Y's default variant.
    const inst = instanceNode({ s1: id('Y') });
    expect(resolveInstanceSwapTarget(inst, nested('s1'), defs, g)).toBe(
      'y-default',
    );

    expect(
      resolveInstanceSwapTarget(instanceNode(), nested('s1'), defs, g),
    ).toBe('x-default');
    expect(
      resolveInstanceSwapTarget(
        instanceNode({ s1: id('X') }),
        nested(),
        defs,
        g,
      ),
    ).toBeNull();
  });

  it('target set missing / not a componentSet → null', () => {
    const { g } = makeGraphWithSets({});
    const defs: ComponentPropertyDef[] = [
      {
        id: 's1',
        name: 'Icon',
        type: 'instanceSwap',
        defaultValue: 'no-such-set',
      },
    ];
    expect(
      resolveInstanceSwapTarget(
        instanceNode({ s1: 'no-such-set' }),
        nested('s1'),
        defs,
        g,
      ),
    ).toBeNull();
  });
});
