import { describe, it, expect } from 'vitest';
import type { BaseNode, ComponentPropertyDef } from '../../src/nodes/types';
import {
  parseVariantName,
  deriveVariantAxes,
  variantValuesFor,
  resolveVariantId,
  resolveComponentPropertyValue,
  isChildVisibleInInstance,
  resolveTextOverride,
  resolveInstanceSwapTarget,
} from '../../src/scene/componentProperties';
import { createNode } from '../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../src/testing';

function variant(id: string, name: string): BaseNode {
  return {
    id,
    type: 'frame',
    name,
    parentId: 'set',
    components: {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      component: { isComponent: true },
    },
  };
}

function childrenOf(variants: BaseNode[]) {
  return (parentId: string): BaseNode[] => (parentId === 'set' ? variants : []);
}

describe('parseVariantName', () => {
  it('parses comma+equals coordinates, trimming both sides', () => {
    expect(parseVariantName('Size=Small, State=Hover')).toEqual({ Size: 'Small', State: 'Hover' });
  });

  it('returns {} for an =-free (opaque) name', () => {
    expect(parseVariantName('Variant 1')).toEqual({});
  });

  it('skips =-free segments but keeps valid ones', () => {
    expect(parseVariantName('Size=Large, broken')).toEqual({ Size: 'Large' });
  });

  it('ignores a segment with an empty key', () => {
    expect(parseVariantName('=Small, State=On')).toEqual({ State: 'On' });
  });
});

describe('deriveVariantAxes', () => {
  const variants = [
    variant('v1', 'Size=Small, State=Default'),
    variant('v2', 'Size=Large, State=Default'),
    variant('v3', 'Size=Small, State=Hover'),
  ];

  it('unions axis names and collects distinct values in child order', () => {
    const axes = deriveVariantAxes('set', childrenOf(variants));
    expect(axes.map((a) => a.name)).toEqual(['Size', 'State']);
    const size = axes.find((a) => a.name === 'Size')!;
    const state = axes.find((a) => a.name === 'State')!;
    expect(size.variantOptions).toEqual(['Small', 'Large']);
    expect(state.variantOptions).toEqual(['Default', 'Hover']);
    expect(size.type).toBe('variant');
    expect(size.id).toBe('variant:Size');
  });

  it('defaultValue comes from the default variant when supplied', () => {
    const axes = deriveVariantAxes('set', childrenOf(variants), 'v2');
    const size = axes.find((a) => a.name === 'Size')!;
    expect(size.defaultValue).toBe('Large');
  });

  it('defaults to the first variant when no defaultVariantId is given', () => {
    const axes = deriveVariantAxes('set', childrenOf(variants));
    expect(axes.find((a) => a.name === 'Size')!.defaultValue).toBe('Small');
  });

  it('FALLBACK: returns [] for an opaque set (=-free names)', () => {
    const opaque = [variant('a', 'Variant 1'), variant('b', 'Variant 2')];
    expect(deriveVariantAxes('set', childrenOf(opaque))).toEqual([]);
  });

  it('returns [] for a set with no variants', () => {
    expect(deriveVariantAxes('set', childrenOf([]))).toEqual([]);
  });
});

describe('variantValuesFor', () => {
  it('projects a variant onto its axis coordinates keyed by def id', () => {
    const variants = [variant('v1', 'Size=Small, State=Hover')];
    const axes = deriveVariantAxes('set', childrenOf(variants));
    expect(variantValuesFor(variants[0]!, axes)).toEqual({
      'variant:Size': 'Small',
      'variant:State': 'Hover',
    });
  });
});

describe('resolveVariantId', () => {
  const variants = [
    variant('v1', 'Size=Small, State=Default'),
    variant('v2', 'Size=Large, State=Default'),
    variant('v3', 'Size=Small, State=Hover'),
  ];
  const axes = deriveVariantAxes('set', childrenOf(variants));

  it('returns the exact match when the combo exists', () => {
    const id = resolveVariantId(
      axes,
      { 'variant:Size': 'Large', 'variant:State': 'Default' },
      variants,
      'v1',
    );
    expect(id).toBe('v2');
  });

  it('closest-match: an unavailable combo resolves to the nearest variant', () => {
    // {Large, Hover} does not exist. Nearest: v2 (Large) or v3 (Hover) both score 1.
    // Tie-break: default variant is v1 (Small, Default); v2 agrees with v1 on State,
    // v3 agrees on Size — both agree on exactly one axis → earliest wins → v2.
    const id = resolveVariantId(
      axes,
      { 'variant:Size': 'Large', 'variant:State': 'Hover' },
      variants,
      'v1',
    );
    expect(['v2', 'v3']).toContain(id);
  });

  it('falls back to the def default for an unspecified axis', () => {
    // Size default (first variant v1) = Small; only State supplied = Hover → v3.
    const id = resolveVariantId(axes, { 'variant:State': 'Hover' }, variants, 'v1');
    expect(id).toBe('v3');
  });

  it('returns defaultVariantId when there are no variants', () => {
    expect(resolveVariantId(axes, {}, [], 'fallback')).toBe('fallback');
  });

  it('ignores non-variant defs in the axis list', () => {
    const mixed: ComponentPropertyDef[] = [
      ...axes,
      { id: 'b1', name: 'Show', type: 'boolean', defaultValue: true },
    ];
    const id = resolveVariantId(
      mixed,
      { 'variant:Size': 'Large', 'variant:State': 'Default', b1: false },
      variants,
      'v1',
    );
    expect(id).toBe('v2');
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
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      instance: { mainComponentId: 'set', activeVariantId: 'v1' },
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
      appearance: { opacity: 1, visible: opts.ownVisible ?? true, locked: false, blendMode: 'normal' },
      ...(opts.visibleRef ? { componentPropertyRefs: { visible: opts.visibleRef } } : {}),
    },
  };
}

describe('resolveComponentPropertyValue', () => {
  it("returns the instance's stored value when present", () => {
    const inst = instanceNode({ b1: false });
    expect(resolveComponentPropertyValue(inst, 'b1', BOOL_DEFS)).toBe(false);
  });

  it('falls back to the def default when the instance has no stored value', () => {
    expect(resolveComponentPropertyValue(instanceNode(), 'b1', BOOL_DEFS)).toBe(true);
    expect(resolveComponentPropertyValue(instanceNode({}), 'b2', BOOL_DEFS)).toBe(false);
  });

  it("a stored `false` wins over the def's `true` default (own-value precedence)", () => {
    expect(resolveComponentPropertyValue(instanceNode({ b1: false }), 'b1', BOOL_DEFS)).toBe(false);
  });

  it('returns undefined for an unknown def (dangling ref)', () => {
    expect(resolveComponentPropertyValue(instanceNode(), 'missing', BOOL_DEFS)).toBeUndefined();
  });
});

describe('isChildVisibleInInstance', () => {
  it('no ref → the child’s own appearance.visible (passthrough)', () => {
    expect(isChildVisibleInInstance(childNode({ ownVisible: true }), instanceNode(), BOOL_DEFS)).toBe(true);
    expect(isChildVisibleInInstance(childNode({ ownVisible: false }), instanceNode(), BOOL_DEFS)).toBe(false);
  });

  it('bound ref resolving false → hidden, regardless of own visible', () => {
    const child = childNode({ visibleRef: 'b1', ownVisible: true });
    expect(isChildVisibleInInstance(child, instanceNode({ b1: false }), BOOL_DEFS)).toBe(false);
  });

  it('bound ref resolving true → shown, regardless of own visible', () => {
    const child = childNode({ visibleRef: 'b1', ownVisible: false });
    expect(isChildVisibleInInstance(child, instanceNode({ b1: true }), BOOL_DEFS)).toBe(true);
  });

  it('bound ref with no instance value → the def default drives it', () => {
    // b1 default = true → shown; b2 default = false → hidden.
    expect(isChildVisibleInInstance(childNode({ visibleRef: 'b1' }), instanceNode(), BOOL_DEFS)).toBe(true);
    expect(isChildVisibleInInstance(childNode({ visibleRef: 'b2' }), instanceNode(), BOOL_DEFS)).toBe(false);
  });

  it('dangling ref (def missing) → falls back to own visible', () => {
    const child = childNode({ visibleRef: 'gone', ownVisible: false });
    expect(isChildVisibleInInstance(child, instanceNode(), BOOL_DEFS)).toBe(false);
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
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      ...(opts.charactersRef ? { componentPropertyRefs: { characters: opts.charactersRef } } : {}),
    },
  };
}

describe('resolveTextOverride', () => {
  it('no characters ref → null (the text node keeps its own content)', () => {
    expect(resolveTextOverride(instanceNode({ t1: 'Submit' }), textChild(), TEXT_DEFS)).toBeNull();
  });

  it("bound ref with an instance override → the instance's stored string", () => {
    const child = textChild({ charactersRef: 't1' });
    expect(resolveTextOverride(instanceNode({ t1: 'Submit' }), child, TEXT_DEFS)).toBe('Submit');
  });

  it('bound ref with no instance value → the def default string', () => {
    // t1 default = "Button" → a non-overriding instance resolves to it.
    expect(resolveTextOverride(instanceNode(), textChild({ charactersRef: 't1' }), TEXT_DEFS)).toBe('Button');
  });

  it('two instances: A overrides, B falls back to the default', () => {
    const child = textChild({ charactersRef: 't1' });
    // Instance A set to "Submit"; instance B never touched → the default "Button".
    expect(resolveTextOverride(instanceNode({ t1: 'Submit' }), child, TEXT_DEFS)).toBe('Submit');
    expect(resolveTextOverride(instanceNode(), child, TEXT_DEFS)).toBe('Button');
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
      const set = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, componentSet: { defaultVariantId } });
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
        appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        instance: { mainComponentId: 'src', activeVariantId: 'own-variant' },
        ...(mainRef ? { componentPropertyRefs: { mainComponent: mainRef } } : {}),
      },
    };
  }

  it('swap value on the instance → the target set’s default variant', () => {
    const { g, id } = makeGraphWithSets({ X: 'x-default', Y: 'y-default' });
    const defs: ComponentPropertyDef[] = [
      { id: 's1', name: 'Icon', type: 'instanceSwap', defaultValue: id('X') },
    ];
    // Instance overrides s1 → set Y → Y's default variant.
    const inst = instanceNode({ s1: id('Y') });
    expect(resolveInstanceSwapTarget(inst, nested('s1'), defs, g)).toBe('y-default');
  });

  it('no instance value → the def’s default target set’s default variant', () => {
    const { g, id } = makeGraphWithSets({ X: 'x-default' });
    const defs: ComponentPropertyDef[] = [
      { id: 's1', name: 'Icon', type: 'instanceSwap', defaultValue: id('X') },
    ];
    expect(resolveInstanceSwapTarget(instanceNode(), nested('s1'), defs, g)).toBe('x-default');
  });

  it('no mainComponent ref → null (nested instance keeps its own variant)', () => {
    const { g, id } = makeGraphWithSets({ X: 'x-default' });
    const defs: ComponentPropertyDef[] = [
      { id: 's1', name: 'Icon', type: 'instanceSwap', defaultValue: id('X') },
    ];
    expect(resolveInstanceSwapTarget(instanceNode({ s1: id('X') }), nested(), defs, g)).toBeNull();
  });

  it('target set missing / not a componentSet → null', () => {
    const { g } = makeGraphWithSets({});
    const defs: ComponentPropertyDef[] = [
      { id: 's1', name: 'Icon', type: 'instanceSwap', defaultValue: 'no-such-set' },
    ];
    expect(resolveInstanceSwapTarget(instanceNode({ s1: 'no-such-set' }), nested('s1'), defs, g)).toBeNull();
  });
});
