import { textFills, textFillColor } from '@test/_textFills';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  createStandaloneTextFragment,
  textFragmentToPmJson,
  textSchema,
  hydrateTextFragment,
} from '@repo/engine/nodes';
import {
  componentLayerId,
  LocalScene,
  nodeSceneTarget,
} from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { rgbaToHex, type Fill, type Paint, type Stroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { bindingTargetKey, parseTokenId } from '@repo/engine/tokens';
import * as Y from 'yjs';
import { collectSelectionColors } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';
import {
  SelectionColorEditSession,
  bindSelectionColor,
  createSelectionColorWrites,
} from '@/features/editor/core/operations/selection-colors/SelectionColorEditSession';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { remainingSelectionColors } from '@/features/editor/core/operations/selection-colors/remainingSelectionColors';
import { peerUpdate } from '@test/_helpers/peerUpdate';

const red: Paint = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } };
const blue: Paint = { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } };
const green: Paint = { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } };
const fill = (paint: Paint): Fill => ({ paint, opacity: 1, visible: true });
const stroke = (paint: Paint): Stroke => ({
  ...fill(paint),
  weight: uniformValue(2),
  position: 'center',
});
afterEach(() => setCurrentDoc(null));

async function fixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `color-edit-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createTestNode('rect', {
      fills: { fills: [fill(red), fill(blue)] },
      strokes: { strokes: [stroke(red)] },
    }),
    id: 'first',
  });
  graph.addNode({
    ...createTestNode('rect', { fills: { fills: [fill(red)] } }),
    id: 'second',
  });
  const colors = collectSelectionColors({
    pageId: page.id,
    graph,
    components: doc.componentIndex,
    targets: [nodeSceneTarget('first'), nodeSceneTarget('second')],
  });
  const entry = colors.find(
    (color) => color.paint.type === 'solid' && color.paint.color.r === 1,
  )!;
  doc.undo.stopCapturing();
  return { doc, page, graph, entry, localScene: new LocalScene(graph) };
}

describe('SelectionColorEditSession', () => {
  it('subtracts a pinned run after PM merges it with an unchanged adjacent color', async () => {
    const { doc, page, graph, localScene } = await fixture();
    graph.addNode({
      ...createTestNode('text', {
        fills: { fills: [] },
        text: {
          ...createTestNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'red',
                    marks: [
                      {
                        type: 'fills',
                        attrs: {
                          value: textFills('#ff0000ff'),
                          tokenRef: null,
                        },
                      },
                    ],
                  },
                  {
                    type: 'text',
                    text: 'blue',
                    marks: [
                      {
                        type: 'fills',
                        attrs: {
                          value: textFills('#0000ffff'),
                          tokenRef: null,
                        },
                      },
                    ],
                  },
                  {
                    type: 'text',
                    text: 'yellow',
                    marks: [
                      {
                        type: 'fills',
                        attrs: {
                          value: textFills('#ffff00ff'),
                          tokenRef: null,
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      }),
      id: 'residual-text',
    });
    const scope = {
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      targets: [nodeSceneTarget('residual-text')],
    };
    const pinned = collectSelectionColors(scope)[0]!;
    const first = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry: pinned,
      localScene,
    });
    first.preview(blue, 1);
    await first.commit();
    const remainder = remainingSelectionColors({
      scope,
      colors: collectSelectionColors(scope),
      pinned,
    }).find(
      (entry) => entry.paint.type === 'solid' && entry.paint.color.b === 1,
    )!;
    expect(
      remainder.occurrences.map((occurrence) =>
        occurrence.kind === 'text' ? occurrence.displayedRange : null,
      ),
    ).toEqual([{ from: 4, to: 8 }]);
    const second = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry: remainder,
      localScene,
    });
    second.preview(green, 1);
    await second.commit();
    const runColors = new Map<string, unknown>();
    textSchema
      .nodeFromJSON(
        textFragmentToPmJson(
          graph.getNode('residual-text')!.components.text!.doc,
        ),
      )
      .descendants((run) => {
        if (run.isText)
          runColors.set(
            run.text ?? '',
            textFillColor(
              run.marks.map((mark) => ({
                type: mark.type.name,
                attrs: mark.attrs,
              })),
            ),
          );
      });
    expect(runColors.get('red')).toBe('#0000ffff');
    expect(runColors.get('blue')).toBe('#00ff00ff');
  });
  it('preserves a text color token while editing its independent run opacity', async () => {
    const { doc, page, graph, localScene } = await fixture();
    graph.addNode({
      ...createTestNode('text', {
        fills: { fills: [] },
        text: {
          ...createTestNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'red',
                    marks: [
                      {
                        type: 'fills',
                        attrs: { value: textFills('#FF0000'), tokenRef: null },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      }),
      id: 'alpha-text',
    });
    const id = parseTokenId('alpha-color');
    doc.tokenStore.addSet({
      id: 'text-colors',
      name: 'Text colors',
      tokens: {
        [id]: {
          id,
          setId: 'text-colors',
          path: 'brand.alpha',
          name: 'brand.alpha',
          type: 'color',
          value: { type: 'color', source: '#00FF0080' },
        },
      },
    });
    const collect = () =>
      collectSelectionColors({
        pageId: page.id,
        graph,
        components: doc.componentIndex,
        targets: [nodeSceneTarget('alpha-text')],
      });
    await bindSelectionColor({
      doc,
      pageId: page.id,
      entry: collect()[0]!,
      path: 'brand.alpha',
    });
    const entry = collect()[0]!;
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    edit.preview(entry.paint, 0.5);
    await edit.commit();
    const next = collect()[0]!;
    expect(next.boundPath).toBe('brand.alpha');
    expect(next.opacity).toBe(0.5);
    expect(next.paint.type === 'solid' ? next.paint.color.a : null).toBeCloseTo(
      128 / 255,
    );
  });

  it('rejects a deleted pinned paragraph instead of recoloring replacement text', async () => {
    const { doc, page, graph, localScene } = await fixture();
    graph.addNode({
      ...createTestNode('text', {
        fills: { fills: [] },
        text: {
          ...createTestNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'red',
                    marks: [
                      {
                        type: 'fills',
                        attrs: { value: textFills('#FF0000'), tokenRef: null },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      }),
      id: 'deleted-text',
    });
    const entry = collectSelectionColors({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      targets: [nodeSceneTarget('deleted-text')],
    })[0]!;
    const fragment = graph.getNode('deleted-text')!.components.text!.doc;
    fragment.delete(0, fragment.length);
    hydrateTextFragment(fragment, {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'new',
              marks: [
                {
                  type: 'fills',
                  attrs: { value: textFills('#0000FF'), tokenRef: null },
                },
              ],
            },
          ],
        },
      ],
    });
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    expect(() => edit.preview(green, 1)).toThrow('text range was removed');
    edit.cancel();
    expect(
      textFillColor(
        textFragmentToPmJson(fragment).content![0]!.content![0]!.marks,
      ),
    ).toBe('#0000ffff');
  });
  it('preserves occurrence-local gradient stop handles while replacing the matching gradient', async () => {
    const { doc, page, graph, localScene } = await fixture();
    const gradient = (prefix: string): Paint => ({
      type: 'linear-gradient',
      angle: 90,
      stops: [
        {
          id: `${prefix}-start`,
          position: 0,
          color: { r: 1, g: 0, b: 0, a: 1 },
        },
        { id: `${prefix}-end`, position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    });
    graph.replaceCollectionItems('first', 'fills', [fill(gradient('first'))]);
    graph.replaceCollectionItems('second', 'fills', [fill(gradient('second'))]);
    const entry = collectSelectionColors({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      targets: [nodeSceneTarget('first'), nodeSceneTarget('second')],
    }).find((color) => color.paint.type === 'linear-gradient')!;
    if (entry.paint.type !== 'linear-gradient')
      throw new Error('expected gradient');
    const next = {
      ...entry.paint,
      angle: 45,
      stops: entry.paint.stops.map((stop) =>
        stop.position === 0
          ? { ...stop, color: { r: 0, g: 1, b: 0, a: 1 } }
          : stop,
      ),
    };
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    edit.preview(next, 1);
    await edit.commit();
    const first = graph.getNode('first')!.components.fills!.fills[0]!.paint;
    const second = graph.getNode('second')!.components.fills!.fills[0]!.paint;
    expect(
      first.type === 'linear-gradient'
        ? first.stops.map((stop) => stop.id)
        : null,
    ).toEqual(['first-start', 'first-end']);
    expect(
      second.type === 'linear-gradient'
        ? second.stops.map((stop) => stop.id)
        : null,
    ).toEqual(['second-start', 'second-end']);
    expect(
      second.type === 'linear-gradient' ? second.stops[0]?.color.g : null,
    ).toBe(1);
  });
  it('binds a sampled token to corresponding stops in matching gradients as one undo', async () => {
    const { doc, page, graph } = await fixture();
    for (const id of ['first', 'second']) {
      graph.replaceCollectionItems(id, 'fills', [
        fill({
          type: 'linear-gradient',
          angle: 90,
          stops: [
            {
              id: `${id}-start`,
              position: 0,
              color: { r: 1, g: 0, b: 0, a: 1 },
            },
            { id: `${id}-end`, position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        }),
      ]);
    }
    const tokenId = parseTokenId('sampled-green');
    doc.tokenStore.addSet({
      id: 'sampled',
      name: 'Sampled',
      tokens: {
        [tokenId]: {
          id: tokenId,
          setId: 'sampled',
          name: 'brand.green',
          path: 'brand.green',
          type: 'color',
          value: { type: 'color', source: '#00ff00' },
        },
      },
    });
    const entry = collectSelectionColors({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      targets: [nodeSceneTarget('first'), nodeSceneTarget('second')],
    }).find((entry) => entry.paint.type === 'linear-gradient')!;
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    await bindSelectionColor({
      doc,
      pageId: page.id,
      entry,
      path: 'brand.green',
      stopId: 'first-start',
      source: {
        source: '{brand.green}',
        modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
      },
    });
    expect(doc.undo.undoStackLength).toBe(before + 1);
    for (const id of ['first', 'second']) {
      const paint = graph.getNode(id)!.components.fills!.fills[0]!.paint;
      expect(paint.type).toBe('linear-gradient');
      if (paint.type !== 'linear-gradient')
        throw new Error('Expected gradient');
      expect(paint.stops.map((stop) => stop.id)).toEqual([
        `${id}-start`,
        `${id}-end`,
      ]);
      expect(paint.stops[0]!.color).toEqual({ r: 0, g: 1, b: 0, a: 0.5 });
      expect(paint.stops[1]!.color.b).toBe(1);
      expect(
        Object.values(graph.getNode(id)!.components.valueSources!.sources).some(
          (source) =>
            source.source === '{brand.green}' &&
            source.modifier?.type === 'alpha',
        ),
      ).toBe(true);
    }
    doc.undo.undo();
    for (const id of ['first', 'second']) {
      const paint = graph.getNode(id)!.components.fills!.fills[0]!.paint;
      expect(
        paint.type === 'linear-gradient' ? paint.stops[0]!.color.r : null,
      ).toBe(1);
    }
  });
  it('binds a newly created gradient stop after changing a pinned solid row to a gradient', async () => {
    const { doc, page, graph, entry, localScene } = await fixture();
    // The pinned picker edits and binds from the row it opened on.
    const writes = createSelectionColorWrites({ doc, pageId: page.id });
    const gradient: Paint = {
      type: 'linear-gradient',
      angle: 45,
      stops: [
        { id: 'new-start', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { id: 'new-end', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    };
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
      writes,
    });
    edit.preview(gradient, 1);
    await edit.commit();
    const tokenId = parseTokenId('transition-green');
    doc.tokenStore.addSet({
      id: 'transition',
      name: 'Transition',
      tokens: {
        [tokenId]: {
          id: tokenId,
          setId: 'transition',
          name: 'brand.green',
          path: 'brand.green',
          type: 'color',
          value: { type: 'color', source: '#00ff00' },
        },
      },
    });
    await bindSelectionColor({
      doc,
      pageId: page.id,
      entry,
      path: 'brand.green',
      stopId: 'new-start',
      writes,
    });
    const paints = [
      graph.getNode('first')!.components.fills!.fills[0]!.paint,
      graph.getNode('first')!.components.strokes!.strokes[0]!.paint,
      graph.getNode('second')!.components.fills!.fills[0]!.paint,
    ];
    for (const paint of paints) {
      expect(paint.type).toBe('linear-gradient');
      expect(
        paint.type === 'linear-gradient' ? paint.stops[0]!.color.g : null,
      ).toBe(1);
    }
    expect(graph.getNode('first')!.components.fills!.fills[1]!.paint).toEqual(
      blue,
    );
  });
  it('a text-only change has one undo entry and an unchanged bound run remains untouched', async () => {
    const { doc, page, graph, localScene } = await fixture();
    graph.addNode({
      ...createTestNode('text', {
        fills: { fills: [] },
        text: {
          ...createTestNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'red',
                    marks: [
                      {
                        type: 'fills',
                        attrs: { value: textFills('#FF0000'), tokenRef: null },
                      },
                    ],
                  },
                  {
                    type: 'text',
                    text: 'blue',
                    marks: [
                      {
                        type: 'fills',
                        attrs: { value: textFills('#0000FF'), tokenRef: null },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      }),
      id: 'text-only',
    });
    graph.updateComponent('text-only', 'valueSources', {
      sources: {
        [bindingTargetKey({
          kind: 'fill',
          fillKey: 'text-fill',
          field: 'paint',
          range: { from: 1, to: 4 },
        })]: { source: '{brand.red}' },
      },
    });
    const original = textFragmentToPmJson(
      graph.getNode('text-only')!.components.text!.doc,
    );
    const entry = collectSelectionColors({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      targets: [nodeSceneTarget('text-only')],
    }).find((color) => color.boundPath === 'brand.red')!;
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    const unchanged = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    unchanged.preview(red, 1);
    await unchanged.commit();
    expect(
      textFragmentToPmJson(graph.getNode('text-only')!.components.text!.doc),
    ).toEqual(original);
    expect(doc.undo.undoStackLength).toBe(before);
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    edit.preview(green, 1);
    await edit.commit();
    expect(doc.undo.undoStackLength).toBe(before + 1);
    doc.undo.undo();
    expect(
      textFragmentToPmJson(graph.getNode('text-only')!.components.text!.doc),
    ).toEqual(original);
  });

  it('keeps a picker-pinned text run after an insertion between successive edits', async () => {
    const { doc, page, graph, localScene } = await fixture();
    graph.addNode({
      ...createTestNode('text', {
        fills: { fills: [] },
        text: {
          ...createTestNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'red',
                    marks: [
                      {
                        type: 'fills',
                        attrs: { value: textFills('#FF0000'), tokenRef: null },
                      },
                      { type: 'fontSize', attrs: { value: 24 } },
                    ],
                  },
                  {
                    type: 'text',
                    text: 'blue',
                    marks: [
                      {
                        type: 'fills',
                        attrs: { value: textFills('#0000FF'), tokenRef: null },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      }),
      id: 'pinned-text',
    });
    const entry = collectSelectionColors({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      targets: [nodeSceneTarget('pinned-text')],
    }).find(
      (color) => color.paint.type === 'solid' && color.paint.color.r === 1,
    )!;
    // The pinned picker edits again from the row it opened on.
    const writes = createSelectionColorWrites({ doc, pageId: page.id });
    const first = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
      writes,
    });
    first.preview(green, 1);
    await first.commit();
    const paragraph = graph.getNode('pinned-text')!.components.text!.doc.get(0);
    if (!(paragraph instanceof Y.XmlElement))
      throw new Error('expected paragraph');
    const text = paragraph.get(0);
    if (!(text instanceof Y.XmlText)) throw new Error('expected text run');
    text.insert(0, 'new ');
    const second = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
      writes,
    });
    second.preview(blue, 1);
    await second.commit();
    const result = textFragmentToPmJson(
      graph.getNode('pinned-text')!.components.text!.doc,
    );
    const runColors = new Map<string, unknown>();
    textSchema.nodeFromJSON(result).descendants((run) => {
      if (run.isText)
        runColors.set(
          run.text ?? '',
          textFillColor(
            run.marks.map((mark) => ({
              type: mark.type.name,
              attrs: mark.attrs,
            })),
          ),
        );
    });
    expect(runColors.get('red')).toBe('#0000ffff');
    expect(runColors.get('new ')).not.toBe('#0000ffff');
  });
  it('previews exact slots and commits all matching fills and strokes as one undo', async () => {
    const { doc, page, graph, entry, localScene } = await fixture();
    const before = doc.undo.undoStackLength;
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    edit.preview(green, 1);
    expect(graph.getNode('first')?.components.fills?.fills[0]?.paint).toEqual(
      red,
    );
    expect(
      localScene
        .getEffectiveNode('first')
        ?.components.fills?.fills.map((item) => item.paint),
    ).toEqual([green, blue]);
    edit.preview(blue, 1);
    await edit.commit();
    expect(
      graph.getNode('first')?.components.fills?.fills.map((item) => item.paint),
    ).toEqual([blue, blue]);
    expect(
      graph.getNode('first')?.components.strokes?.strokes[0]?.paint,
    ).toEqual(blue);
    expect(graph.getNode('second')?.components.fills?.fills[0]?.paint).toEqual(
      blue,
    );
    expect(doc.undo.undoStackLength).toBe(before + 1);
    expect(localScene.isEmpty()).toBe(true);
    doc.undo.undo();
    expect(
      graph.getNode('first')?.components.fills?.fills.map((item) => item.paint),
    ).toEqual([red, blue]);
    expect(graph.getNode('second')?.components.fills?.fills[0]?.paint).toEqual(
      red,
    );
  });

  it('cancel and returning to the original paint leave no edits or stale previews', async () => {
    const { doc, page, graph, entry, localScene } = await fixture();
    const before = doc.undo.undoStackLength;
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    edit.preview(green, 1);
    edit.preview(red, 1);
    expect(
      localScene.getEffectiveNode('first')?.components.fills?.fills[0]?.paint,
    ).toEqual(red);
    edit.cancel();
    expect(localScene.isEmpty()).toBe(true);
    expect(graph.getNode('first')?.components.fills?.fills[0]?.paint).toEqual(
      red,
    );
    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('follows its slot by identity when a paint is inserted before it, never the new paint', async () => {
    const { doc, page, graph, entry, localScene } = await fixture();
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    graph.insertCollectionItem('first', 'fills', fill(green), 0);
    edit.preview(blue, 1);
    expect(
      localScene
        .getEffectiveNode('first')
        ?.components.fills?.fills.map((item) => item.paint),
    ).toEqual([green, blue, blue]);
    edit.cancel();
    expect(
      graph.getNode('first')?.components.fills?.fills.map((item) => item.paint),
    ).toEqual([green, red, blue]);
    expect(localScene.isEmpty()).toBe(true);
  });

  it('replaces only matching text runs and shape paints in the same undo item', async () => {
    const { doc, page, graph, localScene } = await fixture();
    const fragment = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'red',
              marks: [
                {
                  type: 'fills',
                  attrs: { value: textFills('#FF0000'), tokenRef: null },
                },
                { type: 'fontSize', attrs: { value: 24 } },
              ],
            },
            {
              type: 'text',
              text: 'blue',
              marks: [
                {
                  type: 'fills',
                  attrs: { value: textFills('#0000FF'), tokenRef: null },
                },
              ],
            },
          ],
        },
      ],
    });
    graph.addNode({
      ...createTestNode('text', {
        text: { ...createTestNode('text').components.text!, doc: fragment },
        fills: { fills: [] },
      }),
      id: 'text',
    });
    const original = textFragmentToPmJson(
      graph.getNode('text')!.components.text!.doc,
    );
    const entry = collectSelectionColors({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      targets: [nodeSceneTarget('first'), nodeSceneTarget('text')],
    }).find(
      (color) =>
        color.paint.type === 'solid' &&
        rgbaToHex(color.paint.color) === '#ff0000',
    )!;
    expect(
      entry.occurrences.some((occurrence) => occurrence.kind === 'text'),
    ).toBe(true);
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    edit.preview(green, 1);
    await edit.commit();
    const result = textFragmentToPmJson(
      graph.getNode('text')!.components.text!.doc,
    );
    expect(
      result.content![0]!.content!.map(
        (run: {
          marks?: { type: string; attrs?: Record<string, unknown> }[];
        }) => textFillColor(run.marks),
      ),
    ).toEqual(['#00ff00ff', '#0000ffff']);
    expect(JSON.stringify(result)).toContain('24');
    expect(doc.undo.undoStackLength).toBe(before + 1);
    doc.undo.undo();
    expect(
      textFragmentToPmJson(graph.getNode('text')!.components.text!.doc),
    ).toEqual(original);
    expect(graph.getNode('first')?.components.fills?.fills[0]?.paint).toEqual(
      red,
    );
  });
});

it('binds a sampled token to corresponding text gradient stops without changing their handles', async () => {
  const { doc, page, graph } = await fixture();
  for (const id of ['gradient-text-a', 'gradient-text-b']) {
    const paint: Paint = {
      type: 'linear-gradient',
      angle: 90,
      stops: [
        { id: `${id}-start`, position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { id: `${id}-end`, position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    };
    graph.addNode({
      ...createTestNode('text', {
        fills: { fills: [] },
        text: {
          ...createTestNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'gradient',
                    marks: [
                      {
                        type: 'fills',
                        attrs: {
                          value: [{ ...fill(paint), referenceId: 'text-fill' }],
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      }),
      id,
    });
  }
  const tokenId = parseTokenId('text-gradient-green');
  doc.tokenStore.addSet({
    id: 'text-gradient-colors',
    name: 'Text gradient colors',
    tokens: {
      [tokenId]: {
        id: tokenId,
        setId: 'text-gradient-colors',
        name: 'text.gradient.green',
        path: 'text.gradient.green',
        type: 'color',
        value: { type: 'color', source: '#00ff00' },
      },
    },
  });
  const entry = collectSelectionColors({
    pageId: page.id,
    graph,
    components: doc.componentIndex,
    targets: ['gradient-text-a', 'gradient-text-b'].map(nodeSceneTarget),
  })[0]!;
  expect(entry.occurrences).toHaveLength(2);
  await bindSelectionColor({
    doc,
    pageId: page.id,
    entry,
    path: 'text.gradient.green',
    stopId: 'gradient-text-a-start',
  });
  for (const id of ['gradient-text-a', 'gradient-text-b']) {
    const fills = textFragmentToPmJson(graph.getNode(id)!.components.text!.doc)
      .content![0]!.content![0]!.marks![0]!.attrs!.value as Fill[];
    const paint = fills[0]!.paint;
    if (paint.type !== 'linear-gradient')
      throw new Error('expected text gradient');
    expect(paint.stops.map((stop) => stop.id)).toEqual([
      `${id}-start`,
      `${id}-end`,
    ]);
    expect(paint.stops[0]!.color).toEqual({ r: 0, g: 1, b: 0, a: 1 });
    expect(paint.stops[1]!.color).toEqual({ r: 0, g: 0, b: 1, a: 1 });
  }
});

it('keeps each text occurrence gradient stop handles when replacing one grouped gradient paint', async () => {
  const { doc, page, graph, localScene } = await fixture();
  for (const id of ['gradient-text-a', 'gradient-text-b']) {
    const paint: Paint = {
      type: 'linear-gradient',
      angle: 90,
      stops: [
        { id: `${id}-start`, position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { id: `${id}-end`, position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    };
    graph.addNode({
      ...createTestNode('text', {
        fills: { fills: [] },
        text: {
          ...createTestNode('text').components.text!,
          doc: createStandaloneTextFragment({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: 'gradient',
                    marks: [
                      {
                        type: 'fills',
                        attrs: {
                          value: [{ ...fill(paint), referenceId: 'text-fill' }],
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      }),
      id,
    });
  }
  const entry = collectSelectionColors({
    pageId: page.id,
    graph,
    components: doc.componentIndex,
    targets: ['gradient-text-a', 'gradient-text-b'].map(nodeSceneTarget),
  })[0]!;
  if (entry.paint.type !== 'linear-gradient')
    throw new Error('expected gradient');
  const session = new SelectionColorEditSession({
    doc,
    pageId: page.id,
    entry,
    localScene,
  });
  session.preview({ ...entry.paint, angle: 45 }, 1);
  await session.commit();
  for (const id of ['gradient-text-a', 'gradient-text-b']) {
    const fills = textFragmentToPmJson(graph.getNode(id)!.components.text!.doc)
      .content![0]!.content![0]!.marks![0]!.attrs!.value as Fill[];
    const paint = fills[0]!.paint;
    if (paint.type !== 'linear-gradient')
      throw new Error('expected text gradient');
    expect(paint.angle).toBe(45);
    expect(paint.stops.map((stop) => stop.id)).toEqual([
      `${id}-start`,
      `${id}-end`,
    ]);
  }

});

describe('a row computed before a peer write', () => {
  const fillOf = (
    graph: Awaited<ReturnType<typeof fixture>>['graph'],
    id: string,
  ) => graph.getNode(id)!.components.fills!.fills[0]!;

  it('re-checks its slots when the queued commit runs', async () => {
    const { doc, page, graph, entry, localScene } = await fixture();
    const writes = createSelectionColorWrites({ doc, pageId: page.id });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    // Earlier work holds the document's action queue.
    const busy = doc.atomic('Busy', () => held);
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
      writes,
    });
    edit.preview(red, 0.5);
    const committed = edit.commit();
    const slot = fillOf(graph, 'second').referenceId!;
    graph.updateCollectionItem('second', 'fills', slot, { paint: green });
    release();
    await busy;
    await expect(committed).rejects.toMatchObject({
      message: 'The selection color paint slot has changed',
    });
    expect(fillOf(graph, 'second')).toMatchObject({
      paint: green,
      opacity: 1,
    });
    expect(fillOf(graph, 'first').opacity).toBe(1);
    expect(writes.written(entry.occurrences[0]!)).toBeUndefined();
    writes.dispose();
  });

  it('refuses once and stays quiet for the rest of the gesture', async () => {
    const { doc, page, graph, entry, localScene } = await fixture();
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
    });
    edit.preview(red, 0.9);
    const slot = fillOf(graph, 'second').referenceId!;
    graph.updateCollectionItem('second', 'fills', slot, { paint: green });
    expect(() => edit.preview(red, 0.8)).toThrow(
      'The selection color paint slot has changed',
    );
    expect(() => edit.preview(red, 0.7)).not.toThrow();
    await expect(edit.commit()).resolves.toBeUndefined();
    expect(fillOf(graph, 'second')).toMatchObject({
      paint: green,
      opacity: 1,
    });
    expect(fillOf(graph, 'first').opacity).toBe(1);
  });

  it('edits from the same row after binding it', async () => {
    const { doc, page, graph, entry, localScene } = await fixture();
    const writes = createSelectionColorWrites({ doc, pageId: page.id });
    const tokenId = parseTokenId('own-green');
    doc.tokenStore.addSet({
      id: 'own',
      name: 'Own',
      tokens: {
        [tokenId]: {
          id: tokenId,
          setId: 'own',
          name: 'brand.green',
          path: 'brand.green',
          type: 'color',
          value: { type: 'color', source: '#00ff00' },
        },
      },
    });
    await bindSelectionColor({
      doc,
      pageId: page.id,
      entry,
      path: 'brand.green',
      writes,
    });
    expect(fillOf(graph, 'second').paint).toEqual(green);
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
      writes,
    });
    edit.preview(green, 0.5);
    await edit.commit();
    expect(fillOf(graph, 'second')).toMatchObject({
      paint: green,
      opacity: 0.5,
    });
    writes.dispose();
  });

  it('forgets its own write once another write reaches the slot', async () => {
    const { doc, page, graph, entry, localScene } = await fixture();
    const writes = createSelectionColorWrites({ doc, pageId: page.id });
    const first = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
      writes,
    });
    first.preview(red, 0.5);
    await first.commit();
    const slot = fillOf(graph, 'second').referenceId!;
    // A peer writes something else, then the value this view wrote.
    graph.updateCollectionItem('second', 'fills', slot, { opacity: 0.2 });
    graph.updateCollectionItem('second', 'fills', slot, { opacity: 0.5 });
    const stale = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene,
      writes,
    });
    expect(() => stale.preview(red, 0.7)).toThrow(
      'The selection color paint slot has changed',
    );
    expect(fillOf(graph, 'second').opacity).toBe(0.5);
    writes.dispose();
  });
});

describe("a row read before this document's own recolor", () => {
  const fillOf = (
    graph: Awaited<ReturnType<typeof fixture>>['graph'],
    id: string,
  ) => graph.getNode(id)!.components.fills!.fills[0]!;
  /** The row as a walk read it, with the record observing from then on. */
  async function readRow() {
    const f = await fixture();
    const writes = createSelectionColorWrites({
      doc: f.doc,
      pageId: f.page.id,
    });
    writes.observe()([f.entry]);
    const slot = fillOf(f.graph, 'second').referenceId!;
    const session = () =>
      new SelectionColorEditSession({
        doc: f.doc,
        pageId: f.page.id,
        entry: f.entry,
        localScene: f.localScene,
        writes,
      });
    return { ...f, writes, slot, session };
  }

  it('edits the slot as it now stands, keeping what the row leaves alone', async () => {
    const { doc, graph, writes, slot, session } = await readRow();
    // The user recolors the layer in the Fill section before the row refreshes.
    await doc.atomic('Change fill', () =>
      graph.updateCollectionItem('second', 'fills', slot, { paint: green }),
    );
    const edit = session();
    expect(() => edit.preview(red, 0.5)).not.toThrow();
    await edit.commit();
    expect(fillOf(graph, 'second')).toMatchObject({
      paint: green,
      opacity: 0.5,
    });
    expect(fillOf(graph, 'first')).toMatchObject({ paint: red, opacity: 0.5 });
    // A new colour picked on the row replaces the slot's paint.
    const recolor = session();
    recolor.preview(blue, 0.5);
    await recolor.commit();
    expect(fillOf(graph, 'second')).toMatchObject({
      paint: blue,
      opacity: 0.5,
    });
    writes.dispose();
  });

  it("refuses once a peer's recolor arrives", async () => {
    const { doc, page, graph, writes, slot, session } = await readRow();
    await doc.atomic('Change fill', () =>
      graph.updateCollectionItem('second', 'fills', slot, { paint: green }),
    );
    Y.applyUpdate(
      doc.ydoc,
      await peerUpdate(doc, page.id, (peer) =>
        peer.updateCollectionItem('second', 'fills', slot, { opacity: 0.3 }),
      ),
    );
    expect(() => session().preview(red, 0.5)).toThrow(
      'The selection color paint slot has changed',
    );
    expect(fillOf(graph, 'second')).toMatchObject({
      paint: green,
      opacity: 0.3,
    });
    writes.dispose();
  });

  it('refuses a slot whose paint changed kind', async () => {
    const { doc, graph, writes, slot, session } = await readRow();
    const gradient: Paint = {
      type: 'linear-gradient',
      angle: 0,
      stops: [
        { id: 'a', position: 0, color: { r: 0, g: 1, b: 0, a: 1 } },
        { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    };
    await doc.atomic('Change fill', () =>
      graph.updateCollectionItem('second', 'fills', slot, { paint: gradient }),
    );
    expect(() => session().preview(red, 0.5)).toThrow(
      'The selection color paint slot has changed',
    );
    expect(fillOf(graph, 'second').paint).toEqual(gradient);
    writes.dispose();
  });

  it('counts a derived local write as not the user’s own', async () => {
    const { doc, graph, writes, slot, session } = await readRow();
    // A resolved value rewritten on this client, e.g. after a peer's token edit.
    doc.ephemeralLive(() =>
      graph.updateCollectionItem('second', 'fills', slot, { paint: green }),
    );
    expect(() => session().preview(red, 0.5)).toThrow(
      'The selection color paint slot has changed',
    );
    expect(fillOf(graph, 'second').paint).toEqual(green);
    writes.dispose();
  });

  it('keeps rows read before a pause nothing landed in, as a StrictMode remount', async () => {
    const { doc, graph, writes, slot, session } = await readRow();
    writes.dispose();
    writes.revive();
    await doc.atomic('Change fill', () =>
      graph.updateCollectionItem('second', 'fills', slot, { paint: green }),
    );
    expect(() => session().preview(red, 0.5)).not.toThrow();
    // A pause something did land in leaves the row strict.
    writes.dispose();
    graph.updateCollectionItem('second', 'fills', slot, { paint: blue });
    writes.revive();
    expect(() => session().preview(red, 0.5)).toThrow(
      'The selection color paint slot has changed',
    );
    writes.dispose();
  });

  it('lands only the stop a gesture changes on a gradient the user edited since', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `color-gradient-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const stop = (id: string, position: number, color: Paint) => ({
      id,
      position,
      color: (color as Extract<Paint, { type: 'solid' }>).color,
    });
    const gradient: Paint = {
      type: 'linear-gradient',
      angle: 0,
      stops: [stop('a', 0, red), stop('b', 1, blue)],
    };
    graph.addNode({
      ...createTestNode('rect', { fills: { fills: [fill(gradient)] } }),
      id: 'g',
    });
    const [entry] = collectSelectionColors({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      targets: [nodeSceneTarget('g')],
    });
    const writes = createSelectionColorWrites({ doc, pageId: page.id });
    writes.observe()([entry!]);
    const slot = fillOf(graph, 'g').referenceId!;
    // The user turns the gradient and recolors its end in the Fill section.
    const turned: Paint = {
      type: 'linear-gradient',
      angle: 90,
      stops: [stop('a', 0, red), stop('b', 1, green)],
    };
    await doc.atomic('Change fill', () =>
      graph.updateCollectionItem('g', 'fills', slot, { paint: turned }),
    );
    // The stale row recolors its start.
    const row = entry!.paint as Extract<Paint, { type: 'linear-gradient' }>;
    const edit = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry: entry!,
      localScene: new LocalScene(graph),
      writes,
    });
    edit.preview(
      {
        ...row,
        stops: row.stops.map((s) =>
          s.position === 0 ? { ...s, color: green.color as never } : s,
        ),
      } as Paint,
      entry!.opacity,
    );
    await edit.commit();
    expect(fillOf(graph, 'g').paint).toEqual({
      type: 'linear-gradient',
      angle: 90,
      stops: [stop('a', 0, green), stop('b', 1, green)],
    });
    writes.dispose();
  });

  it("refuses once a peer recolors the layer inside an instance", async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `color-instance-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const layerId = componentLayerId('swatch');
    await doc.atomic('Seed component', () => {
      graph.addNode({
        ...createTestNode('frame', {
          fills: { fills: [] },
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'set',
      });
      graph.addNode(
        {
          ...createTestNode('frame', {
            fills: { fills: [] },
            componentVariant: { coordinates: {} },
          }),
          id: 'variant',
        },
        'set',
      );
      graph.addNode(
        {
          ...createTestNode('rect', {
            componentLayer: { id: layerId },
            fills: { fills: [fill(red)] },
          }),
          id: 'swatch',
        },
        'variant',
      );
      graph.addNode({
        ...createTestNode('frame', {
          fills: { fills: [] },
          instance: { componentSetId: 'set', variantId: 'variant' },
          instanceOverrides: { properties: [] },
        }),
        id: 'instance',
      });
    });
    const read = () =>
      collectSelectionColors({
        pageId: page.id,
        graph,
        components: doc.componentIndex,
        targets: [nodeSceneTarget('instance')],
      }).find((color) => color.paint.type === 'solid')!;
    const entry = read();
    expect(entry.occurrences[0]!.target.kind).toBe('instance-layer');
    const writes = createSelectionColorWrites({ doc, pageId: page.id });
    writes.observe()([entry]);
    Y.applyUpdate(
      doc.ydoc,
      await peerUpdate(doc, page.id, async (peerGraph, peer) => {
        setCurrentDoc(peer);
        const recolor = new SelectionColorEditSession({
          doc: peer,
          pageId: page.id,
          entry: collectSelectionColors({
            pageId: page.id,
            graph: peerGraph,
            components: peer.componentIndex,
            targets: [nodeSceneTarget('instance')],
          }).find((color) => color.paint.type === 'solid')!,
          writes: createSelectionColorWrites({ doc: peer, pageId: page.id }),
        });
        recolor.preview(green, 1);
        await recolor.commit();
        setCurrentDoc(doc);
      }),
    );
    expect(read().paint).toEqual(green);
    const stale = new SelectionColorEditSession({
      doc,
      pageId: page.id,
      entry,
      localScene: new LocalScene(graph),
      writes,
    });
    expect(() => stale.preview(red, 0.5)).toThrow(
      'The selection color paint slot has changed',
    );
    expect(read().paint).toEqual(green);
    writes.dispose();
  });
});
