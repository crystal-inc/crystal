import { describe, it, expect, vi, afterEach } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, textSchema } from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { TextAutoResizeSystem } from '../../src/systems/TextAutoResizeSystem';
import { setActiveTextLayoutSource } from '../../src/render-core/activeTextLayoutSource';

// The active text-layout source is a module-level singleton; clear it after
// every test so a registered read-back source can't leak into the in-thread
// assertions of an unrelated test.
afterEach(() => {
  setActiveTextLayoutSource(null);
});

/**
 * Build a PM JSON doc with a single paragraph containing the given text.
 */
function makeParagraphJSON(text: string) {
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, text ? [textSchema.text(text)] : []),
  ]);
  return docNode.toJSON();
}

/**
 * Build a PM JSON doc with multiple paragraphs.
 */
function makeMultiParagraphJSON(lines: string[]) {
  const docNode = textSchema.nodes.doc!.create(
    null,
    lines.map((line) =>
      textSchema.nodes.paragraph!.create(null, line ? [textSchema.text(line)] : []),
    ),
  );
  return docNode.toJSON();
}

/**
 * Build a PM JSON doc with a single empty paragraph (for empty-doc tests).
 */
function makeEmptyParagraphJSON() {
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, []),
  ]);
  return docNode.toJSON();
}

/**
 * Overwrite the text content in a graph-attached fragment.
 * After g.addNode the node's text.doc is the canonical Y.XmlFragment in
 * the graph's Y.Doc. We clear existing children and rehydrate from JSON.
 */
function writeContent(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  nodeId: string,
  json: object,
) {
  const node = graph.getNode(nodeId);
  if (!node || !('text' in node.components) || !node.components.text) {
    throw new Error('Not a text node: ' + nodeId);
  }
  const frag = node.components.text.doc;
  while (frag.length > 0) frag.delete(0);
  prosemirrorJSONToYXmlFragment(textSchema, json, frag);
}

/**
 * Set the autoResize mode on a text node via the graph component update.
 */
function setAutoResize(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  nodeId: string,
  mode: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both',
) {
  graph.updateComponent(nodeId, 'text', { autoResize: mode });
}

/**
 * Minimal EngineContext stub.
 * commitEphemeral runs its callback immediately so writes land in the graph.
 * commit is mocked but does nothing — its call count proves the system
 * never creates undo entries.
 */
function makeContext(graph: ReturnType<typeof createStandaloneSceneGraph>) {
  const commitEphemeralMock = vi.fn((fn: () => void) => fn());
  const commitMock = vi.fn(() => Promise.resolve());

  const state = {
    getGraph: () => graph,
    updateComponent: (id: string, key: never, partial: never) =>
      graph.updateComponent(id, key, partial),
    commitEphemeral: commitEphemeralMock,
    commit: commitMock,
    getEditingState: () => ({
      nodeId: null as string | null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
  };

  return { state, commitEphemeralMock, commitMock };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TextAutoResizeSystem', () => {
  describe('auto-both — width and height grow with content', () => {
    it('writes measured width and height when content grows beyond initial transform', () => {
      const g = createStandaloneSceneGraph();
      // Default createNode('text') gives autoResize: 'auto-both'
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      // Default is already 'auto-both'; ensure it (in case preset changes)
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // "Hello" at default 16px font is wider than 1px
      expect(after.components.transform.width).toBeGreaterThan(1);
      // Height should be at least one line height. The layout resolves
      // 16px * 1.2 = 19.2, which rounds to 19 when stored in the transform.
      expect(after.components.transform.height).toBeGreaterThanOrEqual(19);
    });

    it('uses commitEphemeral — no undo entry created (commit never called)', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello world'));

      const { state, commitEphemeralMock, commitMock } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      expect(commitEphemeralMock.mock.calls.length).toBeGreaterThan(0);
      expect(commitMock.mock.calls.length).toBe(0);
    });
  });

  describe('auto-height — only height written back', () => {
    it('leaves width unchanged and grows height when content wraps', () => {
      const g = createStandaloneSceneGraph();
      const userWidth = 80;
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: userWidth, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-height');
      // Long text that wraps at 80px
      writeContent(
        g,
        node.id,
        makeParagraphJSON('The quick brown fox jumps over the lazy dog'),
      );

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // Width must remain exactly what the user set
      expect(after.components.transform.width).toBe(userWidth);
      // Height must have grown from the initial 1px
      expect(after.components.transform.height).toBeGreaterThan(1);
    });
  });

  describe('auto-width — single-line label', () => {
    it('grows width but height stays at single-line height', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-width');
      writeContent(g, node.id, makeParagraphJSON('Hello world'));

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // Width should grow to fit the text
      expect(after.components.transform.width).toBeGreaterThan(1);
      // Height should be one line height (fontSize * 1.2 with default 16px font)
      const expectedLineHeight = 16 * 1.2;
      expect(after.components.transform.height).toBeCloseTo(expectedLineHeight, 0);
    });

    it('height stays at one line even with multi-paragraph content (auto-width clips to first line)', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-width');
      writeContent(
        g,
        node.id,
        makeMultiParagraphJSON(['Line one', 'Line two', 'Line three']),
      );

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      const expectedLineHeight = 16 * 1.2;
      expect(after.components.transform.height).toBeCloseTo(expectedLineHeight, 0);
    });
  });

  describe('fixed mode — system skips the node', () => {
    it('does not change transform for nodes with autoResize=fixed', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 200, height: 50 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'fixed');
      writeContent(g, node.id, makeParagraphJSON('Some text'));

      const { state, commitEphemeralMock } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      expect(after.components.transform.width).toBe(200);
      expect(after.components.transform.height).toBe(50);
      expect(commitEphemeralMock.mock.calls.length).toBe(0);
    });
  });

  describe('empty doc — natural lineHeight without min-size floor', () => {
    it('auto-both: empty paragraph lands at width=0 and height=lineHeight', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 0, height: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeEmptyParagraphJSON());

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // No min-size floor: width = layout.inlineSize = 0 for empty content.
      // height = layout.blockSize = lineHeight ≈ 19.2 for one empty paragraph.
      expect(after.components.transform.width).toBe(0);
      expect(after.components.transform.height).toBeGreaterThanOrEqual(19);
    });

    it('auto-height: empty paragraph height is one line height', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-height');
      writeContent(g, node.id, makeEmptyParagraphJSON());

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // Layout produces lineHeight for empty paragraph; auto-height preserves width.
      expect(after.components.transform.width).toBe(100);
      expect(after.components.transform.height).toBeGreaterThanOrEqual(19);
    });
  });

  describe('multi-line growth', () => {
    it('auto-both: height grows with number of paragraphs', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeMultiParagraphJSON(['Line A', 'Line B', 'Line C']));

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // 3 lines at ~19px each (16 * 1.2 = 19.2 rounds to 19 per line).
      // With 3 paragraphs the height must be at least 3 * 19 = 57.
      expect(after.components.transform.height).toBeGreaterThanOrEqual(3 * 19);
    });

    it('auto-height: height grows with wrapped lines at narrow box width', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 60, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-height');
      writeContent(
        g,
        node.id,
        makeParagraphJSON('The quick brown fox jumps over the lazy dog and more text here'),
      );

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // At 60px width, text wraps → height > 1 line (> 19px)
      expect(after.components.transform.height).toBeGreaterThan(19);
    });
  });

  describe('idempotency and gating', () => {
    it('does not call commitEphemeral again on second update after transform is settled', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      const { state, commitEphemeralMock } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);

      // First update: transform written back
      system.update();
      const firstCount = commitEphemeralMock.mock.calls.length;
      expect(firstCount).toBeGreaterThan(0);

      // Second update: graph version unchanged (no external mutations); system
      // detects same version via lastVersion guard and skips.
      system.update();
      expect(commitEphemeralMock.mock.calls.length).toBe(firstCount);
    });

    it('does not touch non-text nodes', () => {
      const g = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100 },
      });
      g.addNode(rect);

      const { state, commitEphemeralMock } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(rect.id)!;
      expect(after.components.transform.width).toBe(100);
      expect(after.components.transform.height).toBe(100);
      expect(commitEphemeralMock.mock.calls.length).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // 9d.2 — read-back extents source (render-core fork) + in-thread fallback
  // ---------------------------------------------------------------------------
  describe('extents read-back source (9d.2)', () => {
    it('auto-both grows from textExtents when the source HITS', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      // Register a source returning distinctive extents the in-thread layout
      // would never produce — proves the box grew from the read-back, not the
      // in-thread measure.
      setActiveTextLayoutSource({
        getLayoutSnapshot: () => null,
        getExtents: (id) => (id === node.id ? { width: 137, height: 41 } : null),
      });

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      expect(after.components.transform.width).toBe(137);
      expect(after.components.transform.height).toBe(41);
    });

    it('the node being EDITED ignores the one-frame-stale read-back and measures in-thread', () => {
      // Typing flow: the keystroke lands in the doc THIS frame, but the
      // read-back extents come from the PREVIOUS render()'s layout (systems run
      // before the core render) — one frame stale, so the box would trail the
      // caret by a frame. For the node under ACTIVE text editing the system
      // measures in-thread instead (one node, cheap — the PixiJS backend does
      // this for every node), so the box tracks the keystroke same-frame.
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      // The read-back returns distinctive STALE extents; the editing node must
      // NOT adopt them.
      setActiveTextLayoutSource({
        getLayoutSnapshot: () => null,
        getExtents: (id) => (id === node.id ? { width: 137, height: 41 } : null),
      });

      const { state } = makeContext(g);
      state.getEditingState = () => ({
        nodeId: node.id,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      });
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      expect(after.components.transform.width).not.toBe(137);
      expect(after.components.transform.width).toBeGreaterThan(1);
      expect(after.components.transform.height).not.toBe(41);
    });

    it('falls back to in-thread measurement when the source MISSES (no zero-collapse)', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      // Source registered (fork active) but MISSES — the first-frame race. The
      // box must STILL grow via the in-thread fallback, never collapse to 0.
      setActiveTextLayoutSource({
        getLayoutSnapshot: () => null,
        getExtents: () => null,
      });

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      expect(after.components.transform.width).toBeGreaterThan(1);
      expect(after.components.transform.height).toBeGreaterThanOrEqual(19);
    });

    it('auto-height keeps width and adopts only the read-back height', () => {
      const g = createStandaloneSceneGraph();
      const userWidth = 80;
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: userWidth, height: 1 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-height');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      setActiveTextLayoutSource({
        getLayoutSnapshot: () => null,
        getExtents: () => ({ width: 999, height: 55 }),
      });

      const { state } = makeContext(g);
      const system = new TextAutoResizeSystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // Width MUST stay the user's value — auto-height never adopts extents.width.
      expect(after.components.transform.width).toBe(userWidth);
      expect(after.components.transform.height).toBe(55);
    });
  });
});
