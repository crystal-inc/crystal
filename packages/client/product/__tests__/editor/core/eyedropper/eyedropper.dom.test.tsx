import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  createNode,
  buildTextDocFragment,
  readTextRangeColor,
  textFragmentToPmJson,
  textSchema,
} from '@repo/engine/nodes';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';
import { setActiveTextLayoutSource } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { EyedropperSession } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../../_test-utils';
import { getClientHost } from '@/platform';
import { setToken } from '@/features/editor/core/operations/values/authoring';
import { addTestSet } from '../../../_tokenTestUtils';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { publishCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import {
  EditorColorPickerPopover,
  RGBA_COLOR_PICKER,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';

function seed(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  useActivePageStore.getState().setActivePageId(page.id);
  for (const id of ['a', 'b']) {
    page.sceneGraph.addNode({
      ...createNode('rect', {
        fills: {
          fills: [
            {
              paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.4 } },
              opacity: 0.6,
              visible: true,
            },
          ],
        },
      }),
      id,
    });
  }
  useSelectionStore
    .getState()
    .setSelection([nodeSceneTarget('a'), nodeSceneTarget('b')]);
}

function publishSampler() {
  let session!: EyedropperSession;
  const cancel = vi.fn(() => session?.onCancel());
  const start = vi.fn((next: EyedropperSession) => {
    session = next;
    return cancel;
  });
  publishCurrentCanvasEngine({
    id: 'test-sampling',
    beginReset: async () => {},
    endReset: () => {},
    resync: () => {},
    settleApplied: async () => true,
    eyedropper: { start, cancel },
  });
  return { start, cancel, sample: () => session };
}

function ShortcutHost() {
  useToolShortcuts();
  return <input aria-label='Text field' />;
}

afterEach(() => {
  cleanup();
  setActiveTextLayoutSource(null);
  publishCurrentCanvasEngine(null);
  setCurrentDoc(null);
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  useActivePageStore.getState().setActivePageId(null);
});

describe('editor eyedropper', () => {
  it('I edits selected fills together without changing selection and undo restores both', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: seed,
    });
    const sampler = publishSampler();
    const selection = useSelectionStore.getState().selection;
    const before = doc.undo.undoStackLength;
    await user.keyboard('i');
    expect(sampler.start).toHaveBeenCalledOnce();
    act(() =>
      sampler.sample().onPick(
        { r: 0, g: 1, b: 0, a: 1 },
        {
          color: { r: 0, g: 1, b: 0, a: 1 },
          clientX: 10,
          clientY: 10,
          shiftKey: false,
        },
      ),
    );
    await awaitWorkspaceActionsIdle(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    for (const id of ['a', 'b']) {
      expect(graph.getNode(id)!.components.fills?.fills[0]).toMatchObject({
        paint: { type: 'solid', color: { r: 0, g: 1, b: 0, a: 0.4 } },
        opacity: 0.6,
      });
    }
    expect(useSelectionStore.getState().selection).toBe(selection);
    expect(doc.undo.undoStackLength).toBe(before + 1);
    await doc.undo.undo();
    for (const id of ['a', 'b'])
      expect(graph.getNode(id)!.components.fills?.fills[0]?.paint).toEqual({
        type: 'solid',
        color: { r: 1, g: 0, b: 0, a: 0.4 },
      });
  });

  it('the open property picker gets I first and Escape retains it without writing', async () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    const onChange = vi.fn();
    const onClose = vi.fn();
    const { user } = await renderWithDoc(
      <>
        <ShortcutHost />
        <EditorColorPickerPopover
          anchorElement={anchor}
          paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.2 } }}
          opacity={1}
          capabilities={RGBA_COLOR_PICKER}
          onChange={onChange}
          onClose={onClose}
        />
      </>,
      { setup: seed },
    );
    const sampler = publishSampler();
    await user.keyboard('i');
    expect(sampler.start).toHaveBeenCalledOnce();
    await user.keyboard('{Escape}');
    expect(sampler.cancel).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Color picker' })).toBeTruthy();
    await user.keyboard('i');
    act(() =>
      sampler.sample().onPick(
        { r: 0, g: 0, b: 1, a: 1 },
        {
          color: { r: 0, g: 0, b: 1, a: 1 },
          clientX: 10,
          clientY: 10,
          shiftKey: false,
        },
      ),
    );
    expect(onChange).toHaveBeenCalledWith(
      { type: 'solid', color: { r: 0, g: 0, b: 1, a: 0.2 } },
      1,
    );
  });

  it('selection, page, engine and document changes cancel pending authority', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: seed,
    });
    const sampler = publishSampler();
    const graph = doc.getPages()[0]!.sceneGraph;
    await user.keyboard('i');
    const stale = sampler.sample();
    act(() => useSelectionStore.getState().select(nodeSceneTarget('a')));
    expect(sampler.cancel).toHaveBeenCalledOnce();
    act(() =>
      stale.onPick(
        { r: 0, g: 1, b: 0, a: 1 },
        {
          color: { r: 0, g: 1, b: 0, a: 1 },
          clientX: 10,
          clientY: 10,
          shiftKey: false,
        },
      ),
    );
    await awaitWorkspaceActionsIdle(doc);
    expect(graph.getNode('a')!.components.fills?.fills[0]?.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 0.4 },
    });
    await user.keyboard('i');
    act(() => useActivePageStore.getState().setActivePageId('other-page'));
    expect(sampler.cancel).toHaveBeenCalledTimes(2);
    await user.keyboard('i');
    act(() => publishCurrentCanvasEngine(null));
    expect(sampler.cancel).toHaveBeenCalledTimes(4);
    publishSampler();
    await user.keyboard('i');
    act(() => setCurrentDoc(null));
    expect(graph.getNode('a')!.components.fills?.fills[0]?.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 0.4 },
    });
  });

  it('Shift sampling offers the sampled layer color token to the property picker', async () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    const onSource = vi.fn(() => true);
    const onChange = vi.fn();
    const { user } = await renderWithDoc(
      <EditorColorPickerPopover
        anchorElement={anchor}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }}
        opacity={1}
        capabilities={RGBA_COLOR_PICKER}
        onChange={onChange}
        onSampleSource={onSource}
        onClose={() => {}}
      />,
      {
        setup: (doc) => {
          seed(doc);
          addTestSet(doc.tokenStore, {
            id: 'colors',
            name: 'Colors',
            tokens: {
              'color.blue': {
                name: 'color.blue',
                type: 'color',
                value: { type: 'color', source: '#0000ff' },
              },
            },
          });
          const graph = doc.getPages()[0]!.sceneGraph;
          graph.updateCollectionItem('b', 'fills', 0, {
            referenceId: 'bound-fill',
          });
          graph.updateComponent('b', 'valueSources', {
            sources: { 'fill:bound-fill:paint': { source: '{color.blue}' } },
          });
        },
      },
    );
    const sampler = publishSampler();
    await user.keyboard('i');
    act(() =>
      sampler.sample().onPick(
        { r: 0, g: 0, b: 1, a: 1 },
        {
          color: { r: 0, g: 0, b: 1, a: 1 },
          clientX: 10,
          clientY: 10,
          shiftKey: true,
          sourceTarget: nodeSceneTarget('b'),
        },
      ),
    );
    await waitFor(() =>
      expect(onSource).toHaveBeenCalledWith(
        {
          path: 'color.blue',
          type: 'color',
          source: { source: '{color.blue}' },
        },
        expect.objectContaining({
          paint: expect.objectContaining({ type: 'solid' }),
        }),
      ),
    );
    expect(onChange).not.toHaveBeenCalled();
  });
  it('Shift sampling copies a color source to selected fills and keeps them reactive', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: (doc) => {
        seed(doc);
        addTestSet(doc.tokenStore, {
          id: 'colors',
          name: 'Colors',
          tokens: {
            'color.blue': {
              name: 'color.blue',
              type: 'color',
              value: { type: 'color', source: '#0000ff' },
            },
          },
        });
        const graph = doc.getPages()[0]!.sceneGraph;
        graph.addNode({
          ...createNode('rect', {
            fills: {
              fills: [
                {
                  referenceId: 'source-fill',
                  paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
                  opacity: 1,
                  visible: true,
                },
              ],
            },
            valueSources: {
              sources: { 'fill:source-fill:paint': { source: '{color.blue}' } },
            },
          }),
          id: 'source',
        });
      },
    });
    const sampler = publishSampler();
    const before = doc.undo.undoStackLength;
    await user.keyboard('i');
    act(() =>
      sampler.sample().onPick(
        { r: 0, g: 0, b: 1, a: 1 },
        {
          color: { r: 0, g: 0, b: 1, a: 1 },
          clientX: 10,
          clientY: 10,
          shiftKey: true,
          sourceTarget: nodeSceneTarget('source'),
        },
      ),
    );
    await awaitWorkspaceActionsIdle(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    for (const id of ['a', 'b']) {
      const node = graph.getNode(id)!;
      const fill = node.components.fills!.fills[0]!;
      expect(
        node.components.valueSources?.sources[`fill:${fill.referenceId}:paint`],
      ).toEqual({ source: '{color.blue}' });
      expect(fill.paint).toEqual({
        type: 'solid',
        color: { r: 0, g: 0, b: 1, a: 1 },
      });
    }
    expect(doc.undo.undoStackLength).toBe(before + 1);
    const located = doc.tokenStore.getTokenAtPath('colors', 'color.blue');
    if (located.kind !== 'Found') throw new Error('Missing seeded token');
    await act(async () => {
      const result = await setToken({
        setId: 'colors',
        tokenId: located.tokenId,
        path: 'color.blue',
        token: {
          name: 'color.blue',
          type: 'color',
          value: { type: 'color', source: '#00ff00' },
        },
      });
      expect(result.ok).toBe(true);
    });
    await waitFor(() => {
      for (const id of ['a', 'b'])
        expect(graph.getNode(id)!.components.fills?.fills[0]?.paint).toEqual({
          type: 'solid',
          color: { r: 0, g: 1, b: 0, a: 1 },
        });
    });
  });

  it('offers only canvas sampling even when a native screen sampler is available', async () => {
    const host = getClientHost();
    const previous = host.colorSampler;
    const nativeSample = vi.fn(async () => ({ r: 0, g: 1, b: 0, a: 1 }));
    host.colorSampler = { sample: nativeSample };
    try {
      const anchor = document.createElement('button');
      document.body.append(anchor);
      const onChange = vi.fn();
      const onClose = vi.fn();
      const { user } = await renderWithDoc(
        <EditorColorPickerPopover
          anchorElement={anchor}
          paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.4 } }}
          opacity={0.7}
          capabilities={RGBA_COLOR_PICKER}
          onChange={onChange}
          onClose={onClose}
        />,
        { setup: seed },
      );
      const canvasSample = publishSampler();
      expect(
        screen.queryByRole('button', { name: 'Pick from screen' }),
      ).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Eyedropper' }));
      expect(nativeSample).not.toHaveBeenCalled();
      expect(canvasSample.start).toHaveBeenCalledOnce();
      await user.keyboard('{Escape}');
      expect(canvasSample.cancel).toHaveBeenCalledOnce();
      expect(onChange).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Color picker' })).toBeTruthy();
    } finally {
      host.colorSampler = previous;
    }
  });

  it('global I applies to an imported fill without a persisted item reference', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createTestNode('rect', {
            fills: {
              fills: [
                {
                  paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
                  opacity: 1,
                  visible: true,
                },
              ],
            },
          }),
          id: 'imported',
        });
        useSelectionStore.getState().select(nodeSceneTarget('imported'));
      },
    });
    const sampler = publishSampler();
    await user.keyboard('i');
    act(() =>
      sampler.sample().onPick(
        { r: 0, g: 1, b: 0, a: 1 },
        {
          color: { r: 0, g: 1, b: 0, a: 1 },
          clientX: 10,
          clientY: 10,
          shiftKey: false,
        },
      ),
    );
    await awaitWorkspaceActionsIdle(doc);
    expect(
      doc.getPages()[0]!.sceneGraph.getNode('imported')!.components.fills
        ?.fills[0]?.paint,
    ).toEqual({ type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } });
  });
  it('global I edits authored text colors and shape fills in one undo without losing font marks', async () => {
    const { doc, user } = await renderWithDoc(<ShortcutHost />, {
      setup: (doc) => {
        seed(doc);
        const graph = doc.getPages()[0]!.sceneGraph;
        const node = createTestNode('text', { fills: { fills: [] } });
        node.id = 'text';
        node.components.text!.doc = buildTextDocFragment([
          {
            runs: [
              {
                text: 'red',
                marks: [
                  {
                    type: 'color',
                    attrs: { value: '#ff0000', tokenRef: 'color.red' },
                  },
                  { type: 'fontSize', attrs: { value: 24 } },
                ],
              },
              {
                text: 'blue',
                marks: [
                  { type: 'color', attrs: { value: '#0000ff' } },
                  { type: 'fontSize', attrs: { value: 30 } },
                ],
              },
            ],
          },
        ]);
        graph.addNode(node);
        useSelectionStore
          .getState()
          .setSelection([nodeSceneTarget('a'), nodeSceneTarget('text')]);
      },
    });
    const sampler = publishSampler();
    const before = doc.undo.undoStackLength;
    const graph = doc.getPages()[0]!.sceneGraph;
    const original = textFragmentToPmJson(
      graph.getNode('text')!.components.text!.doc,
    );
    await user.keyboard('i');
    act(() =>
      sampler.sample().onPick(
        { r: 0, g: 1, b: 0, a: 1 },
        {
          color: { r: 0, g: 1, b: 0, a: 1 },
          clientX: 10,
          clientY: 10,
          shiftKey: false,
        },
      ),
    );
    await awaitWorkspaceActionsIdle(doc);
    const pm = textSchema.nodeFromJSON(
      textFragmentToPmJson(graph.getNode('text')!.components.text!.doc),
    );
    const sizes: number[] = [];
    pm.descendants((node) => {
      if (node.isText)
        sizes.push(
          node.marks.find((mark) => mark.type.name === 'fontSize')!.attrs.value,
        );
    });
    expect(sizes).toEqual([24, 30]);
    expect(
      readTextRangeColor(graph.getNode('text')!.components.text!.doc),
    ).toEqual({ r: 0, g: 1, b: 0, a: 1 });
    expect(doc.undo.undoStackLength).toBe(before + 1);
    await doc.undo.undo();
    expect(
      textFragmentToPmJson(graph.getNode('text')!.components.text!.doc),
    ).toEqual(original);
  });

  it('Shift sampling resolves the glyph run token using canonical layout coordinates', async () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    const onSource = vi.fn(() => true);
    const { user } = await renderWithDoc(
      <EditorColorPickerPopover
        anchorElement={anchor}
        paint={{ type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }}
        opacity={1}
        capabilities={RGBA_COLOR_PICKER}
        onChange={vi.fn()}
        onSampleSource={onSource}
        onClose={() => {}}
      />,
      {
        setup: (doc) => {
          seed(doc);
          addTestSet(doc.tokenStore, {
            id: 'colors',
            name: 'Colors',
            tokens: {
              'color.blue': {
                name: 'color.blue',
                type: 'color',
                value: { type: 'color', source: '#0000ff' },
              },
            },
          });
          const node = createTestNode('text', { fills: { fills: [] } });
          node.id = 'text-source';
          node.components.text!.doc = buildTextDocFragment([
            {
              runs: [
                {
                  text: 'red',
                  marks: [{ type: 'color', attrs: { value: '#ff0000' } }],
                },
                {
                  text: 'blue',
                  marks: [
                    {
                      type: 'color',
                      attrs: { value: '#0000ff', tokenRef: 'color.blue' },
                    },
                  ],
                },
              ],
            },
          ]);
          doc.getPages()[0]!.sceneGraph.addNode(node);
        },
      },
    );
    setActiveTextLayoutSource({
      getLayoutSnapshot: (id) => {
        const node = useSceneStore.getState().graph?.getNode(id);
        if (!node?.components.text) return null;
        const layout = layoutTextDoc(node.components.text.doc, {
          boxWidth: 100,
          boxHeight: 100,
          autoResize: 'fixed',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
        });
        for (const line of layout.lines) {
          for (const run of line.runs) {
            run.inlineSize = run.sourceText.length * 10;
            run.glyphAdvances = Array.from(
              { length: run.sourceText.length },
              (_, index) => (index + 1) * 10,
            );
          }
          line.inlineSize = 70;
        }
        return layout;
      },
    });
    const sampler = publishSampler();
    await user.keyboard('i');
    act(() =>
      sampler.sample().onPick(
        { r: 0, g: 0, b: 1, a: 1 },
        {
          color: { r: 0, g: 0, b: 1, a: 1 },
          clientX: 35,
          clientY: 5,
          shiftKey: true,
          sourceTarget: nodeSceneTarget('text-source'),
          sourceLocalPoint: { x: 35, y: 5 },
        },
      ),
    );
    expect(onSource).toHaveBeenCalledWith(
      { path: 'color.blue', type: 'color', source: { source: '{color.blue}' } },
      expect.objectContaining({
        paint: expect.objectContaining({ type: 'solid' }),
      }),
    );
  });
});
