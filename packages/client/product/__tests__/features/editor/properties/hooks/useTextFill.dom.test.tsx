import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { solidFill, type Fill } from '@repo/paint';
import {
  buildTextDocFragment,
  readTextFillRuns,
  textFragmentToPmJson,
  textSchema,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { bindingTargetKey, readTextFillSource } from '@repo/engine/tokens';
import type { BaseNode } from '@repo/engine/nodes';
import {
  registerLiveTestScene,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useTextFill } from '@/features/editor/ui/properties/hooks/useTextFill';
import {
  clearActiveTextEditingContext,
  notifyActiveTextEditingContextChanged,
  setActiveTextEditingContext,
} from '@/features/text-editor/activeContext';

const RED: Fill = {
  ...solidFill({ r: 1, g: 0, b: 0, a: 1 }),
  referenceId: 'red',
};
const BLUE: Fill = {
  ...solidFill({ r: 0, g: 0, b: 1, a: 1 }),
  referenceId: 'blue',
};
const releases: Array<() => void> = [];
afterEach(() => {
  cleanup();
  clearActiveTextEditingContext();
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
  releases.splice(0).forEach((release) => release());
});

async function setup(mixed = false, configure?: (node: BaseNode) => void) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `text-fill-${crypto.randomUUID()}`,
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);
  setCurrentDoc(doc);
  releases.push(registerLiveTestScene(doc).release);
  const node = createTestNode('text', { fills: { fills: [RED] } });
  node.id = 'text';
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        { text: 'hello', marks: [] },
        {
          text: ' world',
          marks: mixed ? [{ type: 'fills', attrs: { value: [BLUE] } }] : [],
        },
      ],
    },
  ]);
  configure?.(node);
  await doc.atomic('Seed text', () => graph.addNode(node));
  doc.undo.clear();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  const hook = renderHook(() => useTextFill(useResolvedNodeTargets(['text'])), {
    wrapper,
  });
  return { doc, graph, ...hook };
}

describe('useTextFill', () => {
  it('shows Mixed for different run fills and narrows to the selected fragment', async () => {
    const { result } = await setup(true);
    expect(result.current.mixed).toBe(true);
    act(() =>
      useEditingStore.setState({
        nodeId: 'text',
        selectionStart: 1,
        selectionEnd: 6,
      }),
    );
    expect(result.current.mixed).toBe(false);
    expect(result.current.fills).toMatchObject([RED]);
    act(() =>
      useEditingStore.setState({ selectionStart: 6, selectionEnd: 12 }),
    );
    expect(result.current.fills).toMatchObject([BLUE]);
  });

  it('replaces Mixed whole-text fills and restores the original ranges on undo', async () => {
    const { doc, graph, result } = await setup(true);
    await act(async () => result.current.collapseTo(RED.paint, 0.4));
    expect(result.current.mixed).toBe(false);
    expect(result.current.fills).toMatchObject([
      { paint: RED.paint, opacity: 0.4 },
    ]);
    expect(
      readTextFillRuns(graph.getNode('text')!.components.text!.doc, []).every(
        (run) => run.inherited,
      ),
    ).toBe(true);
    await act(async () => doc.undo.undo());
    expect(result.current.mixed).toBe(true);
  });

  it('edits only the selected range and preserves the remaining text', async () => {
    const { graph, result } = await setup();
    act(() =>
      useEditingStore.setState({
        nodeId: 'text',
        selectionStart: 1,
        selectionEnd: 6,
      }),
    );
    await act(async () => result.current.updateFill(0, { paint: BLUE.paint }));
    const node = graph.getNode('text')!;
    const runs = readTextFillRuns(
      node.components.text!.doc,
      node.components.fills!.fills,
    );
    expect(runs[0].fills[0].paint).toEqual(BLUE.paint);
    expect(runs.at(-1)!.fills[0].paint).toEqual(RED.paint);
  });

  it('retains a range opacity source when a whole-text paint edit normalizes equivalent Fill identities', async () => {
    const { doc, graph, result } = await setup(false, (node) => {
      node.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            { text: 'hello', marks: [] },
            {
              text: ' world',
              marks: [
                {
                  type: 'fills',
                  attrs: { value: [{ ...RED, referenceId: 'local-red' }] },
                },
              ],
            },
          ],
        },
      ]);
      node.components.valueSources = {
        sources: {
          [bindingTargetKey({
            kind: 'fill',
            fillKey: 'local-red',
            field: 'opacity',
            range: { from: 6, to: 12 },
          })]: { source: '{world.opacity}' },
        },
      };
    });
    expect(result.current.mixed).toBe(false);
    await act(async () => result.current.updateFill(0, { paint: BLUE.paint }));
    const node = graph.getNode('text')!;
    const fillKey = node.components.fills!.fills[0]!.referenceId!;
    expect(
      readTextFillSource(node, {
        kind: 'fill',
        fillKey,
        itemIndex: 0,
        field: 'opacity',
        range: { from: 6, to: 12 },
      }),
    ).toEqual({ source: '{world.opacity}' });
    expect(
      readTextFillSource(node, {
        kind: 'fill',
        fillKey,
        itemIndex: 0,
        field: 'opacity',
        range: { from: 1, to: 6 },
      }),
    ).toBeUndefined();
    expect(
      readTextFillRuns(
        node.components.text!.doc,
        node.components.fills!.fills,
      ).every(
        (run) =>
          run.fills[0]!.paint.type === 'solid' &&
          run.fills[0]!.paint.color.b === 1,
      ),
    ).toBe(true);
    await act(async () => doc.undo.undo());
    expect(
      Object.values(graph.getNode('text')!.components.valueSources!.sources),
    ).toEqual([{ source: '{world.opacity}' }]);
  });

  it('does not extend a default paint Token onto a previously unbound run when editing whole-text opacity', async () => {
    const { graph, result } = await setup(false, (node) => {
      node.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            { text: 'hello', marks: [] },
            {
              text: ' world',
              marks: [
                {
                  type: 'fills',
                  attrs: { value: [{ ...RED, referenceId: 'local-red' }] },
                },
              ],
            },
          ],
        },
      ]);
      node.components.valueSources = {
        sources: {
          [bindingTargetKey({ kind: 'fill', fillKey: 'red', field: 'paint' })]:
            { source: '{left.paint}' },
        },
      };
    });
    await act(async () => result.current.updateFill(0, { opacity: 0.4 }));
    const node = graph.getNode('text')!;
    expect(
      readTextFillSource(node, {
        kind: 'fill',
        fillKey: 'red',
        itemIndex: 0,
        field: 'paint',
        range: { from: 1, to: 6 },
      }),
    ).toEqual({ source: '{left.paint}' });
    expect(
      readTextFillSource(node, {
        kind: 'fill',
        fillKey: 'red',
        itemIndex: 0,
        field: 'paint',
        range: { from: 6, to: 12 },
      }),
    ).toBeUndefined();
    expect(
      readTextFillRuns(
        node.components.text!.doc,
        node.components.fills!.fills,
      ).map((run) => run.fills[0]!.opacity),
    ).toEqual([0.4, 0.4]);
  });

  it('removes the deleted layer source while retaining a surviving layer source on its original range', async () => {
    const { graph, result } = await setup(false, (node) => {
      node.components.fills = { fills: [RED, BLUE] };
      node.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            { text: 'hello', marks: [] },
            {
              text: ' world',
              marks: [
                {
                  type: 'fills',
                  attrs: {
                    value: [
                      { ...RED, referenceId: 'local-red' },
                      { ...BLUE, referenceId: 'local-blue' },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ]);
      node.components.valueSources = {
        sources: {
          [bindingTargetKey({
            kind: 'fill',
            fillKey: 'local-red',
            field: 'opacity',
            range: { from: 6, to: 12 },
          })]: { source: '{deleted.opacity}' },
          [bindingTargetKey({
            kind: 'fill',
            fillKey: 'local-blue',
            field: 'paint',
            range: { from: 6, to: 12 },
          })]: { source: '{surviving.paint}' },
        },
      };
    });
    await act(async () => result.current.removeFill(0));
    const node = graph.getNode('text')!;
    expect(node.components.fills!.fills).toMatchObject([BLUE]);
    expect(Object.values(node.components.valueSources!.sources)).toEqual([
      { source: '{surviving.paint}' },
    ]);
    expect(
      readTextFillSource(node, {
        kind: 'fill',
        fillKey: 'blue',
        itemIndex: 0,
        field: 'paint',
        range: { from: 6, to: 12 },
      }),
    ).toEqual({ source: '{surviving.paint}' });
    expect(
      readTextFillSource(node, {
        kind: 'fill',
        fillKey: 'blue',
        itemIndex: 0,
        field: 'paint',
        range: { from: 1, to: 6 },
      }),
    ).toBeUndefined();
  });

  it('preserves full paint lists and explicit transparency', async () => {
    const { result } = await setup();
    const image: Fill['paint'] = {
      type: 'image',
      imageHash: 'asset-hash',
      scaleMode: 'fill',
    };
    await act(async () => result.current.addFill());
    await act(async () => result.current.updateFill(1, { paint: image }));
    expect(result.current.fills).toHaveLength(2);
    expect(result.current.fills[1].paint).toEqual(image);
    await act(async () => result.current.clearAll());
    expect(result.current.fills).toEqual([]);
    expect(result.current.mixed).toBe(false);
  });

  it('changes stored Fill at a caret without recoloring existing characters', async () => {
    const { graph, result } = await setup();
    const fragment = graph.getNode('text')!.components.text!.doc;
    const pm = textSchema.nodeFromJSON(textFragmentToPmJson(fragment));
    const state = EditorState.create({
      schema: textSchema,
      doc: pm,
      selection: TextSelection.create(pm, 3),
    });
    const view = new EditorView(document.createElement('div'), {
      state,
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
        notifyActiveTextEditingContextChanged();
      },
    });
    releases.push(() => view.destroy());
    act(() => {
      useEditingStore.setState({
        nodeId: 'text',
        cursorPos: 3,
        selectionStart: null,
        selectionEnd: null,
      });
      setActiveTextEditingContext({ nodeId: 'text', fragment, view });
    });
    await act(async () => result.current.updateFill(0, { paint: BLUE.paint }));
    expect(result.current.fills[0].paint).toEqual(BLUE.paint);
    expect(graph.getNode('text')!.components.fills!.fills[0].paint).toEqual(
      RED.paint,
    );
    act(() => view.dispatch(view.state.tr.insertText('!')));
    let typed: unknown;
    view.state.doc.descendants((node) => {
      if (node.text === '!')
        typed = node.marks.find((mark) => mark.type.name === 'fills')?.attrs
          .value;
    });
    expect(typed).toMatchObject([{ paint: BLUE.paint }]);
  });
});
