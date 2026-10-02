import { describe, expect, it } from 'vitest';
import {
  baseNodeFromCrystalNode,
  crystalNodeFromBaseNode,
  diff,
  parse,
  withNode,
  type CrystalPatch,
} from '@repo/crystal-format';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import {
  componentPatchFor,
  createPatchPreview,
  PREVIEW_OWNER,
} from '@/features/canvas-autocomplete/preview/patchPreview';
import {
  completionFrom,
  editCompletion,
  insertCompletion,
  node,
  rowDocument,
} from './_previewFixtures';

function scene() {
  const graph = createStandaloneSceneGraph();
  const frame = {
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
    }),
    id: 'f1',
  };
  graph.addNode(frame, null);
  for (const [i, id] of ['a', 'b', 'c'].entries())
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: i * 120, y: 0, width: 100, height: 80, rotation: 0 },
        }),
        id,
      },
      'f1',
    );
  return { graph, local: new LocalScene(graph) };
}

describe('createPatchPreview', () => {
  it('adds a locked, faded ghost for each add op and never touches the committed graph', () => {
    const { graph, local } = scene();
    const before = graph.getVersion();
    const preview = createPatchPreview(() => local);
    const completion = insertCompletion();
    expect(preview.owner).toBe(PREVIEW_OWNER);
    expect(preview.show(completion)).toBe(true);
    expect(preview.shown).toBe(completion);
    expect(local.size().ghosts).toBe(1);
    const ghost = local.getEffectiveNode('d')!;
    expect(ghost.parentId).toBe('f1');
    expect(ghost.components.transform).toMatchObject({
      x: 360,
      y: 0,
      width: 100,
      height: 80,
    });
    expect(ghost.components.appearance.locked).toBe(true);
    expect(ghost.components.appearance.opacity).toBeCloseTo(0.45);
    expect(graph.getVersion()).toBe(before);
    expect(graph.getNode('d')).toBeUndefined();
    preview.clear();
    expect(local.isEmpty()).toBe(true);
    expect(preview.shown).toBeNull();
  });

  it('fades only the top ghost of an added subtree, so a child is not faded twice', () => {
    const { local } = scene();
    const card = node('card', 'frame', 'f1', { x: 360, y: 0, w: 100, h: 80 });
    const label = node('label', 'rect', 'card', { x: 10, y: 10, w: 20, h: 20 });
    const patch: CrystalPatch = [
      { op: 'add', node: card, index: 3 },
      { op: 'add', node: label, index: 0 },
    ];
    const nested = {
      ...insertCompletion(),
      patch,
      addedIds: ['card', 'label'],
    };
    expect(createPatchPreview(() => local).show(nested)).toBe(true);
    expect(
      local.getEffectiveNode('card')!.components.appearance.opacity,
    ).toBeCloseTo(0.45);
    expect(local.getEffectiveNode('label')!.components.appearance.opacity).toBe(
      1,
    );
    expect(local.getEffectiveNode('label')!.components.appearance.locked).toBe(
      true,
    );
    expect(local.getEffectiveNode('label')!.parentId).toBe('card');
    expect(
      local.getEffectiveChildEntries('f1').map((entry) => entry.id),
    ).toEqual(['a', 'b', 'c', 'card']);
  });

  it('overrides changed components for set ops', () => {
    const { graph, local } = scene();
    const before = graph.getVersion();
    const preview = createPatchPreview(() => local);
    expect(preview.show(editCompletion())).toBe(true);
    expect(local.size().overrides).toBe(3);
    expect(
      local.getEffectiveNode('a')!.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
    expect(
      graph.getNode('a')!.components.cornerRadius?.cornerRadius,
    ).not.toEqual(uniformValue(12));
    expect(graph.getVersion()).toBe(before);
  });

  it('previews a text continuation without changing the committed text', () => {
    const before = parse(
      '<Crystal version="1"><Page id="p1" name="Audit"><Text id="label" x={0} y={0} w={100} h={30}>Krok 1</Text></Page></Crystal>',
      { mode: 'strict' },
    );
    const after = parse(
      '<Crystal version="1"><Page id="p1" name="Audit"><Text id="label" x={0} y={0} w={100} h={30}>Krok 2</Text></Page></Crystal>',
      { mode: 'strict' },
    );
    if (!before.ok || !after.ok) throw new Error('Bad text fixture');
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      baseNodeFromCrystalNode(before.doc.nodes.get('label')!).node,
      null,
    );
    const local = new LocalScene(graph);
    const completion = {
      ...completionFrom(before.doc, after.doc),
      patch: diff(before.doc, after.doc),
      changedIds: ['label'],
    };
    expect(createPatchPreview(() => local).show(completion)).toBe(true);
    expect(
      crystalNodeFromBaseNode(local.getEffectiveNode('label')!, 'p1').text,
    ).toEqual(after.doc.nodes.get('label')?.text);
    expect(crystalNodeFromBaseNode(graph.getNode('label')!, 'p1').text).toEqual(
      before.doc.nodes.get('label')?.text,
    );
  });

  it('replaces the previous completion instead of stacking on it', () => {
    const { local } = scene();
    const preview = createPatchPreview(() => local);
    preview.show(insertCompletion());
    const edit = editCompletion();
    expect(preview.show(edit)).toBe(true);
    expect(local.size()).toMatchObject({ ghosts: 0, overrides: 3 });
    expect(preview.shown).toBe(edit);
  });

  it('yields to a foreign owner and reports availability accordingly', () => {
    const { local } = scene();
    const other = local.forOwner(Symbol('other'));
    other.overrideNode('a', { transform: { x: 5 } });
    const preview = createPatchPreview(() => local);
    expect(preview.isAvailable()).toBe(false);
    expect(preview.show(insertCompletion())).toBe(false);
    expect(preview.shown).toBeNull();
    other.clear();
    expect(preview.isAvailable()).toBe(true);
    expect(preview.show(insertCompletion())).toBe(true);
    expect(preview.isAvailable()).toBe(true);
  });

  it('stops being available once another owner writes over a shown preview, and steps aside', () => {
    const { local } = scene();
    const preview = createPatchPreview(() => local);
    const completion = insertCompletion();
    expect(preview.show(completion)).toBe(true);
    local.forOwner(Symbol('drag')).overrideNode('b', { transform: { x: 9 } });
    expect(preview.isAvailable()).toBe(false);
    expect(preview.show(completion)).toBe(false);
    expect(preview.shown).toBeNull();
    expect(local.getEffectiveNode('d')).toBeUndefined();
  });

  it('re-installs the same completion into a scene that replaced the one it was shown in', () => {
    const first = scene().local;
    const second = scene().local;
    let current = first;
    const preview = createPatchPreview(() => current);
    const completion = insertCompletion();
    expect(preview.show(completion)).toBe(true);
    current = second;
    expect(preview.show(completion)).toBe(true);
    expect(second.size().ghosts).toBe(1);
    expect(second.getEffectiveNode('d')).toBeDefined();
    expect(first.isEmpty()).toBe(true);
  });

  it('re-installs the same completion after its own overlay state was emptied externally', () => {
    const { local } = scene();
    const preview = createPatchPreview(() => local);
    const completion = insertCompletion();
    expect(preview.show(completion)).toBe(true);
    local.clearAll();
    expect(preview.show(completion)).toBe(true);
    expect(local.size().ghosts).toBe(1);
  });

  it('places an appended ghost after its siblings, at the patch index', () => {
    const { local } = scene();
    expect(createPatchPreview(() => local).show(insertCompletion())).toBe(true);
    expect(
      local.getEffectiveChildEntries('f1').map((entry) => entry.id),
    ).toEqual(['a', 'b', 'c', 'd']);
  });

  it('places a ghost inserted between siblings between them, and nested ghosts in their own order', () => {
    const { local } = scene();
    const base = rowDocument();
    let candidate = withNode(
      base,
      node('m', 'frame', 'f1', { x: 110, y: 0, w: 5, h: 5 }),
      1,
    );
    candidate = withNode(
      candidate,
      node('m1', 'rect', 'm', { x: 0, y: 0, w: 1, h: 1 }),
    );
    candidate = withNode(
      candidate,
      node('m2', 'rect', 'm', { x: 2, y: 0, w: 1, h: 1 }),
    );
    expect(
      createPatchPreview(() => local).show(completionFrom(base, candidate)),
    ).toBe(true);
    expect(
      local.getEffectiveChildEntries('f1').map((entry) => entry.id),
    ).toEqual(['a', 'm', 'b', 'c']);
    expect(
      local.getEffectiveChildEntries('m').map((entry) => entry.id),
    ).toEqual(['m1', 'm2']);
  });

  it('is available but shows nothing when no scene is live', () => {
    const preview = createPatchPreview(() => null);
    expect(preview.isAvailable()).toBe(true);
    expect(preview.show(insertCompletion())).toBe(false);
    expect(preview.shown).toBeNull();
  });
});

describe('componentPatchFor', () => {
  it('takes every component the attributes land in, whole, from the candidate node', () => {
    const candidate = node(
      'a',
      'rect',
      'f1',
      { x: 4, y: 5, w: 100, h: 80 },
      { radius: 12, opacity: 0.5 },
    );
    const patch = componentPatchFor(candidate, ['radius', 'x']);
    expect(Object.keys(patch).sort()).toEqual(['cornerRadius', 'transform']);
    expect(patch.cornerRadius?.cornerRadius).toEqual(uniformValue(12));
    expect(patch.transform).toMatchObject({
      x: 4,
      y: 5,
      width: 100,
      height: 80,
    });
  });

  it('ignores the name and unknown attributes', () => {
    expect(
      componentPatchFor(node('a', 'rect', null, { x: 0, y: 0, w: 1, h: 1 }), [
        'name',
        'bogus',
      ]),
    ).toEqual({});
  });

  it('removes an optional component when its last attribute is unset', () => {
    const { graph, local } = scene();
    graph.updateComponent('a', 'layoutChild', { participation: 'absolute' });
    const candidate = node('a', 'rect', 'f1', { x: 0, y: 0, w: 100, h: 80 });
    const patch = componentPatchFor(candidate, ['absolute']);
    expect(Object.hasOwn(patch, 'layoutChild')).toBe(true);
    expect(patch.layoutChild).toBeUndefined();
    local.forOwner('test').overrideNode('a', patch);
    expect(local.getEffectiveNode('a')?.components.layoutChild).toBeUndefined();
  });
});
