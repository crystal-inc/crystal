import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
/**
 * Advanced cases for `useText`: PM-position boundaries, paragraph attrs with
 * range, reactivity to selection moves and mark mutations, multi-paragraph
 * docs, structural-value marks (lineHeight / letterSpacing), and integration
 * between the canonical `applyTextMark` op + the same read path.
 *
 * Each test seeds a deterministic PM doc, mutates it via the engine's
 * `applyMarkToYFragment` / `applyParagraphAttrToYFragment` helpers, sets up
 * the `useEditingStore` state to simulate the active PM editor, and asserts
 * `useText(useResolvedNodeTargets(ids))` returns what the property panel would render.
 *
 * Position arithmetic refresher for the seeded docs used below:
 *
 *   "hello world" in one paragraph → "hello" = [1, 6), space = [6, 7),
 *   "world" = [7, 12). The doc has size 13 (paragraph open + 11 chars + close).
 *
 *   Two paragraphs "alpha" / "beta" → "alpha" = [1, 6), paragraph break = [6, 7),
 *   "beta" = [8, 12). The doc has size 13.
 */

import { describe, expect, it, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc, SceneGraph } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useText } from '@/features/editor/ui/properties/hooks/useText';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { MIXED } from '@/features/editor/core/utils/mixed';
import {
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
  textSchema,
  type LineHeightValue,
  type LetterSpacingValue,
} from '@repo/engine/nodes';
import { applyTextMark } from '@/features/editor/core/operations/text/applyTextMark';
import { createTestNode } from '@repo/engine/testing';

// ─── Setup helpers ──────────────────────────────────────────────────────────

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
  setCurrentDoc(doc); // applyTextMark surface op reads this module-level singleton
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, graph: page.sceneGraph, wrapper };
}

function seedOneParagraph(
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

function seedTwoParagraphs(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  id: string,
  p1: string,
  p2: string,
) {
  doc.ephemeralLive(() => {
    const node = graph.getNode(id);
    if (!node?.components.text) throw new Error(`no text on ${id}`);
    const docNode = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, textSchema.text(p1)),
      textSchema.nodes.paragraph!.create(null, textSchema.text(p2)),
    ]);
    prosemirrorJSONToYXmlFragment(
      textSchema,
      docNode.toJSON(),
      node.components.text.doc,
    );
  });
}

function applyMark(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  id: string,
  mark: string,
  value: unknown,
  range?: { from: number; to: number },
) {
  doc.ephemeralLive(() => {
    const node = graph.getNode(id);
    if (!node?.components.text) throw new Error(`no text on ${id}`);
    applyMarkToYFragment(
      node.components.text.doc,
      mark,
      value,
      range ? { range } : {},
    );
  });
}

function applyParaAttr(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  id: string,
  attr: string,
  value: unknown,
  range?: { from: number; to: number },
) {
  doc.ephemeralLive(() => {
    const node = graph.getNode(id);
    if (!node?.components.text) throw new Error(`no text on ${id}`);
    applyParagraphAttrToYFragment(
      node.components.text.doc,
      attr,
      value,
      range ? { range } : {},
    );
  });
}

function setEditing(
  nodeId: string | null,
  from: number | null = null,
  to: number | null = null,
) {
  useEditingStore.setState({
    nodeId,
    cursorPos: from ?? 0,
    selectionStart: from,
    selectionEnd: to,
  });
}

beforeEach(() => {
  // Each test resets editing state — leftovers from prior cases poison the read path.
  useEditingStore.setState({
    nodeId: null,
    cursorPos: 0,
    selectionStart: null,
    selectionEnd: null,
  });
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('useText — PM-range boundary semantics', () => {
  it('range exactly inside a single bold run reads as bold (700), not MIXED', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 }); // "hello" → bold

    setEditing('t1', 2, 5); // inside "ell"
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);
  });

  it('range at exact run boundary (1..6) visits "hello" only — MIXED never appears', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    setEditing('t1', 1, 6); // exactly "hello"
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);
  });

  it('range crossing the run boundary by one position surfaces MIXED', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    setEditing('t1', 1, 7); // "hello " — includes the space which is in the 400 run
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(MIXED);
  });

  it('range entirely past the bold portion reads as regular (400)', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    setEditing('t1', 7, 12); // "world"
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(400);
  });

  it('reversed selection (selectionStart > selectionEnd) is normalized', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    setEditing('t1', 6, 1); // backwards — should still cover "hello"
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);
  });

  it('three-run doc: range covering only the middle run reads its mark', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'aaa bbb ccc'); // 11 chars, "aaa"=[1,4), " "=[4,5), "bbb"=[5,8), " "=[8,9), "ccc"=[9,12)
    applyMark(doc, graph, 't1', 'fontSize', 12, { from: 1, to: 4 }); // aaa → 12
    applyMark(doc, graph, 't1', 'fontSize', 20, { from: 5, to: 8 }); // bbb → 20
    applyMark(doc, graph, 't1', 'fontSize', 28, { from: 9, to: 12 }); // ccc → 28

    setEditing('t1', 5, 8); // exactly "bbb"
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(20);
  });

  it('three-run doc: range crossing all three runs is MIXED', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'aaa bbb ccc');
    applyMark(doc, graph, 't1', 'fontSize', 12, { from: 1, to: 4 });
    applyMark(doc, graph, 't1', 'fontSize', 20, { from: 5, to: 8 });
    applyMark(doc, graph, 't1', 'fontSize', 28, { from: 9, to: 12 });

    setEditing('t1', 1, 12); // everything
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(MIXED);
  });
});

describe('useText — paragraph attrs with range', () => {
  it("range inside a single paragraph reads only that paragraph's textAlign", async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedTwoParagraphs(doc, graph, 't1', 'alpha', 'beta');
    applyParaAttr(doc, graph, 't1', 'textAlign', 'left', { from: 0, to: 6 }); // first para
    applyParaAttr(doc, graph, 't1', 'textAlign', 'right', { from: 7, to: 13 }); // second para

    setEditing('t1', 8, 11); // inside "beta"
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.textAlign).toBe('right');
  });

  it('range spanning the paragraph break surfaces MIXED for textAlign', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedTwoParagraphs(doc, graph, 't1', 'alpha', 'beta');
    applyParaAttr(doc, graph, 't1', 'textAlign', 'left', { from: 0, to: 6 });
    applyParaAttr(doc, graph, 't1', 'textAlign', 'right', { from: 7, to: 13 });

    setEditing('t1', 3, 10); // alp[ha\nbe]ta — spans the break
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.textAlign).toBe(MIXED);
  });

  it('range within paragraph A while paragraph B has different paragraphSpacing — reads A only', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedTwoParagraphs(doc, graph, 't1', 'alpha', 'beta');
    applyParaAttr(doc, graph, 't1', 'paragraphSpacing', 4, { from: 0, to: 6 });
    applyParaAttr(doc, graph, 't1', 'paragraphSpacing', 20, {
      from: 7,
      to: 13,
    });

    setEditing('t1', 1, 6); // inside alpha
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.paragraphSpacing).toBe(4);
  });
});

describe('useText — structural-value marks (lineHeight, letterSpacing)', () => {
  it('lineHeight: range inside one uniform run reads the structural value', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    const lh: LineHeightValue = { unit: 'px', value: 28 };
    applyMark(doc, graph, 't1', 'lineHeight', lh, { from: 1, to: 6 });

    setEditing('t1', 2, 5);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.lineHeight).toEqual({ unit: 'px', value: 28 });
  });

  it('lineHeight: range covering two different unit shapes is MIXED', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(
      doc,
      graph,
      't1',
      'lineHeight',
      { unit: 'px', value: 20 } as LineHeightValue,
      { from: 1, to: 6 },
    );
    applyMark(
      doc,
      graph,
      't1',
      'lineHeight',
      { unit: 'percent', value: 150 } as LineHeightValue,
      { from: 7, to: 12 },
    );

    setEditing('t1', 1, 12);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.lineHeight).toBe(MIXED);
  });

  it('letterSpacing: structurally-equal values across runs are NOT MIXED', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    // Two separate writes producing identical-by-value objects (different refs).
    // Cover the whole text including the space — otherwise the unmarked space
    // would carry the default `{ px, 0 }` and trip MIXED on a structural-eq.
    const ls1: LetterSpacingValue = { unit: 'px', value: 2 };
    const ls2: LetterSpacingValue = { unit: 'px', value: 2 };
    applyMark(doc, graph, 't1', 'letterSpacing', ls1, { from: 1, to: 7 }); // "hello "
    applyMark(doc, graph, 't1', 'letterSpacing', ls2, { from: 7, to: 12 }); // "world"

    // No editing — whole-doc reduction. Every run carries { px, 2 } — eqLetterSpacing returns true.
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.letterSpacing).toEqual({ unit: 'px', value: 2 });
  });
});

describe('useText — multiple marks within range', () => {
  it('range covers fontSize differences AND fontWeight differences — both fields MIXED', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontSize', 12, { from: 1, to: 6 });
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });
    applyMark(doc, graph, 't1', 'fontSize', 20, { from: 7, to: 12 });
    // fontWeight on "world" stays 400 (default).

    setEditing('t1', 1, 12);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(MIXED);
    expect(result.current!.fontWeight).toBe(MIXED);
  });

  it('range covers fontSize differences but uniform fontWeight — only fontSize MIXED', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontSize', 12, { from: 1, to: 6 });
    applyMark(doc, graph, 't1', 'fontSize', 20, { from: 7, to: 12 });
    applyMark(doc, graph, 't1', 'fontWeight', 700); // whole doc → uniform 700

    setEditing('t1', 1, 12);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(MIXED);
    expect(result.current!.fontWeight).toBe(700);
  });
});

describe('useText — reactivity', () => {
  it('re-renders when the PM selection moves between renders', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    setEditing('t1', 1, 6);
    const { result, rerender } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);

    setEditing('t1', 7, 12);
    rerender();
    expect(result.current!.fontWeight).toBe(400);

    setEditing('t1', 1, 12);
    rerender();
    expect(result.current!.fontWeight).toBe(MIXED);
  });

  it('re-renders when a mark mutation lands while the panel is mounted', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');

    setEditing('t1', 1, 6); // selecting "hello"
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(400); // default

    await act(async () => {
      applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });
    });
    expect(result.current!.fontWeight).toBe(700);
  });

  it('re-renders when editing exits — read widens to the whole doc', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    setEditing('t1', 1, 6); // "hello"
    const { result, rerender } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);

    setEditing(null);
    rerender();
    expect(result.current!.fontWeight).toBe(MIXED); // whole-doc now
  });
});

describe('useText — multi-selection interactions with active editing', () => {
  it('editing one of multiple selected nodes: range scopes that node only, other nodes use whole-doc', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    graph.addNode({ ...createTestNode('text'), id: 't2' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    seedOneParagraph(doc, graph, 't2', 'foo bar');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 }); // t1 "hello" bold
    applyMark(doc, graph, 't2', 'fontWeight', 700); // t2 all bold

    // Editing t1 over "hello" (range scopes t1 to 700). t2 is read whole-doc (uniform 700).
    setEditing('t1', 1, 6);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1', 't2'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700); // common across both reads

    // Move the selection to "world" inside t1 — t1 narrows to 400, t2 still 700 → MIXED.
    setEditing('t1', 7, 12);
    const { result: r2 } = renderHook(
      () => useText(useResolvedNodeTargets(['t1', 't2'])),
      { wrapper },
    );
    expect(r2.current!.fontWeight).toBe(MIXED);
  });

  it('editing a node NOT in the panel ids: range is ignored', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    graph.addNode({ ...createTestNode('text'), id: 't2' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    seedOneParagraph(doc, graph, 't2', 'foo bar');
    applyMark(doc, graph, 't2', 'fontWeight', 700);

    setEditing('t1', 1, 6); // editing t1, but panel shows only t2
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t2'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);
  });
});

describe('useText — applyTextMark op integration', () => {
  it('applyTextMark with range writes ONLY to that range and the read reflects it', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');

    // No editing, no range — whole-doc read.
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(400);

    // Write fontWeight 700 to just "hello".
    await act(async () => {
      const res = await applyTextMark({
        nodeIds: ['t1'],
        markName: 'fontWeight',
        value: 700,
        range: { from: 1, to: 6 },
      });
      expect(res.ok).toBe(true);
    });
    // Without active editing, whole-doc → MIXED (hello=700, world=400).
    await waitFor(() => expect(result.current!.fontWeight).toBe(MIXED));

    // Now narrow the panel by entering edit mode with selection over "hello" → reads 700.
    setEditing('t1', 1, 6);
    const { result: r2 } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(r2.current!.fontWeight).toBe(700);

    // Narrow to "world" — reads 400.
    setEditing('t1', 7, 12);
    const { result: r3 } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(r3.current!.fontWeight).toBe(400);
  });

  it('applyTextMark without range fans out to the whole fragment — read is uniform', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');

    await act(async () => {
      await applyTextMark({
        nodeIds: ['t1'],
        markName: 'fontWeight',
        value: 700,
      });
    });

    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    await waitFor(() => expect(result.current!.fontWeight).toBe(700));
  });

  it('applyTextMark across multiple nodes (no range) → each whole fragment gets the mark', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    graph.addNode({ ...createTestNode('text'), id: 't2' });
    seedOneParagraph(doc, graph, 't1', 'hello');
    seedOneParagraph(doc, graph, 't2', 'world');

    await act(async () => {
      await applyTextMark({
        nodeIds: ['t1', 't2'],
        markName: 'fontSize',
        value: 32,
      });
    });

    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1', 't2'])),
      { wrapper },
    );
    await waitFor(() => expect(result.current!.fontSize).toBe(32));
  });

  it('successive range writes compose — last write wins on the overlap', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');

    await act(async () => {
      await applyTextMark({
        nodeIds: ['t1'],
        markName: 'fontSize',
        value: 20,
        range: { from: 1, to: 12 },
      });
    });
    await act(async () => {
      await applyTextMark({
        nodeIds: ['t1'],
        markName: 'fontSize',
        value: 28,
        range: { from: 7, to: 12 },
      }); // overwrite "world"
    });

    setEditing('t1', 1, 6);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(20);

    setEditing('t1', 7, 12);
    const { result: r2 } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(r2.current!.fontSize).toBe(28);

    setEditing('t1', 1, 12);
    const { result: r3 } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(r3.current!.fontSize).toBe(MIXED);
  });

  it('write-then-read symmetry: input value === post-write read for the same range', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');

    // Simulate the TextInputs flow: user has "hello" selected, clicks 24px in size input.
    setEditing('t1', 1, 6);
    const { result, rerender } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(16); // initial

    await act(async () => {
      await applyTextMark({
        nodeIds: ['t1'],
        markName: 'fontSize',
        value: 24,
        range: { from: 1, to: 6 },
      });
    });
    // After the write, the panel reading the same range should reflect 24.
    await waitFor(() => expect(result.current!.fontSize).toBe(24));

    // Switch the selection to "world" — input now shows the default 16 (untouched).
    setEditing('t1', 7, 12);
    rerender();
    expect(result.current!.fontSize).toBe(16);
  });
});

describe('useText — empty / degenerate cases', () => {
  it('empty selection range (from === to) reads marks at the cursor position', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    // Cursor inside the bold "hello" run → panel reports bold (not MIXED).
    // This is the natural cursor-mode contract: $pos.marks() wins over a
    // whole-doc reduction that would otherwise smear unrelated runs into the
    // result.
    setEditing('t1', 3, 3);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);
  });

  it('editing nodeId with null selectionStart falls back to cursor mode at store cursorPos', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    // No PM range info → cursor mode at the store's `cursorPos` (default 0).
    // Position 0 sits BEFORE the first paragraph's open tag — no enclosing
    // text run, so `$pos.marks()` is empty and the panel reports the default
    // weight 400. This is the natural cursor-mode read; clamping to a
    // mid-paragraph position would be a UI choice, not a hook responsibility.
    setEditing('t1', null, null);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(400);
  });

  it('seeded empty paragraph: range walk over an empty doc returns defaults', async () => {
    const { graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    // Default factory-seeded doc has one empty paragraph (no runs).
    setEditing('t1', 0, 2); // span the whole empty doc
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(16);
    expect(result.current!.fontWeight).toBe(400);
  });
});
