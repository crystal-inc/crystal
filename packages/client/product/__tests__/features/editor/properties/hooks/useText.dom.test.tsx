import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useText } from '@/features/editor/ui/properties/hooks/useText';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { MIXED } from '@/features/editor/core/utils/mixed';
import {
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
  textSchema,
} from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/workspace';
import {
  clearActiveTextEditingContext,
  notifyActiveTextEditingContextChanged,
  setActiveTextEditingContext,
} from '@/features/text-editor/activeContext';

import { createTestNode } from '@repo/engine/testing';

afterEach(() => {
  clearActiveTextEditingContext();
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
});

async function setup(): Promise<{
  doc: WorkspaceDoc;
  graph: SceneGraph;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, graph: page.sceneGraph, wrapper };
}

/**
 * Replace the text node's fragment content with the given inline text inside
 * a single paragraph. Done because `createNode('text')` seeds an empty
 * paragraph (no inline runs) — `applyMarkToYFragment` over an empty doc has
 * no characters to attach the mark to, so we have to put text in first.
 */
function seedText(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  id: string,
  text: string,
) {
  doc.ephemeralLive(() => {
    const node = graph.getNode(id);
    if (!node?.components.text) throw new Error(`no text on ${id}`);
    const docNode = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text(text)),
    ]);
    prosemirrorJSONToYXmlFragment(
      textSchema,
      docNode.toJSON(),
      node.components.text.doc,
    );
  });
}

function setMarkOnAll(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  id: string,
  mark: string,
  value: unknown,
) {
  doc.ephemeralLive(() => {
    const node = graph.getNode(id);
    if (!node?.components.text) throw new Error(`no text on ${id}`);
    applyMarkToYFragment(node.components.text.doc, mark, value);
  });
}

function setParagraphAttrOnAll(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  id: string,
  attr: string,
  value: unknown,
) {
  doc.ephemeralLive(() => {
    const node = graph.getNode(id);
    if (!node?.components.text) throw new Error(`no text on ${id}`);
    applyParagraphAttrToYFragment(node.components.text.doc, attr, value);
  });
}

/**
 * Within-node MIXED — set the mark on just a sub-range so the first half of
 * the seeded text carries the new value while the rest keeps the default.
 * Range positions are picked relative to the seeded "hello world" content;
 * `{ from: 1, to: 4 }` covers "hel" (the first paragraph opens at pos 0, so
 * actual chars start at pos 1).
 */
function makeWithinNodeMixed(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  id: string,
  mark: string,
  value: unknown,
) {
  doc.ephemeralLive(() => {
    const node = graph.getNode(id);
    if (!node?.components.text) throw new Error(`no text on ${id}`);
    applyMarkToYFragment(node.components.text.doc, mark, value, {
      range: { from: 1, to: 4 },
    });
  });
}

describe('useText', () => {
  it('ignores non-text nodes and reads the text defaults and authored marks when selected', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('rect'), id: 'r1' });
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    const { result, rerender } = renderHook(
      ({ ids }) => useText(useResolvedNodeTargets(ids)),
      { wrapper, initialProps: { ids: ['r1'] } },
    );
    expect(result.current).toBeNull();

    rerender({ ids: ['t1'] });
    expect(result.current).toMatchObject({ fontSize: 16, textAlign: 'left' });

    act(() => {
      seedText(doc, graph, 't1', 'hello');
      setMarkOnAll(doc, graph, 't1', 'fontSize', 24);
    });
    rerender({ ids: ['r1', 't1'] });
    expect(result.current!.fontSize).toBe(24);
  });

  it('re-reads live cursor marks when the active ProseMirror context changes', async () => {
    const { graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    const node = graph.getNode('t1');
    if (!node?.components.text) throw new Error('no text on t1');

    const pmDoc = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(),
    ]);
    let editorState = EditorState.create({ schema: textSchema, doc: pmDoc });
    const view = {
      get state() {
        return editorState;
      },
    } as unknown as EditorView;

    useEditingStore.setState({
      nodeId: 't1',
      cursorPos: 1,
      selectionStart: null,
      selectionEnd: null,
    });
    setActiveTextEditingContext({
      nodeId: 't1',
      view,
      fragment: node.components.text.doc,
    });

    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(16);

    act(() => {
      editorState = editorState.apply(
        editorState.tr.setStoredMarks([
          textSchema.marks.fontSize.create({
            value: 30,
            tokenRef: null,
          }),
        ]),
      );
      notifyActiveTextEditingContextChanged();
    });

    expect(result.current!.fontSize).toBe(30);
  });

  it('treats an absent letterSpacing mark as the canonical explicit zero percent', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedText(doc, graph, 't1', 'ab');
    doc.ephemeralLive(() => {
      const node = graph.getNode('t1');
      if (!node?.components.text) throw new Error('no text on t1');
      applyMarkToYFragment(
        node.components.text.doc,
        'letterSpacing',
        { unit: 'percent', value: 0 },
        { range: { from: 2, to: 3 } },
      );
    });

    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );

    expect(result.current!.letterSpacing).toEqual({
      unit: 'percent',
      value: 0,
    });
  });

  it('reports fields independently and detects Mixed both across nodes and inside a node', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    graph.addNode({ ...createTestNode('text'), id: 't2' });
    seedText(doc, graph, 't1', 'hello');
    seedText(doc, graph, 't2', 'world');
    setMarkOnAll(doc, graph, 't1', 'fontSize', 24);
    setMarkOnAll(doc, graph, 't2', 'fontSize', 24);
    setParagraphAttrOnAll(doc, graph, 't1', 'textAlign', 'left');
    setParagraphAttrOnAll(doc, graph, 't2', 'textAlign', 'right');
    graph.updateComponent('t1', 'text', { autoResize: 'auto-width' });
    graph.updateComponent('t2', 'text', { autoResize: 'fixed' });

    const { result, rerender } = renderHook(
      ({ ids }) => useText(useResolvedNodeTargets(ids)),
      { wrapper, initialProps: { ids: ['t1', 't2'] } },
    );
    expect(result.current!.fontSize).toBe(24);
    expect(result.current!.textAlign).toBe(MIXED);
    expect(result.current!.autoResize).toBe(MIXED);

    act(() => setMarkOnAll(doc, graph, 't1', 'fontSize', 16));
    expect(result.current!.fontSize).toBe(MIXED);

    act(() => setMarkOnAll(doc, graph, 't2', 'fontSize', 16));
    expect(result.current!.fontSize).toBe(16);
    act(() => makeWithinNodeMixed(doc, graph, 't2', 'fontSize', 24));
    expect(result.current!.fontSize).toBe(MIXED);
    rerender({ ids: ['t2'] });
    expect(result.current!.fontSize).toBe(MIXED);
  });

  describe('PM-selection-scoped reads (active editing)', () => {
    it('non-empty PM selection narrows the read to the selected range', async () => {
      const { doc, graph, wrapper } = await setup();
      graph.addNode({ ...createTestNode('text'), id: 't1' });
      seedText(doc, graph, 't1', 'hello world');
      // Bold (fontWeight 700) just "hello" (positions 1..6 in doc with one paragraph wrapper).
      doc.ephemeralLive(() => {
        const node = graph.getNode('t1');
        applyMarkToYFragment(node!.components.text!.doc, 'fontWeight', 700, {
          range: { from: 1, to: 6 },
        });
      });

      // No active editing — whole-doc reduction sees both 700 ("hello") and 400 ("world") → MIXED.
      useEditingStore.setState({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      });
      const { result, rerender } = renderHook(
        () => useText(useResolvedNodeTargets(['t1'])),
        { wrapper },
      );
      expect(result.current!.fontWeight).toBe(MIXED);

      // Active editing with PM selection over just "hello" — read narrows, MIXED → 700.
      useEditingStore.setState({
        nodeId: 't1',
        cursorPos: 6,
        selectionStart: 1,
        selectionEnd: 6,
      });
      rerender();
      expect(result.current!.fontWeight).toBe(700);

      // Move selection over just "world" — should read 400.
      useEditingStore.setState({
        nodeId: 't1',
        cursorPos: 12,
        selectionStart: 7,
        selectionEnd: 12,
      });
      rerender();
      expect(result.current!.fontWeight).toBe(400);

      // Selection spanning the boundary — MIXED again.
      useEditingStore.setState({
        nodeId: 't1',
        cursorPos: 9,
        selectionStart: 3,
        selectionEnd: 9,
      });
      rerender();
      expect(result.current!.fontWeight).toBe(MIXED);

      // A collapsed selection reads the caret's run rather than the whole document.
      act(() =>
        useEditingStore.setState({
          nodeId: 't1',
          cursorPos: 3,
          selectionStart: 3,
          selectionEnd: 3,
        }),
      );
      expect(result.current!.fontWeight).toBe(700);
      act(() =>
        useEditingStore.setState({
          nodeId: 't1',
          cursorPos: 9,
          selectionStart: 9,
          selectionEnd: 9,
        }),
      );
      expect(result.current!.fontWeight).toBe(400);
    });

    it('editing a different node than the panel selection is ignored', async () => {
      const { doc, graph, wrapper } = await setup();
      graph.addNode({ ...createTestNode('text'), id: 't1' });
      graph.addNode({ ...createTestNode('text'), id: 't2' });
      seedText(doc, graph, 't1', 'hello world');
      doc.ephemeralLive(() => {
        const node = graph.getNode('t1');
        applyMarkToYFragment(node!.components.text!.doc, 'fontWeight', 700, {
          range: { from: 1, to: 6 },
        });
      });

      // Editing t1 with selection over "hello" — but the panel is selecting t2.
      useEditingStore.setState({
        nodeId: 't1',
        cursorPos: 6,
        selectionStart: 1,
        selectionEnd: 6,
      });
      const { result } = renderHook(
        () => useText(useResolvedNodeTargets(['t2'])),
        { wrapper },
      );
      // t2 is unedited with the default fontWeight 400 (no marks at all in the default doc).
      expect(result.current!.fontWeight).toBe(400);
    });
  });
});
