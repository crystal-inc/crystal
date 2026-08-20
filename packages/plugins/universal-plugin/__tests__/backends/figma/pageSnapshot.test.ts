import { describe, expect, it } from 'vitest';
import { createFigmaBackend } from '../../../src/backends/figma';
import { createUniversal } from '../../../src/frontends/universal/universal';
import { Unavailable } from '../../../src/errors';
import { nodeId } from '../../../src/ir/operation';
import { fakeBackend } from '../../_fakeBackend';
import { createFakeFigma } from '../../../src/testing/fakeFigma';

describe('figma page snapshot', () => {
  it('reads the page by identity and placement', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.x = 12;
    rect.y = 34;
    rect.name = 'Hero';
    const ellipse = makeNode('ELLIPSE');
    page.appendChild(rect);
    page.appendChild(ellipse);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.pageId).toBe('page');
    expect(snapshot.name).toBe('Page 1');
    expect(snapshot.dropped).toEqual([]);
    expect(snapshot.nodes).toEqual([
      expect.objectContaining({ id: rect.id, kind: 'rect', name: 'Hero', x: 12, y: 34, parentId: null, index: 0 }),
      expect.objectContaining({ id: ellipse.id, kind: 'ellipse', parentId: null, index: 1 }),
    ]);
  });

  it('keeps page order, back-to-front', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const bottom = makeNode('RECTANGLE');
    const top = makeNode('RECTANGLE');
    page.appendChild(bottom);
    page.appendChild(top);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => node.id)).toEqual([bottom.id, top.id]);
  });

  it('reads the whole tree, parents before children', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    const child = makeNode('RECTANGLE');
    const grandchild = makeNode('ELLIPSE');
    page.appendChild(frame);
    frame.appendChild!(child);
    child.children = [grandchild];
    grandchild.parent = child;

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => [node.id, node.parentId, node.index])).toEqual([
      [frame.id, null, 0],
      [child.id, frame.id, 0],
      [grandchild.id, child.id, 0],
    ]);
    expect(snapshot.nodes[0]?.childrenIds).toEqual([child.id]);
  });

  it('carries the values a page read is FOR — fills, strokes, corner, effects, blend, text', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.fills = [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }] as never;
    rect.strokes = [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 }, opacity: 1 }] as never;
    rect.strokeWeight = 3;
    rect.cornerRadius = 8;
    rect.blendMode = 'MULTIPLY';
    const text = makeNode('TEXT');
    text.characters = 'Hello';
    page.appendChild(rect);
    page.appendChild(text);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes[0]).toMatchObject({
      cornerRadius: 8,
      blendMode: 'multiply',
      fills: [expect.objectContaining({ type: 'solid' })],
      strokes: [expect.objectContaining({ width: 3, color: '#0000ff' })],
      effects: [],
    });
    expect(snapshot.nodes[1]).toMatchObject({ kind: 'text', characters: 'Hello' });
    // A rectangle has no characters, and absent means exactly that.
    expect('characters' in snapshot.nodes[0]!).toBe(false);
  });

  it('names an unmappable child instead of throwing the page away', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    const exotic = makeNode('BOOLEAN_OPERATION');
    exotic.name = 'Cutout';
    page.appendChild(rect);
    page.appendChild(exotic);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => node.id)).toEqual([rect.id]);
    expect(snapshot.dropped).toEqual([
      {
        id: exotic.id,
        hostKind: 'BOOLEAN_OPERATION',
        name: 'Cutout',
        reason: 'UnsupportedNodeKind',
        detail: expect.stringContaining('BOOLEAN_OPERATION'),
      },
    ]);
  });

  it('carries a node whose blend mode has no neutral reading, WITHOUT it, and names it', async () => {
    // `LINEAR_BURN` genuinely has no neutral equivalent: it is outside the 16 CSS
    // modes the neutral vocabulary carries, and no other mode means what it means.
    // So the value is refused, as it should be. Dropping the whole frame for it
    // took everything inside the frame with it, which is the defect this pins.
    //
    // This case used `PASS_THROUGH` until CRY-168, and the change is the point:
    // PASS_THROUGH is figma's DEFAULT on every frame and group, and refusing it
    // made sync stricter than the `.fig` importer on the same data — the importer
    // has always read it as `normal`. It now reads as `normal` on both paths, so
    // a value that IS still refused is needed to exercise this path.
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    frame.name = 'Frame 1';
    frame.blendMode = 'LINEAR_BURN' as never;
    const rect = makeNode('RECTANGLE');
    rect.name = 'Rectangle 1';
    page.appendChild(frame);
    frame.appendChild!(rect);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    // The frame crosses, and its child crosses with it.
    expect(snapshot.dropped).toEqual([]);
    expect(snapshot.nodes.map((node) => [node.name, node.parentId])).toEqual([
      ['Frame 1', null],
      ['Rectangle 1', frame.id],
    ]);
    // Absent, never approximated to `normal`.
    expect('blendMode' in snapshot.nodes[0]!).toBe(false);
    // And NAMED, so absence cannot be read as "this frame blends normally".
    expect(snapshot.nodes[0]!.unreadable).toEqual([
      { property: 'blendMode', detail: expect.stringContaining('LINEAR_BURN') },
    ]);
    // A node with nothing refused says so by carrying no list at all.
    expect(snapshot.nodes[1]!.unreadable).toBeUndefined();
  });

  it("reads figma's default container blend mode rather than refusing it", async () => {
    // The CRY-168 resolution, pinned where it bites: `PASS_THROUGH` is on every
    // frame and group of every real document, so refusing it reported `0 in sync`
    // on a page holding one frame and one rectangle. It reads as `normal`, which
    // is what the `.fig` importer has always done with it, and nothing is named as
    // unreadable — sync must not be stricter than import on the same data.
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    frame.name = 'Frame 1';
    frame.blendMode = 'PASS_THROUGH' as never;
    page.appendChild(frame);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.dropped).toEqual([]);
    expect(snapshot.nodes[0]!.blendMode).toBe('normal');
    expect(snapshot.nodes[0]!.unreadable).toBeUndefined();
  });

  it('degrades any refused property to absent, not only a blend mode', async () => {
    // The defect was never about blend modes: every per-property converter the
    // page read runs — paints, strokes, effects, corner radius — can refuse a
    // value, and each one used to take its node down.
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.name = 'Sweep';
    // figma reads back SOLID / GRADIENT_LINEAR / IMAGE; an angular gradient has
    // no neutral paint, so the paint set is refused.
    rect.fills = [{ type: 'GRADIENT_ANGULAR' }] as never;
    rect.blendMode = 'LINEAR_DODGE' as never;
    page.appendChild(rect);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.dropped).toEqual([]);
    expect(snapshot.nodes.map((node) => node.name)).toEqual(['Sweep']);
    expect('fills' in snapshot.nodes[0]!).toBe(false);
    expect('blendMode' in snapshot.nodes[0]!).toBe(false);
    // Both refusals, each named, on the one node that carried them.
    expect(snapshot.nodes[0]!.unreadable?.map((entry) => entry.property)).toEqual(['fills', 'blendMode']);
  });

  it('still drops a node it genuinely cannot read', async () => {
    // The node-level catch is not gone. A TYPED capability refusal is a fact
    // about ONE VALUE; anything else means the read of the NODE failed, and a
    // node read half-way is not a node — carrying it would describe a document
    // that does not exist.
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.name = 'Broken';
    Object.defineProperty(rect, 'effects', {
      get: () => {
        throw new TypeError('figma lost this node');
      },
    });
    page.appendChild(rect);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.dropped).toEqual([
      {
        id: rect.id,
        hostKind: 'RECTANGLE',
        name: 'Broken',
        reason: 'UnreadableProperty',
        detail: expect.stringContaining('figma lost this node'),
      },
    ]);
  });

  it('takes a dropped container’s subtree with it, and names it', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const exotic = makeNode('BOOLEAN_OPERATION');
    const inside = makeNode('RECTANGLE');
    exotic.children = [inside];
    inside.parent = exotic;
    page.appendChild(exotic);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    // The child cannot be CARRIED — reporting it parented to a node the caller
    // never received would describe a document that does not exist — but it is
    // still named, or the caller never learns it lost it.
    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.dropped.map((node) => [node.id, node.reason])).toEqual([
      [exotic.id, 'UnsupportedNodeKind'],
      [inside.id, 'UnsupportedAncestor'],
    ]);
  });

  it('reads an empty page as an empty page', async () => {
    const { figma } = createFakeFigma();
    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.dropped).toEqual([]);
  });
});

describe('universal.readPage', () => {
  it('hands the neutral page snapshot to a reading plugin', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    page.appendChild(rect);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readPage()).resolves.toMatchObject({ pageId: 'page', nodes: [{ id: rect.id }] });
  });

  it('refuses with a typed Unavailable on a backend that cannot read a page', async () => {
    const { backend } = fakeBackend();
    const universal = createUniversal(backend);

    await expect(universal.readPage()).rejects.toBeInstanceOf(Unavailable);
  });

  it('refuses a page id that names nothing, rather than reading whatever is open', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readPage('no-such-page')).rejects.toBeInstanceOf(Unavailable);
  });
});

describe('universal.readNodes', () => {
  it('reads only the nodes it was asked for, in the order it asked', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const first = makeNode('RECTANGLE');
    first.x = 10;
    const second = makeNode('RECTANGLE');
    second.x = 20;
    page.appendChild(first);
    page.appendChild(second);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readNodes([nodeId(second.id), nodeId(first.id)])).resolves.toMatchObject({
      nodes: [
        { id: second.id, x: 20, index: 1 },
        { id: first.id, x: 10, index: 0 },
      ],
    });
  });

  it('leaves a node that is no longer there out, rather than failing the read', async () => {
    // A change event can name a node that has since been deleted, and "it is
    // gone" is a perfectly good answer to an id list.
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    page.appendChild(rect);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readNodes([nodeId(rect.id), nodeId('never-existed')])).resolves.toMatchObject({
      nodes: [{ id: rect.id }],
      dropped: [],
    });
  });

  it('reads nothing for an empty id list', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readNodes([])).resolves.toEqual({ nodes: [], dropped: [] });
  });

  it('refuses on a backend that cannot read a page, because it is the same read', async () => {
    const { backend } = fakeBackend();
    const universal = createUniversal(backend);

    await expect(universal.readNodes([nodeId('a')])).rejects.toBeInstanceOf(Unavailable);
  });
});

describe('edit reports the real ids of what it created', () => {
  it('names each created node against the ref the closure was handed', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    let created: ReadonlyMap<string, string> | undefined;
    const refs = await universal.edit(
      'two shapes',
      { onCreated: (map) => { created = map as ReadonlyMap<string, string>; } },
      (tx) => [tx.createRectangle({ x: 1 }).ref, tx.createEllipse({ x: 2 }).ref],
    );

    // A `ref` is a promise about a node that does not exist yet. Only after the
    // commit lands does the host have a name for it, and a caller that has to
    // tell someone else about the node needs THAT name.
    expect(created?.size).toBe(2);
    for (const ref of refs) {
      const real = created?.get(ref);
      expect(real).toBeTypeOf('string');
      expect(real).not.toBe(ref);
      await expect(universal.readNodes([nodeId(real!)])).resolves.toMatchObject({ nodes: [{ id: real }] });
    }
  });

  it('says nothing when a commit rolled back, because nothing was created', async () => {
    const { figma } = createFakeFigma();
    const universal = createUniversal(createFigmaBackend(figma));

    let called = false;
    await expect(
      universal.edit('bad blend', { onCreated: () => { called = true; } }, (tx) => {
        tx.createRectangle({ blendMode: 'not-a-mode' } as never);
      }),
    ).rejects.toBeInstanceOf(Unavailable);

    expect(called).toBe(false);
  });
});

describe('reading a page the user is not looking at', () => {
  it('reads the page it was NAMED, not whatever is open', async () => {
    // A tool watching one page while the user works on another has to keep
    // reading the page it paired with. Following the user instead would
    // silently start describing a different document.
    const { figma, page, makePage, makeNode } = createFakeFigma();
    const onScreen = makeNode('RECTANGLE');
    onScreen.name = 'Visible';
    page.appendChild(onScreen);

    const elsewhere = makePage('page-2', 'Page 2');
    const offScreen = makeNode('ELLIPSE');
    offScreen.name = 'Elsewhere';
    elsewhere.appendChild(offScreen);

    const universal = createUniversal(createFigmaBackend(figma));

    await expect(universal.readPage('page-2')).resolves.toMatchObject({
      pageId: 'page-2',
      name: 'Page 2',
      nodes: [{ name: 'Elsewhere' }],
    });
    // And the current page is still readable, unchanged.
    await expect(universal.readPage()).resolves.toMatchObject({ nodes: [{ name: 'Visible' }] });
  });
});

describe('a dropped container names its subtree', () => {
  it('reports every node under an unmappable container rather than losing them', async () => {
    // A real page is full of groups, and a group has no neutral kind. A walk
    // that stopped at the container would silently omit most of the document —
    // the caller would see a smaller page than the user does.
    const { figma, page, makeNode } = createFakeFigma();
    const group = makeNode('GROUP');
    group.name = 'Layers';
    const inside = makeNode('RECTANGLE');
    inside.name = 'Inside';
    const deeper = makeNode('ELLIPSE');
    deeper.name = 'Deeper';
    group.children = [inside];
    inside.children = [deeper];
    page.appendChild(group);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes).toEqual([]);
    expect(snapshot.dropped.map((node) => [node.name, node.reason])).toEqual([
      ['Layers', 'UnsupportedNodeKind'],
      ['Inside', 'UnsupportedAncestor'],
      ['Deeper', 'UnsupportedAncestor'],
    ]);
    expect(snapshot.dropped[1]?.detail).toContain('Layers');
  });
});

describe('the component system, read', () => {
  it('reads a component set, its variants and their coordinates', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const set = makeNode('COMPONENT_SET');
    set.name = 'Button';
    page.appendChild(set);
    const large = makeNode('COMPONENT');
    large.name = 'Size=Large';
    large.variantProperties = { Size: 'Large' };
    const small = makeNode('COMPONENT');
    small.name = 'Size=Small';
    small.variantProperties = { Size: 'Small' };
    set.appendChild!(large);
    set.appendChild!(small);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.dropped).toEqual([]);
    expect(snapshot.nodes.map((node) => [node.kind, node.name])).toEqual([
      ['componentSet', 'Button'],
      ['component', 'Size=Large'],
      ['component', 'Size=Small'],
    ]);
    // The variant values a designer chose, preserved as the axis NAMES they
    // were typed under — not as a host key nobody else can resolve.
    expect(snapshot.nodes[1]?.variantProperties).toEqual({ Size: 'Large' });
    expect(snapshot.nodes[2]?.variantProperties).toEqual({ Size: 'Small' });
    // A plain component carries no coordinates, which is a different fact from
    // carrying empty ones.
    expect(snapshot.nodes[0]?.variantProperties).toBeUndefined();
  });

  it('binds an instance to the component it is of, and reads its typed properties', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const component = makeNode('COMPONENT');
    component.name = 'Button';
    page.appendChild(component);
    const instance = component.createInstance!();
    page.appendChild(instance);
    instance.componentProperties = { 'Label#7:2': { type: 'TEXT', value: 'Save' } };

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();
    const read = snapshot.nodes.find((node) => node.id === instance.id);

    expect(read?.kind).toBe('instance');
    expect(read?.mainComponentId).toBe(component.id);
    // The `#id` suffix is figma's own key and means nothing anywhere else, so
    // what crosses is the name the designer typed.
    expect(read?.componentProperties).toEqual({ Label: { type: 'text', value: 'Save' } });
  });

  it('never descends into an instance, however deep its sublayers go', async () => {
    // The rule the whole feature rests on. An instance's sublayers are its main
    // component's content rendered in place: reading them would report the same
    // design once per instance, and figma does not even raise change events for
    // one updated because its component changed.
    const { figma, page, makeNode } = createFakeFigma();
    const component = makeNode('COMPONENT');
    component.name = 'Card';
    page.appendChild(component);
    const label = makeNode('TEXT');
    label.name = 'Label';
    component.appendChild!(label);

    const instance = component.createInstance!();
    page.appendChild(instance);
    const sublayer = makeNode('TEXT');
    sublayer.name = 'Label';
    instance.children = [sublayer];
    sublayer.parent = instance;
    const deeper = makeNode('RECTANGLE');
    sublayer.children = [deeper];
    deeper.parent = sublayer;

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => node.name)).toEqual(['Card', 'Label', `${component.name} instance`]);
    // Not dropped either — a sublayer is not content this reader lost, it is
    // content that belongs to the component and is already reported there.
    expect(snapshot.dropped).toEqual([]);
    // …and a caller walking `childrenIds` cannot reach one either.
    expect(snapshot.nodes.find((node) => node.id === instance.id)?.childrenIds).toEqual([]);
    expect(snapshot.nodes.find((node) => node.id === component.id)?.childrenIds).toEqual([label.id]);
  });

  it('reports what is INSIDE a component, so editing the component is what travels', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const component = makeNode('COMPONENT');
    page.appendChild(component);
    const inside = makeNode('RECTANGLE');
    component.appendChild!(inside);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.map((node) => [node.kind, node.parentId])).toEqual([
      ['component', null],
      ['rect', component.id],
    ]);
  });
});

describe('an instance reports what it overrides, not what it resolves', () => {
  const withComponent = () => {
    const fake = createFakeFigma();
    const component = fake.makeNode('COMPONENT');
    component.name = 'Button';
    component.componentPropertyDefinitions = {
      'Label#7:2': { type: 'TEXT', defaultValue: 'Save' },
      'Size#7:3': { type: 'VARIANT', defaultValue: 'Large' },
    };
    fake.page.appendChild(component);
    const instance = component.createInstance!();
    fake.page.appendChild(instance);
    return { ...fake, component, instance };
  };

  it('says nothing about a value it merely inherited from its component', async () => {
    // The failure this guards is the whole last acceptance criterion. figma
    // reports the RESOLVED value of every property on every instance, so a
    // reader that passed those on would answer one edit to a component's
    // default with one write per place it is used — turning every inherited
    // value into an explicit override on the way.
    const { figma, instance } = withComponent();
    instance.componentProperties = { 'Label#7:2': { type: 'TEXT', value: 'Save' } };

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();
    const read = snapshot.nodes.find((node) => node.id === instance.id);

    // Reported — so "an instance with nothing overridden" is a fact this
    // reader can state — and empty, because nothing IS overridden.
    expect(read?.componentProperties).toEqual({});
  });

  it('says so the moment the instance actually differs', async () => {
    const { figma, instance } = withComponent();
    instance.componentProperties = { 'Label#7:2': { type: 'TEXT', value: 'Publish' } };

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.find((node) => node.id === instance.id)?.componentProperties).toEqual({
      Label: { type: 'text', value: 'Publish' },
    });
  });

  it('changing the component default does not change what any instance reports', async () => {
    const { figma, component, instance } = withComponent();
    instance.componentProperties = { 'Label#7:2': { type: 'TEXT', value: 'Save' } };

    const before = await createFigmaBackend(figma).getPageSnapshot!();

    // The component's default moves, and figma resolves it onto the instance —
    // which is exactly the fan-out that must not read as news.
    component.componentPropertyDefinitions!['Label#7:2'] = { type: 'TEXT', defaultValue: 'Publish' };
    instance.componentProperties = { 'Label#7:2': { type: 'TEXT', value: 'Publish' } };

    const after = await createFigmaBackend(figma).getPageSnapshot!();

    const at = (read: typeof before) => read.nodes.find((node) => node.id === instance.id)?.componentProperties;
    expect(at(after)).toEqual(at(before));
    expect(at(after)).toEqual({});
  });

  it('reads a variant instance\'s defaults off the SET, where a set keeps them', async () => {
    // A set's variants share one definition list, so a VARIANT's own list is
    // empty — reading defaults there would make every inherited value look like
    // an override, which is the same bug this whole rule exists to prevent.
    const { figma, page, makeNode } = createFakeFigma();
    const set = makeNode('COMPONENT_SET');
    set.componentPropertyDefinitions = { 'Label#7:2': { type: 'TEXT', defaultValue: 'Save' } };
    page.appendChild(set);
    const variant = makeNode('COMPONENT');
    variant.name = 'Size=Large';
    set.appendChild!(variant);

    const instance = variant.createInstance!();
    page.appendChild(instance);
    instance.componentProperties = { 'Label#7:2': { type: 'TEXT', value: 'Save' } };

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.find((node) => node.id === instance.id)?.componentProperties).toEqual({});
  });

  it('never reports which VARIANT an instance is as a property, having said it once already', async () => {
    // The instance names the SPECIFIC variant it is of. Reporting the variant
    // axes again as properties would be two sources for one fact.
    const { figma, instance } = withComponent();
    instance.componentProperties = {
      'Size#7:3': { type: 'VARIANT', value: 'Small' },
      'Label#7:2': { type: 'TEXT', value: 'Publish' },
    };

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.find((node) => node.id === instance.id)?.componentProperties).toEqual({
      Label: { type: 'text', value: 'Publish' },
    });
  });
});

/**
 * The five capabilities the registry has always declared available and no page
 * read carried. Each is read here, so "declared and uncarried" — the third state
 * the fidelity rule has no name for — is no longer a state this reader can be in.
 */
describe('figma page snapshot: the declared-and-uncarried five', () => {
  it('reads a frame\'s clip toggle, and reports nothing on a node that has no such notion', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    frame.clipsContent = true;
    const rect = makeNode('RECTANGLE');
    page.appendChild(frame);
    page.appendChild(rect);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.find((node) => node.id === frame.id)?.clipContent).toBe(true);
    // Absent, not `false`: a rectangle does not clip and does not NOT clip, and
    // reporting `false` would ask the far side to turn clipping off on a node
    // that has no such switch.
    expect(snapshot.nodes.find((node) => node.id === rect.id)).not.toHaveProperty('clipContent');
  });

  it('reads per-axis constraints in the neutral vocabulary', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.constraints = { horizontal: 'STRETCH', vertical: 'SCALE' };
    page.appendChild(rect);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes[0]?.constraints).toEqual({ horizontal: 'stretch', vertical: 'scale' });
  });

  it("names an unreadable constraint against the node instead of dropping the node", async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.constraints = { horizontal: 'ORBIT' as never, vertical: 'MIN' };
    page.appendChild(rect);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    // The node crosses; the one value does not, and says so.
    expect(snapshot.dropped).toEqual([]);
    expect(snapshot.nodes[0]).not.toHaveProperty('constraints');
    expect(snapshot.nodes[0]?.unreadable).toEqual([
      { property: 'constraints', detail: expect.stringContaining('ORBIT') },
    ]);
  });

  it('reads a frame\'s layout grids, and an empty overlay as an empty list', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    frame.layoutGrids = [
      { pattern: 'COLUMNS', alignment: 'STRETCH', gutterSize: 20, count: 12, sectionSize: 60, offset: 16, visible: true, color: { r: 1, g: 0, b: 0, a: 0.1 } },
    ] as never;
    const empty = makeNode('FRAME');
    page.appendChild(frame);
    page.appendChild(empty);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.find((node) => node.id === frame.id)?.layoutGrids).toEqual([
      { pattern: 'columns', alignment: 'stretch', gutter: 20, count: 12, size: 60, margin: 16, visible: true, color: '#ff00001a' },
    ]);
    // EMPTY and not absent: a frame whose grids were all deleted has to be able
    // to say so, or the far side would keep the last overlay it was told about.
    expect(snapshot.nodes.find((node) => node.id === empty.id)?.layoutGrids).toEqual([]);
  });

  it('reads an auto-layout container and the children inside it', async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    frame.layoutMode = 'HORIZONTAL';
    frame.itemSpacing = 8;
    frame.paddingLeft = 4;
    const inside = makeNode('RECTANGLE');
    inside.layoutSizingHorizontal = 'FILL';
    page.appendChild(frame);
    frame.appendChild!(inside);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.find((node) => node.id === frame.id)?.flexLayout).toMatchObject({
      mode: 'horizontal',
      gap: 8,
      paddingLeft: 4,
    });
    expect(snapshot.nodes.find((node) => node.id === inside.id)?.flexChild).toMatchObject({
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
  });

  it("says null for a frame that has no auto layout, and nothing for a child whose parent has none", async () => {
    // `null` is what lets a frame STOP being an auto-layout container: absent
    // would read as "cannot report", and the far side would keep the layout for
    // ever.
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    const inside = makeNode('RECTANGLE');
    page.appendChild(frame);
    frame.appendChild!(inside);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes.find((node) => node.id === frame.id)?.flexLayout).toBeNull();
    expect(snapshot.nodes.find((node) => node.id === inside.id)).not.toHaveProperty('flexChild');
  });

  it("reports no layout of its own on an INSTANCE, whose layout is its component's", async () => {
    const { figma, page, makeNode } = createFakeFigma();
    const component = makeNode('COMPONENT');
    component.layoutMode = 'VERTICAL';
    page.appendChild(component);
    const instance = component.createInstance!();
    instance.layoutMode = 'VERTICAL';
    page.appendChild(instance);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    // Reporting it would carry the component's fact under the instance's name
    // and then refuse to write it back on every pass — figma has no editable
    // auto layout on an instance.
    expect(snapshot.nodes.find((node) => node.id === instance.id)).not.toHaveProperty('flexLayout');
  });

  it("names a container's unreadable auto layout and still carries the frame AND its children", async () => {
    // The mechanism the constraint case above pins, on the value most likely to
    // meet it: figma's GRID auto layout has no neutral reading at all. Dropping
    // the node for it would take the container and everything inside it away
    // over a value nobody asked about — which is the granularity `PASS_THROUGH`
    // forced and every refusal since inherits.
    const { figma, page, makeNode } = createFakeFigma();
    const frame = makeNode('FRAME');
    frame.layoutMode = 'GRID' as never;
    const inside = makeNode('RECTANGLE');
    page.appendChild(frame);
    frame.appendChild!(inside);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.dropped).toEqual([]);
    expect(snapshot.nodes.map((node) => node.id)).toEqual([frame.id, inside.id]);
    const read = snapshot.nodes.find((node) => node.id === frame.id);
    expect(read).not.toHaveProperty('flexLayout');
    expect(read?.unreadable).toEqual([
      { property: 'flexLayout', detail: expect.stringContaining('one-dimensional') },
    ]);
    // The frame's other values crossed untouched.
    expect(read?.clipContent).toBe(false);
  });

  it("carries an image paint's adjustments, crop and tile scale, which is where imageAdjust rides", async () => {
    // `node.imageAdjust` needs no field of its own: figma projects it onto the
    // node's image PAINT, and the neutral ImagePaint already models all four.
    // This pins that it genuinely survives the read.
    const { figma, page, makeNode } = createFakeFigma();
    const rect = makeNode('RECTANGLE');
    rect.fills = [
      {
        type: 'IMAGE',
        imageHash: 'abc',
        scaleMode: 'TILE',
        scalingFactor: 0.5,
        filters: { exposure: 0.25, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 },
      },
    ] as never;
    page.appendChild(rect);

    const snapshot = await createFigmaBackend(figma).getPageSnapshot!();

    expect(snapshot.nodes[0]?.fills?.[0]).toMatchObject({
      type: 'image',
      imageHash: 'abc',
      scaleMode: 'tile',
      tileScale: 0.5,
      adjustments: expect.objectContaining({ exposure: 0.25 }),
    });
  });
});
