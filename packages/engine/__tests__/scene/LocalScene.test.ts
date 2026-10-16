import { uniformValue } from '@repo/shared';
import { describe, it, expect, vi } from 'vitest';
import { LocalScene } from '../../src/scene/LocalScene';

import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createNode } from '../../src/nodes/factory';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '../../src/layout';

describe('LocalScene — construction', () => {
  it('constructs with a SceneGraphLike reference and starts empty', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    expect(local.isEmpty()).toBe(true);
    expect(local.size()).toEqual({
      ghosts: 0,
      reparents: 0,
      overrides: 0,
      hidden: 0,
      reorders: 0,
    });
  });
});

describe('LocalScene — owned readonly geometry', () => {
  it('captures ghost geometry without freezing its draft and replaces only its owner', () => {
    const graph = createStandaloneSceneGraph();
    const real = createTestNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const first = local.forOwner('first');
    const second = local.forOwner('second');
    const ghost = createNode('frame', {
      children: {
        clipContent: false,
        flexLayout: structuredClone(DEFAULT_FLEX_LAYOUT),
      },
      layoutChild: structuredClone(DEFAULT_FLEX_ITEM_LAYOUT),
      constraints: { horizontal: 'min', vertical: 'min' },
    });
    first.addGhost(ghost, null, 'a');
    const stored = local.getNode(ghost.id)!;
    ghost.components.transform.x = 90;
    ghost.components.appearance.visible = false;
    ghost.components.children!.flexLayout!.padding.left = 90;
    ghost.components.layoutChild!.bounds.horizontal.max = 90;
    ghost.components.constraints!.horizontal = 'max';
    expect(stored.components.transform.x).toBe(0);
    expect(stored.components.appearance.visible).toBe(true);
    expect(stored.components.children!.flexLayout!.padding.left).toBe(
      DEFAULT_FLEX_LAYOUT.padding.left,
    );
    expect(
      stored.components.layoutChild!.bounds.horizontal.max,
    ).toBeUndefined();
    expect(stored.components.constraints!.horizontal).toBe('min');
    expect(Reflect.set(stored.components.transform, 'x', 123)).toBe(false);
    expect(
      Reflect.set(stored.components.layoutChild!, 'participation', 'absolute'),
    ).toBe(false);
    expect(Reflect.set(stored, 'parentId', 'foreign')).toBe(false);
    first.overrideNode(ghost.id, { transform: { x: 12 } });
    expect(local.getNode(ghost.id)?.components.transform.x).toBe(12);
    expect(stored.components.transform.x).toBe(0);
    const parent = createTestNode('frame');
    graph.addNode(parent);
    first.reparent(ghost.id, parent.id, 'z');
    expect(local.getEffectiveParent(ghost.id)).toBe(parent.id);
    expect(stored.parentId).toBeNull();
    expect(
      local.getEffectiveChildEntries(parent.id).map((entry) => entry.id),
    ).toEqual([ghost.id]);
    second.overrideNode(real.id, { transform: { x: 24 } });
    first.clear();
    expect(local.getNode(ghost.id)).toBeUndefined();
    expect(local.getEffectiveNode(real.id)?.components.transform.x).toBe(24);
    expect(graph.getNode(real.id)?.components.transform.x).toBe(0);
    local.clearAll();
    graph.destroy();
  });

  it('captures real overrides and publishes detached readonly effective geometry', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('frame', {
      children: {
        clipContent: false,
        flexLayout: structuredClone(DEFAULT_FLEX_LAYOUT),
      },
      layoutChild: structuredClone(DEFAULT_FLEX_ITEM_LAYOUT),
    });
    graph.addNode(node);
    const local = new LocalScene(graph);
    const first = local.forOwner('first');
    const second = local.forOwner('second');
    const backing = graph.getNode(node.id)!;
    expect(local.getEffectiveNode(node.id)).toBe(backing);
    const patch = {
      transform: { x: 12 },
      appearance: { opacity: 0.5 },
      children: { flexLayout: structuredClone(DEFAULT_FLEX_LAYOUT) },
      layoutChild: structuredClone(DEFAULT_FLEX_ITEM_LAYOUT),
    };
    first.overrideNode(node.id, patch);
    const previous = local.getEffectiveNode(node.id)!;
    patch.transform.x = 99;
    patch.appearance.opacity = 0.1;
    patch.children.flexLayout.padding.left = 99;
    patch.layoutChild.bounds.horizontal.max = 99;
    expect(local.getEffectiveNode(node.id)?.components.transform.x).toBe(12);
    expect(local.getEffectiveNode(node.id)?.components.appearance.opacity).toBe(
      0.5,
    );
    expect(previous.components.children!.flexLayout!.padding.left).toBe(
      DEFAULT_FLEX_LAYOUT.padding.left,
    );
    expect(
      previous.components.layoutChild!.bounds.horizontal.max,
    ).toBeUndefined();
    expect(Reflect.set(previous.components.transform, 'x', 123)).toBe(false);
    expect(
      Reflect.set(
        previous.components.children!,
        'flexLayout',
        DEFAULT_FLEX_LAYOUT,
      ),
    ).toBe(false);
    expect(
      Reflect.set(
        previous.components.layoutChild!,
        'participation',
        'absolute',
      ),
    ).toBe(false);
    expect(Reflect.set(previous.components, 'transform', { x: 123 })).toBe(
      false,
    );
    second.overrideNode(node.id, { transform: { y: 24 } });
    first.overrideNode(node.id, { transform: { x: 36 } });
    expect(local.getEffectiveNode(node.id)?.components.transform).toMatchObject(
      { x: 36, y: 24 },
    );
    expect(previous.components.transform.x).toBe(12);
    first.clear();
    expect(local.getEffectiveNode(node.id)?.components.transform).toMatchObject(
      { x: 0, y: 24 },
    );
    expect(graph.getNode(node.id)).toBe(backing);
    local.clearAll();
    graph.destroy();
  });

  it('retains untouched canonical geometry identity through transform and paint overrides', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('frame', {
      children: {
        clipContent: false,
        flexLayout: structuredClone(DEFAULT_FLEX_LAYOUT),
      },
      layoutChild: structuredClone(DEFAULT_FLEX_ITEM_LAYOUT),
      constraints: { horizontal: 'min', vertical: 'min' },
    });
    graph.addNode(node);
    const backing = graph.getNode(node.id)!;
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');
    owner.overrideNode(node.id, { fills: { fills: [] } });
    const painted = local.getEffectiveNode(node.id)!;
    expect(painted.components.transform).toBe(backing.components.transform);
    expect(painted.components.appearance).toBe(backing.components.appearance);
    expect(painted.components.children).toBe(backing.components.children);
    expect(painted.components.layoutChild).toBe(backing.components.layoutChild);
    expect(painted.components.constraints).toBe(backing.components.constraints);
    owner.overrideNode(node.id, { transform: { x: 12 } });
    const positioned = local.getEffectiveNode(node.id)!;
    expect(positioned.components.transform.x).toBe(12);
    expect(positioned.components.transform).not.toBe(
      backing.components.transform,
    );
    expect(positioned.components.children).toBe(backing.components.children);
    expect(positioned.components.layoutChild).toBe(
      backing.components.layoutChild,
    );
    expect(positioned.components.constraints).toBe(
      backing.components.constraints,
    );
    expect(Reflect.set(positioned.components.transform, 'x', 99)).toBe(false);
    expect(backing.components.transform.x).toBe(0);
    local.clearAll();
    graph.destroy();
  });

  it('detaches foreign graph geometry without protecting its caller-owned records', () => {
    const graph = createStandaloneSceneGraph();
    const draft = createNode('frame', {
      children: {
        clipContent: false,
        flexLayout: structuredClone(DEFAULT_FLEX_LAYOUT),
      },
      layoutChild: structuredClone(DEFAULT_FLEX_ITEM_LAYOUT),
    });
    Object.defineProperty(graph, 'getNode', { value: () => draft });
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');
    owner.overrideNode(draft.id, { transform: { x: 12 } });
    const effective = local.getEffectiveNode(draft.id)!;
    expect(effective.components.children).not.toBe(draft.components.children);
    expect(effective.components.layoutChild).not.toBe(
      draft.components.layoutChild,
    );
    expect(Object.isFrozen(draft.components.appearance)).toBe(false);
    expect(Object.isFrozen(draft.components.children)).toBe(false);
    expect(
      Reflect.set(effective.components.children!, 'clipContent', true),
    ).toBe(false);
    draft.components.children!.flexLayout!.padding.left = 24;
    draft.components.appearance.visible = false;
    draft.components.layoutChild!.bounds.horizontal.max = 24;
    expect(effective.components.children!.flexLayout!.padding.left).toBe(
      DEFAULT_FLEX_LAYOUT.padding.left,
    );
    expect(effective.components.appearance.visible).toBe(true);
    expect(
      effective.components.layoutChild!.bounds.horizontal.max,
    ).toBeUndefined();
    expect(
      local.getEffectiveNode(draft.id)?.components.children?.flexLayout?.padding
        .left,
    ).toBe(24);
    local.clearAll();
    graph.destroy();
  });

  it('preserves opaque getter receiver and phase without freezing paint or text payloads', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');
    const ghost = createNode('text');
    const components = ghost.components;
    const fills = components.fills;
    const doc = components.text!.doc;
    let reads = 0;
    let slotWrites = 0;
    Object.defineProperty(components, 'fills', {
      enumerable: true,
      configurable: true,
      get() {
        expect(this).toBe(components);
        reads++;
        return fills;
      },
      set(_value: unknown) {
        slotWrites++;
      },
    });
    owner.addGhost(ghost, null);
    expect(reads).toBe(0);
    const stored = local.getNode(ghost.id)!;
    expect(stored.components.fills).toBe(fills);
    expect(reads).toBe(1);
    expect(Reflect.set(stored.components, 'fills', undefined)).toBe(false);
    expect(slotWrites).toBe(0);
    expect(stored.components.text!.doc).toBe(doc);
    expect(Object.isFrozen(doc)).toBe(false);
    if (fills) expect(Object.isFrozen(fills)).toBe(false);
    local.clearAll();
    graph.destroy();
  });

  it('captures inherited geometry fields and retains inherited opaque getter reads', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');
    const ghost = createNode('frame');
    const transform = ghost.components.transform;
    Object.setPrototypeOf(transform, { x: 17, rotation: 28 });
    Reflect.deleteProperty(transform, 'x');
    Reflect.deleteProperty(transform, 'rotation');
    const layout = structuredClone(DEFAULT_FLEX_LAYOUT);
    Object.setPrototypeOf(layout.sizing, { horizontal: 'hug' });
    Reflect.deleteProperty(layout.sizing, 'horizontal');
    ghost.components.children = Object.create({
      clipContent: true,
      flexLayout: layout,
    });
    ghost.components.constraints = Object.create({
      horizontal: 'max',
      vertical: 'min',
    });
    const components = ghost.components;
    const fills = components.fills;
    Reflect.deleteProperty(components, 'fills');
    let reads = 0;
    Object.setPrototypeOf(components, {
      get fills() {
        expect(this).toBe(components);
        reads++;
        return fills;
      },
    });
    owner.addGhost(ghost, null);
    expect(reads).toBe(0);
    const stored = local.getNode(ghost.id)!;
    expect(stored.components.transform).toMatchObject({ x: 17, rotation: 28 });
    expect(stored.components.children).toMatchObject({ clipContent: true });
    expect(stored.components.children!.flexLayout!.sizing.horizontal).toBe(
      'hug',
    );
    expect(stored.components.constraints?.horizontal).toBe('max');
    expect(stored.components.constraints?.vertical).toBe('min');
    expect(Object.keys(stored.components.constraints!)).toEqual([]);
    expect(stored.components.fills).toBe(fills);
    expect(reads).toBe(1);
    expect(Object.keys(stored.components)).not.toContain('fills');
    Object.setPrototypeOf(transform, { x: 99, rotation: 99 });
    Object.setPrototypeOf(layout.sizing, { horizontal: 'fixed' });
    expect(stored.components.transform.x).toBe(17);
    expect(stored.components.children!.flexLayout!.sizing.horizontal).toBe(
      'hug',
    );
    owner.overrideNode(ghost.id, { transform: { y: 12 } });
    const merged = local.getNode(ghost.id)!;
    expect(merged.components.transform.x).toBeUndefined();
    expect(merged.components.transform.rotation).toBeUndefined();
    expect(merged.components.transform.y).toBe(12);
    expect(stored.components.transform.x).toBe(17);
    local.clearAll();
    graph.destroy();
  });

  it.each(['inherited', 'non-enumerable'])(
    'preserves known %s fields in optional replacements until a later one-level merge',
    (kind) => {
      for (const fixture of [
        {
          key: 'constraints',
          field: 'horizontal',
          fields: { horizontal: 'max', vertical: 'min' },
          next: { vertical: 'center' },
        },
        {
          key: 'layoutChild',
          field: 'sizing',
          fields: structuredClone(DEFAULT_FLEX_ITEM_LAYOUT),
          next: { participation: 'absolute' },
        },
        {
          key: 'children',
          field: 'flexLayout',
          fields: {
            clipContent: true,
            flexLayout: structuredClone(DEFAULT_FLEX_LAYOUT),
          },
          next: { clipContent: false },
        },
      ]) {
        const graph = createStandaloneSceneGraph();
        const node = createTestNode('rect');
        graph.addNode(node);
        expect(
          Reflect.get(graph.getNode(node.id)!.components, fixture.key),
        ).toBeUndefined();
        const local = new LocalScene(graph);
        const owner = local.forOwner('test');
        const component =
          kind === 'inherited'
            ? Object.create(fixture.fields)
            : Object.defineProperties(
                {},
                Object.fromEntries(
                  Object.entries(fixture.fields).map(([key, value]) => [
                    key,
                    {
                      value,
                      enumerable: false,
                      configurable: true,
                      writable: true,
                    },
                  ]),
                ),
              );
        const patch = {};
        Reflect.set(patch, fixture.key, component);
        owner.overrideNode(node.id, patch);
        const stored: object = Reflect.get(
          local.getEffectiveNode(node.id)!.components,
          fixture.key,
        );
        const value: unknown = Reflect.get(fixture.fields, fixture.field);
        expect(Reflect.get(stored, fixture.field)).toEqual(value);
        expect(
          Object.getOwnPropertyDescriptor(stored, fixture.field)?.enumerable,
        ).toBe(false);
        expect(Object.keys(stored)).toEqual([]);
        expect(Reflect.set(stored, fixture.field, 'quiet edit')).toBe(false);
        expect(Reflect.set(component, fixture.field, 'caller edit')).toBe(true);
        expect(Reflect.get(stored, fixture.field)).toEqual(value);
        const next = {};
        Reflect.set(next, fixture.key, fixture.next);
        owner.overrideNode(node.id, next);
        const merged: object = Reflect.get(
          local.getEffectiveNode(node.id)!.components,
          fixture.key,
        );
        expect(Reflect.get(merged, fixture.field)).toBeUndefined();
        expect(Reflect.get(stored, fixture.field)).toEqual(value);
        expect(graph.getNode(node.id)?.components.transform.x).toBe(0);
        local.clearAll();
        graph.destroy();
      }
    },
  );

  it.each([false, true])(
    'keeps inherited partial fields outside one-level merge membership (ghost=%s)',
    (ghost) => {
      const graph = createStandaloneSceneGraph();
      const node = createTestNode('rect');
      if (!ghost) graph.addNode(node);
      const local = new LocalScene(graph);
      const owner = local.forOwner('test');
      if (ghost) owner.addGhost(node, null);
      owner.overrideNode(node.id, { transform: Object.create({ x: 99 }) });
      expect(local.getEffectiveNode(node.id)?.components.transform.x).toBe(0);
      local.clearAll();
      graph.destroy();
    },
  );

  it.each([
    'transform',
    'appearance',
    'children',
    'layoutChild',
    'constraints',
  ])(
    'detaches array-valued %s inputs before protecting a publication',
    (key) => {
      const graph = createStandaloneSceneGraph();
      const real = createTestNode('rect');
      graph.addNode(real);
      const local = new LocalScene(graph);
      const owner = local.forOwner('test');
      const ghost = createTestNode('rect');
      const callerArray: string[] = [];
      Reflect.set(ghost.components, key, callerArray);
      owner.addGhost(ghost, null);
      const storedArray: unknown = Reflect.get(
        local.getNode(ghost.id)!.components,
        key,
      );
      expect(storedArray).not.toBe(callerArray);
      expect(Object.isFrozen(callerArray)).toBe(false);
      callerArray.push('caller only');
      expect(storedArray).toEqual([]);
      for (const id of [ghost.id, real.id]) {
        const overrideArray: string[] = [];
        const patch = {};
        Reflect.set(patch, key, overrideArray);
        owner.overrideNode(id, patch);
        const effectiveArray: unknown = Reflect.get(
          local.getEffectiveNode(id)!.components,
          key,
        );
        expect(effectiveArray).not.toBe(overrideArray);
        expect(Object.isFrozen(overrideArray)).toBe(false);
        expect(Object.isFrozen(effectiveArray)).toBe(true);
        overrideArray.push('caller only');
        expect(effectiveArray).toEqual([]);
      }
      local.clearAll();
      graph.destroy();
    },
  );

  it('captures callable transform bags without freezing callers or changing whole replacement merges', () => {
    const graph = createStandaloneSceneGraph();
    const real = createTestNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');
    const ghost = createTestNode('rect');
    const transform = Object.assign(() => 0, {
      ...ghost.components.transform,
      x: 17,
    });
    ghost.components.transform = transform;
    owner.addGhost(ghost, null);
    const stored = local.getNode(ghost.id)!;
    expect(stored.components.transform).not.toBe(transform);
    expect(Object.isFrozen(transform)).toBe(false);
    expect(Reflect.set(transform, 'x', 99)).toBe(true);
    expect(stored.components.transform.x).toBe(17);
    expect(Reflect.set(stored.components.transform, 'x', 99)).toBe(false);
    const replacement = Object.assign(() => 0, {
      x: 24,
      y: 3,
      width: 20,
      height: 10,
      rotation: 0,
    });
    Object.setPrototypeOf(replacement, { x: 24 });
    Reflect.deleteProperty(replacement, 'x');
    owner.overrideNode(real.id, { transform: replacement });
    const effective = local.getEffectiveNode(real.id)!;
    expect(typeof effective.components.transform).toBe('function');
    expect(effective.components.transform).not.toBe(replacement);
    expect([
      effective.components.transform.x,
      effective.components.transform.y,
      effective.components.transform.width,
      effective.components.transform.height,
      effective.components.transform.rotation,
    ]).toEqual([24, 3, 20, 10, 0]);
    expect(Object.isFrozen(replacement)).toBe(false);
    expect(Reflect.set(replacement, 'x', 99)).toBe(true);
    expect(effective.components.transform.x).toBe(24);
    owner.overrideNode(real.id, { transform: { y: 7 } });
    expect(local.getEffectiveNode(real.id)?.components.transform).toMatchObject(
      {
        x: 0,
        y: 7,
        width: 100,
        height: 100,
      },
    );
    expect(effective.components.transform.x).toBe(24);
    expect(graph.getNode(real.id)?.components.transform.x).toBe(0);
    local.clearAll();
    graph.destroy();
  });

  it('retains opaque getter failures at reads and the existing ghost-merge phase', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const owner = local.forOwner('test');
    const ghost = createTestNode('rect');
    Object.defineProperty(ghost.components, 'fills', {
      enumerable: true,
      get() {
        throw new Error('opaque paint read');
      },
    });
    const listener = vi.fn();
    local.subscribe(listener);
    owner.addGhost(ghost, null);
    const stored = local.getNode(ghost.id)!;
    expect(() => stored.components.fills).toThrow('opaque paint read');
    expect(() =>
      owner.overrideNode(ghost.id, { transform: { x: 12 } }),
    ).toThrow('opaque paint read');
    expect(local.getNode(ghost.id)).toBe(stored);
    expect(listener).toHaveBeenCalledTimes(1);
    local.clearAll();
    graph.destroy();
  });

  it.each([false, true])(
    'ignores nonenumerable patch fields (ghost=%s)',
    (ghost) => {
      const graph = createStandaloneSceneGraph();
      const node = createTestNode('rect');
      if (!ghost) graph.addNode(node);
      const local = new LocalScene(graph);
      const owner = local.forOwner('test');
      if (ghost) owner.addGhost(node, null);
      const patch = {};
      Object.defineProperty(patch, 'transform', {
        get() {
          throw new Error('ignored patch field');
        },
      });
      expect(() => owner.overrideNode(node.id, patch)).not.toThrow();
      expect(local.getEffectiveNode(node.id)?.components.transform.x).toBe(0);
      local.clearAll();
      graph.destroy();
    },
  );

  it('keeps the last publication and owner precedence intact when capture fails', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const first = local.forOwner('first');
    const second = local.forOwner('second');
    const listener = vi.fn();
    local.subscribe(listener);
    const badLayout = Object.assign(structuredClone(DEFAULT_FLEX_LAYOUT), {
      cannotClone: () => 0,
    });
    const ghost = createNode('frame', {
      children: { clipContent: false, flexLayout: badLayout },
    });
    expect(() => first.addGhost(ghost, null)).toThrow();
    expect(local.isEmpty()).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(() =>
      first.overrideNode('missing', { children: { flexLayout: badLayout } }),
    ).not.toThrow();
    expect(local.isEmpty()).toBe(true);
    const good = createNode('frame');
    good.id = ghost.id;
    second.addGhost(good, null);
    first.addGhost(
      {
        ...good,
        components: {
          ...good.components,
          transform: { ...good.components.transform, x: 12 },
        },
      },
      null,
    );
    const stored = local.getNode(good.id)!;
    expect(stored.components.transform.x).toBe(12);
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({ revision: 2 }),
    );
    expect(() =>
      first.overrideNode(good.id, { children: { flexLayout: badLayout } }),
    ).toThrow();
    expect(local.getNode(good.id)).toBe(stored);
    expect(listener).toHaveBeenCalledTimes(2);
    local.clearAll();
    graph.destroy();
  });
});

describe('LocalScene — mechanic #1 (ghost CRUD)', () => {
  it('addNode inserts a ghost retrievable via getNode', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createTestNode('rect');
    local.forOwner('test').addGhost(ghost, null);
    const stored = local.getNode(ghost.id);
    expect(stored).toEqual(ghost);
    expect(stored).not.toBe(ghost);
    expect(stored?.components.transform).not.toBe(ghost.components.transform);
    expect(local.getNode(ghost.id)).toBe(stored);
    expect(local.hasGhost(ghost.id)).toBe(true);
    expect(local.size().ghosts).toBe(1);
  });

  it('addNode records a fractional index for the ghost', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createTestNode('rect');
    local.forOwner('test').addGhost(ghost, null, 'a0');
    expect(local.hasGhost(ghost.id)).toBe(true);
  });

  it('addNode with same id replaces the previous ghost (last-write-wins)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost1 = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const ghost2 = {
      ...ghost1,
      components: {
        ...ghost1.components,
        transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
      },
    };
    local.forOwner('test').addGhost(ghost1, null);
    local.forOwner('test').addGhost(ghost2, null);
    const stored = local.getNode(ghost1.id);
    expect(stored).toEqual(ghost2);
    expect(stored).not.toBe(ghost2);
    expect(local.getNode(ghost1.id)).toBe(stored);
    expect(local.size().ghosts).toBe(1);
  });

  it('removeNode of a ghost deletes it', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createTestNode('rect');
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').remove(ghost.id);
    expect(local.getNode(ghost.id)).toBeUndefined();
    expect(local.hasGhost(ghost.id)).toBe(false);
    expect(local.size().ghosts).toBe(0);
  });

  it('removeNode of an unknown id is a no-op (no throw)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    expect(() => local.forOwner('test').remove('does-not-exist')).not.toThrow();
  });

  it('removeNode of a ghost cascades to descendant ghosts', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createTestNode('frame');
    const childA = createTestNode('rect');
    const childB = createTestNode('rect');
    local.forOwner('test').addGhost(parent, null);
    local.forOwner('test').addGhost(childA, parent.id);
    local.forOwner('test').addGhost(childB, parent.id);
    local.forOwner('test').remove(parent.id);
    expect(local.getNode(parent.id)).toBeUndefined();
    expect(local.getNode(childA.id)).toBeUndefined();
    expect(local.getNode(childB.id)).toBeUndefined();
    expect(local.size().ghosts).toBe(0);
  });

  it('hasGhost returns false for real ids', () => {
    const graph = createStandaloneSceneGraph();
    const real = createTestNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(local.hasGhost(real.id)).toBe(false);
  });

  it('ghostIds() iterates inserted ghosts in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const a = createTestNode('rect');
    const b = createTestNode('rect');
    const c = createTestNode('rect');
    local.forOwner('test').addGhost(a, null);
    local.forOwner('test').addGhost(b, null);
    local.forOwner('test').addGhost(c, null);
    expect([...local.ghostIds()]).toEqual([a.id, b.id, c.id]);
  });
});

describe('LocalScene — mechanic #2 (reparent)', () => {
  it('reparent claims a real id under a known ghost parent', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    expect(local.isReparented(real.id)).toBe(true);
    expect(local.size().reparents).toBe(1);
  });

  it('reparent claims a real id under a REAL committed parent (drag-into-frame preview)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real); // rooted, sibling of the frame
    const local = new LocalScene(graph);

    // Preview moving the real rect INTO the real frame — no graph mutation.
    local.forOwner('test').reparent(real.id, frame.id);

    expect(local.isReparented(real.id)).toBe(true);
    expect(local.getEffectiveParentId(real.id)).toBe(frame.id);
    // Committed graph is untouched.
    expect(graph.getNode(real.id)!.parentId).toBeNull();
    // Merged child view places the real under the real frame.
    expect(local.getEffectiveChildEntries(frame.id).map((e) => e.id)).toContain(
      real.id,
    );
    // And it no longer appears at the root.
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).not.toContain(
      real.id,
    );
  });

  it('reparent to null claims a real id at the document ROOT (drag-out-of-frame preview)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(child, frame.id); // committed under the frame
    const local = new LocalScene(graph);

    // Preview the child moving OUT to root.
    local.forOwner('test').reparent(child.id, null);

    expect(local.isReparented(child.id)).toBe(true);
    expect(local.getEffectiveParentId(child.id)).toBeNull();
    // Committed graph untouched.
    expect(graph.getNode(child.id)!.parentId).toBe(frame.id);
    // Merged view: child now at root, gone from the frame.
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toContain(
      child.id,
    );
    expect(
      local.getEffectiveChildEntries(frame.id).map((e) => e.id),
    ).not.toContain(child.id);
  });

  it('reparent under an id unknown to BOTH overlay and committed scene throws', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(() =>
      local.forOwner('test').reparent(real.id, 'not-a-ghost'),
    ).toThrow();
  });

  it('reparent of an unknown real id is a no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent('not-a-real', ghost.id);
    expect(local.size().reparents).toBe(0);
  });

  it('double reparent of same real id is last-write-wins', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghostA = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const ghostB = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghostA, null);
    local.forOwner('test').addGhost(ghostB, null);
    local.forOwner('test').reparent(real.id, ghostA.id);
    local.forOwner('test').reparent(real.id, ghostB.id);
    expect(local.size().reparents).toBe(1);
  });

  it('releaseReparent removes the claim', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').releaseReparent(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.size().reparents).toBe(0);
  });

  it('removing a ghost releases reparents that targeted it', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').remove(ghost.id);
    expect(local.isReparented(real.id)).toBe(false);
  });

  it('removing a ghost releases reparent indices too, leaving isEmpty true', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id, 'a0');
    local.forOwner('test').remove(ghost.id);
    expect(local.isEmpty()).toBe(true);
  });

  it('reparentedIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const r2 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(r1.id, ghost.id);
    local.forOwner('test').reparent(r2.id, ghost.id);
    expect([...local.reparentedIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #3 (override)', () => {
  it('override records a partial component patch for a real id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    });
    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.size().overrides).toBe(1);
  });

  it('override on an unknown real id is a silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode('does-not-exist', {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    });
    expect(local.size().overrides).toBe(0);
  });

  it('double override deep-merges component patches', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    });
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    expect(local.size().overrides).toBe(1);
  });

  it('releaseOverride removes the patch', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    });
    local.forOwner('test').releaseOverride(real.id);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.size().overrides).toBe(0);
  });

  it('overriddenIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const r2 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(r1.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.forOwner('test').overrideNode(r2.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    expect([...local.overriddenIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #4 (hide)', () => {
  it('hide marks a real id as hidden', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.isHidden(real.id)).toBe(true);
    expect(local.size().hidden).toBe(1);
  });

  it('hide of unknown real id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden('not-real', true);
    expect(local.size().hidden).toBe(0);
  });

  it('hide is idempotent on already-hidden id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.size().hidden).toBe(1);
  });

  it('hide on a ghost id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').setHidden(ghost.id, true);
    expect(local.size().hidden).toBe(0);
  });

  it('unhide restores rendering', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').setHidden(real.id, false);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.size().hidden).toBe(0);
  });

  it('hiddenIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const r2 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(r1.id, true);
    local.forOwner('test').setHidden(r2.id, true);
    expect([...local.hiddenIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — mechanic #5 (reorder)', () => {
  it('reorder records a visual index override for a real id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').reorder(real.id, 'z9');
    expect(local.isReordered(real.id)).toBe(true);
    expect(local.size().reorders).toBe(1);
  });

  it('reorder of unknown real id is silent no-op', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    local.forOwner('test').reorder('not-real', 'z0');
    expect(local.size().reorders).toBe(0);
  });

  it('releaseReorder removes the override', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').reorder(real.id, 'z0');
    local.forOwner('test').releaseReorder(real.id);
    expect(local.isReordered(real.id)).toBe(false);
    expect(local.size().reorders).toBe(0);
  });

  it('isReordered is false when a real id has only a reparent index (not standalone reorder)', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id, 'a0');
    expect(local.isReordered(real.id)).toBe(false);
  });

  it('reorderedIds() iterates in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const r1 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const r2 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(r1);
    graph.addNode(r2);
    const local = new LocalScene(graph);
    local.forOwner('test').reorder(r1.id, 'z0');
    local.forOwner('test').reorder(r2.id, 'z1');
    expect([...local.reorderedIds()]).toEqual([r1.id, r2.id]);
  });
});

describe('LocalScene — queries (effective view)', () => {
  it('getEffectiveNode returns ghost verbatim for ghost id', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    expect(local.getEffectiveNode(ghost.id)).toEqual({
      ...ghost,
      parentId: null,
    });
  });

  it('getEffectiveNode returns real verbatim when no override', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(local.getEffectiveNode(real.id)?.id).toBe(real.id);
  });

  it('getEffectiveNode deep-merges override on top of real components', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 50, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const effective = local.getEffectiveNode(real.id);
    expect(effective?.components.transform?.x).toBe(50);
    expect(effective?.components.transform?.width).toBe(100);
  });

  it('getEffectiveNode returns undefined for hidden real', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
  });

  it('getEffectiveParentId returns reparent target when claimed', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(real, parent.id);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    expect(local.getEffectiveParentId(real.id)).toBe(ghost.id);
  });

  it('getEffectiveParentId returns SceneGraph parent when not claimed', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(real, parent.id);
    const local = new LocalScene(graph);
    expect(local.getEffectiveParentId(real.id)).toBe(parent.id);
  });

  it('getEffectiveParentId returns ghost.parentId for ghost ids', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    expect(local.getEffectiveParentId(ghost.id)).toBeNull();
  });

  it('getEffectiveChildEntries merges real and ghost children, sorted by index', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const realA = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const realB = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(realA, parent.id);
    graph.addNode(realB, parent.id);
    const local = new LocalScene(graph);
    const realEntries = graph.getChildEntries(parent.id);
    const ghostBetween = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const ghostIdx = midIndex(realEntries[0]!.index, realEntries[1]!.index);
    local.forOwner('test').addGhost(ghostBetween, parent.id, ghostIdx);

    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([
      realA.id,
      ghostBetween.id,
      realB.id,
    ]);
  });

  it('getEffectiveChildEntries excludes hidden reals', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const realA = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const realB = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(realA, parent.id);
    graph.addNode(realB, parent.id);
    const local = new LocalScene(graph);
    local.forOwner('test').setHidden(realA.id, true);
    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([realB.id]);
  });

  it('getEffectiveChildEntries excludes reals reparented elsewhere', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);
    const local = new LocalScene(graph);
    const ghostParent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghostParent, null);
    local.forOwner('test').reparent(real.id, ghostParent.id, 'a0');
    expect(
      local.getEffectiveChildEntries(oldParent.id).map((e) => e.id),
    ).toEqual([]);
    expect(
      local.getEffectiveChildEntries(ghostParent.id).map((e) => e.id),
    ).toEqual([real.id]);
  });

  it('getEffectiveChildEntries uses reorder-index for non-reparented reals', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const c = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(parent);
    graph.addNode(a, parent.id);
    graph.addNode(b, parent.id);
    graph.addNode(c, parent.id);
    const local = new LocalScene(graph);
    const realEntries = graph.getChildEntries(parent.id);
    local.forOwner('test').reorder(a.id, afterIndex(realEntries[2]!.index));
    const merged = local.getEffectiveChildEntries(parent.id);
    expect(merged.map((e) => e.id)).toEqual([b.id, c.id, a.id]);
  });

  it('keeps the committed child list during component-only previews, then honors topology changes', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame');
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    graph.addNode(parent);
    graph.addNode(first, parent.id);
    graph.addNode(second, parent.id);
    const local = new LocalScene(graph);
    const owner = local.forOwner('child-list-test');
    owner.overrideNode(first.id, { transform: { x: 70 } });
    expect(local.getEffectiveChildIds(parent.id)).toBe(
      graph.getChildIds(parent.id),
    );
    owner.setHidden(first.id, true);
    expect(local.getEffectiveChildIds(parent.id)).toEqual([second.id]);
    owner.clear();
    expect(local.getEffectiveChildIds(parent.id)).toBe(
      graph.getChildIds(parent.id),
    );
  });
});

function midIndex(a: string, _b: string): string {
  return a + 'm';
}
function afterIndex(a: string): string {
  return a + 'z';
}

describe('LocalScene — lifecycle', () => {
  it('clearAll releases every owner and invalidates their handles', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ownerA = local.forOwner('a');
    const ownerB = local.forOwner('b');
    const ghostA = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const ghostB = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    ownerA.addGhost(ghostA, null);
    ownerB.addGhost(ghostB, null);

    local.clearAll();

    expect(local.isEmpty()).toBe(true);
    expect(local.getNode(ghostA.id)).toBeUndefined();
    expect(local.getNode(ghostB.id)).toBeUndefined();
    expect(() =>
      ownerA.addGhost(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        null,
      ),
    ).toThrow(/released/i);
  });

  it('clear() empties all 5 internal collections', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').reorder(real.id, 'z0');
    local.forOwner('test').clear();
    expect(local.isEmpty()).toBe(true);
  });

  it('clear() on empty does not fire subscribers', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.forOwner('test').clear();
    expect(fires).toBe(0);
  });

  it('subscribe fires on each mutation; returned fn unsubscribes', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    let fires = 0;
    const off = local.subscribe(() => {
      fires++;
    });
    local.forOwner('test').addGhost(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      null,
    );
    expect(fires).toBe(1);
    local.forOwner('test').addGhost(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      null,
    );
    expect(fires).toBe(2);
    off();
    local.forOwner('test').addGhost(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      null,
    );
    expect(fires).toBe(2);
  });

  it('handleRealNodeRemoved releases all overlay state for that id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').reorder(real.id, 'z0');
    local.handleRealNodeRemoved(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.isReordered(real.id)).toBe(false);
  });

  it('handleRealNodeRemoved cascade-deletes ghosts parented under removed id', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, real.id);
    local.handleRealNodeRemoved(real.id);
    expect(local.getNode(ghost.id)).toBeUndefined();
  });

  it('handleRealNodeRemoved fires exactly one subscriber notification regardless of cascade size', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    for (let i = 0; i < 10; i++) {
      const g = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      local.forOwner('test').addGhost(g, real.id);
    }
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.handleRealNodeRemoved(real.id);
    expect(fires).toBe(1);
  });
});

describe('LocalScene — orthogonality (cross-mechanic combinations)', () => {
  it('hidden trumps reparent — hidden id is invisible even if reparented', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').setHidden(real.id, true);
    expect(local.getEffectiveNode(real.id)).toBeUndefined();
    expect(local.getEffectiveChildEntries(ghost.id).map((e) => e.id)).toEqual(
      [],
    );
  });

  it('reparent wins over standalone reorder', () => {
    const graph = createStandaloneSceneGraph();
    const oldParent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(oldParent);
    graph.addNode(real, oldParent.id);
    const local = new LocalScene(graph);
    const newParent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(newParent, null);
    local.forOwner('test').reorder(real.id, 'z9');
    local.forOwner('test').reparent(real.id, newParent.id, 'a0');
    expect(local.getEffectiveParentId(real.id)).toBe(newParent.id);
    expect(
      local.getEffectiveChildEntries(newParent.id).map((e) => e.id),
    ).toEqual([real.id]);
    expect(
      local.getEffectiveChildEntries(oldParent.id).map((e) => e.id),
    ).toEqual([]);
  });

  it('override stacks on reparented real (both apply)', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').overrideNode(real.id, {
      transform: { x: 50, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const effective = local.getEffectiveNode(real.id);
    expect(effective?.components.transform?.x).toBe(50);
    expect(local.getEffectiveParentId(real.id)).toBe(ghost.id);
  });

  it('releaseOverride removes only the matching owner layer and restores the previous same-node preview', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const firstOwner = Symbol('first-preview');
    const secondOwner = Symbol('second-preview');

    local
      .forOwner(firstOwner)
      .overrideNode(real.id, { appearance: { opacity: 0.3 } });
    local
      .forOwner(secondOwner)
      .overrideNode(real.id, { appearance: { opacity: 0.6 } });
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(
      0.6,
    );

    local.forOwner(secondOwner).releaseOverride(real.id);

    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(
      0.3,
    );
  });

  it('one owner can release its layer without deleting another same-node preview', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const gestureOwner = Symbol('gesture');

    local
      .forOwner(gestureOwner)
      .overrideNode(real.id, { appearance: { opacity: 0.4 } });
    local.forOwner('test').overrideNode(real.id, {
      cornerRadius: { cornerRadius: uniformValue(12) },
    });
    local.forOwner('test').releaseOverride(real.id);

    expect(local.isOverridden(real.id)).toBe(true);
    expect(local.getEffectiveNode(real.id)!.components.appearance.opacity).toBe(
      0.4,
    );
    expect(
      local.getEffectiveNode(real.id)!.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
  });

  it('removeNode on a real id releases all overlay state keyed on it', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(real);
    const local = new LocalScene(graph);
    const ghost = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(ghost, null);
    local.forOwner('test').reparent(real.id, ghost.id);
    local.forOwner('test').overrideNode(real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });
    local.forOwner('test').setHidden(real.id, true);
    local.forOwner('test').reorder(real.id, 'z0');
    local.forOwner('test').remove(real.id);
    expect(local.isReparented(real.id)).toBe(false);
    expect(local.isOverridden(real.id)).toBe(false);
    expect(local.isHidden(real.id)).toBe(false);
    expect(local.isReordered(real.id)).toBe(false);
  });

  it('removeNode of ghost with descendants fires exactly one subscriber notification', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    local.forOwner('test').addGhost(parent, null);
    for (let i = 0; i < 5; i++) {
      const child = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      local.forOwner('test').addGhost(child, parent.id);
    }
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.forOwner('test').remove(parent.id);
    expect(fires).toBe(1);
    expect(local.isEmpty()).toBe(true);
  });
});

describe('LocalScene — rebind (page switch)', () => {
  it('resolves the effective view against the new scene after rebind', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    sceneA.addNode(a);
    sceneB.addNode(b);

    const local = new LocalScene(sceneA);
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toEqual([
      a.id,
    ]);

    local.rebind(sceneB);
    expect(local.getEffectiveChildEntries(null).map((e) => e.id)).toEqual([
      b.id,
    ]);
    expect(local.getEffectiveNode(b.id)?.id).toBe(b.id);
    expect(local.getEffectiveNode(a.id)).toBeUndefined();
  });

  it('drops every owner projection keyed on the previous scene', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    sceneA.addNode(a);

    const local = new LocalScene(sceneA);
    local.forOwner('test').addGhost(
      createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      null,
    ); // ghost
    local.forOwner('test').setHidden(a.id, true); // real-keyed hide
    expect(local.isEmpty()).toBe(false);

    local.rebind(sceneB);
    expect(local.isEmpty()).toBe(true);
  });

  it('rebind to the same scene is a no-op (no subscriber notification)', () => {
    const sceneA = createStandaloneSceneGraph();
    const local = new LocalScene(sceneA);
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.rebind(sceneA);
    expect(fires).toBe(0);
  });

  it('rebind notifies subscribers so the renderer re-pulls', () => {
    const sceneA = createStandaloneSceneGraph();
    const sceneB = createStandaloneSceneGraph();
    const local = new LocalScene(sceneA);
    let fires = 0;
    local.subscribe(() => {
      fires++;
    });
    local.rebind(sceneB);
    expect(fires).toBe(1);
  });
});

it('reads unchanged nodes without scanning owner entries when there are no overlays', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  graph.addNode(node);
  const local = new LocalScene(graph);
  const unchanged = graph.getNode(node.id);
  const iterate = vi.spyOn(Map.prototype, Symbol.iterator);
  try {
    for (let i = 0; i < 64; i++)
      expect(local.getEffectiveNode(node.id)).toBe(unchanged);
    expect(iterate).not.toHaveBeenCalled();
  } finally {
    iterate.mockRestore();
    local.clearAll();
    graph.destroy();
  }
});
