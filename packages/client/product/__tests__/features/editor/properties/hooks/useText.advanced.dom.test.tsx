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
  it('updates weights as the selection crosses, leaves, or reverses a bold boundary', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });

    setEditing('t1', 2, 5);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(700);

    act(() => setEditing('t1', 1, 6));
    expect(result.current!.fontWeight).toBe(700);
    // The following space is in the 400 run.
    act(() => setEditing('t1', 1, 7));
    expect(result.current!.fontWeight).toBe(MIXED);
    act(() => setEditing('t1', 7, 12));
    expect(result.current!.fontWeight).toBe(400);
    act(() => setEditing('t1', 1, 12));
    expect(result.current!.fontWeight).toBe(MIXED);
    act(() => setEditing('t1', 6, 1));
    expect(result.current!.fontWeight).toBe(700);
  });

  it('reads one middle run and then detects different sizes across all three runs', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'aaa bbb ccc');
    applyMark(doc, graph, 't1', 'fontSize', 12, { from: 1, to: 4 });
    applyMark(doc, graph, 't1', 'fontSize', 20, { from: 5, to: 8 });
    applyMark(doc, graph, 't1', 'fontSize', 28, { from: 9, to: 12 });

    setEditing('t1', 5, 8);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(20);
    act(() => setEditing('t1', 1, 12));
    expect(result.current!.fontSize).toBe(MIXED);
  });
});

describe('useText — paragraph attrs with range', () => {
  it('reads the selected paragraph and detects mixed alignment across the break', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedTwoParagraphs(doc, graph, 't1', 'alpha', 'beta');
    applyParaAttr(doc, graph, 't1', 'textAlign', 'left', { from: 0, to: 6 });
    applyParaAttr(doc, graph, 't1', 'textAlign', 'right', { from: 7, to: 13 });
    applyParaAttr(doc, graph, 't1', 'paragraphSpacing', 4, { from: 0, to: 6 });
    applyParaAttr(doc, graph, 't1', 'paragraphSpacing', 20, {
      from: 7,
      to: 13,
    });

    setEditing('t1', 8, 11);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.textAlign).toBe('right');
    act(() => setEditing('t1', 3, 10));
    expect(result.current!.textAlign).toBe(MIXED);
    act(() => setEditing('t1', 1, 6));
    expect(result.current!.paragraphSpacing).toBe(4);
  });
});

describe('useText — structural-value marks (lineHeight, letterSpacing)', () => {
  it('reads a uniform line height and flags different unit shapes across runs', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    const px: LineHeightValue = { unit: 'px', value: 28 };
    const relative: LineHeightValue = { unit: 'percent', value: 150 };
    applyMark(doc, graph, 't1', 'lineHeight', px, { from: 1, to: 6 });
    applyMark(doc, graph, 't1', 'lineHeight', relative, { from: 7, to: 12 });

    setEditing('t1', 2, 5);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.lineHeight).toEqual({ unit: 'px', value: 28 });
    act(() => setEditing('t1', 1, 12));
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
  it('tracks mixed font size and weight independently after a mark changes', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');
    applyMark(doc, graph, 't1', 'fontSize', 12, { from: 1, to: 6 });
    applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });
    applyMark(doc, graph, 't1', 'fontSize', 20, { from: 7, to: 12 });

    setEditing('t1', 1, 12);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontSize).toBe(MIXED);
    expect(result.current!.fontWeight).toBe(MIXED);
    await act(async () => applyMark(doc, graph, 't1', 'fontWeight', 700));
    expect(result.current!.fontSize).toBe(MIXED);
    expect(result.current!.fontWeight).toBe(700);
  });
});

describe('useText — reactivity', () => {
  it('updates with a live mark change and widens to the whole document when editing ends', async () => {
    const { doc, graph, wrapper } = await setup();
    graph.addNode({ ...createTestNode('text'), id: 't1' });
    seedOneParagraph(doc, graph, 't1', 'hello world');

    setEditing('t1', 1, 6);
    const { result } = renderHook(
      () => useText(useResolvedNodeTargets(['t1'])),
      { wrapper },
    );
    expect(result.current!.fontWeight).toBe(400);

    await act(async () => {
      applyMark(doc, graph, 't1', 'fontWeight', 700, { from: 1, to: 6 });
    });
    expect(result.current!.fontWeight).toBe(700);

    act(() => setEditing(null));
    expect(result.current!.fontWeight).toBe(MIXED);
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

    act(() => setEditing('t1', 7, 12));
    expect(result.current!.fontWeight).toBe(MIXED);

    await act(async () => {
      applyMark(doc, graph, 't2', 'fontWeight', 400, { from: 5, to: 8 });
      setEditing('t1', 1, 4);
    });
    // The active range would read bold on t2 as well. A panel selecting only
    // t2 must ignore t1's range and report t2's mixed whole-document weight.
    const otherSelection = renderHook(
      () => useText(useResolvedNodeTargets(['t2'])),
      { wrapper },
    );
    expect(otherSelection.result.current!.fontWeight).toBe(MIXED);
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

    act(() => setEditing('t1', 1, 6));
    expect(result.current!.fontWeight).toBe(700);
    act(() => setEditing('t1', 7, 12));
    expect(result.current!.fontWeight).toBe(400);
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
