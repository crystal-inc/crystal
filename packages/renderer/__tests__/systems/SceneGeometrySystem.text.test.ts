import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textSchema,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { layoutTextDoc } from '../../src/shapes/text/layout';
import type { CanvasStateProvider } from '../../src/types';

/**
 * Build a PM JSON doc with a single paragraph containing the given text.
 */
function makeParagraphJSON(text: string) {
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(
      null,
      text ? [textSchema.text(text)] : [],
    ),
  ]);
  return docNode.toJSON();
}

function makeTrackedParagraphJSON(text: string) {
  const tracking = textSchema.marks.letterSpacing.create({
    value: { unit: 'percent', value: 5 },
    variableRef: null,
  });
  return textSchema.nodes
    .doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, [
        textSchema.text(text, [tracking]),
      ]),
    ])
    .toJSON();
}

/**
 * Build a PM JSON doc with multiple paragraphs.
 */
function makeMultiParagraphJSON(lines: string[]) {
  const docNode = textSchema.nodes.doc!.create(
    null,
    lines.map((line) =>
      textSchema.nodes.paragraph!.create(
        null,
        line ? [textSchema.text(line)] : [],
      ),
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
 * Minimal SharedEngineContext stub.
 * commitEphemeral runs its callback immediately so writes land in the graph.
 * commit is mocked but does nothing — its call count proves the system
 * never creates undo entries.
 */
function makeContext(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  editing: {
    readonly nodeId: string;
    readonly defaults: TextCreationProperties;
  } | null = null,
) {
  const commitEphemeralMock = vi.fn((fn: () => void) => fn());
  const commitMock = vi.fn(() => Promise.resolve());

  const state = {
    getGraph: () => graph,
    updateComponent: (id: string, key: never, partial: never) =>
      graph.updateComponent(id, key, partial),
    commitEphemeral: commitEphemeralMock,
    commit: commitMock,
    getEditingState: () => ({
      nodeId: editing?.nodeId ?? null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getCreationProperties: ((type) =>
      type === 'text'
        ? (editing?.defaults ?? DEFAULT_TEXT_CREATION_PROPERTIES)
        : null) as CanvasStateProvider['getCreationProperties'],
  };

  return { state, commitEphemeralMock, commitMock };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SceneGeometrySystem', () => {
  describe('auto-both — width and height grow with content', () => {
    it('writes measured width and height when content grows beyond initial transform', () => {
      const g = createStandaloneSceneGraph();
      // Default createNode('text') gives autoResize: 'auto-both'
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      // Default is already 'auto-both'; ensure it (in case preset changes)
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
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
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello world'));

      const { state, commitEphemeralMock, commitMock } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      expect(commitEphemeralMock.mock.calls.length).toBeGreaterThan(0);
      expect(commitMock.mock.calls.length).toBe(0);
    });

    it('ceils fractional intrinsic width so auto-both never undersizes the box', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeTrackedParagraphJSON('ABC'));

      const before = g.getNode(node.id)!;
      const text = before.components.text!;
      const measured = layoutTextDoc(text.doc, {
        boxWidth: before.components.transform.width,
        boxHeight: before.components.transform.height,
        autoResize: text.autoResize,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
      });
      expect(Number.isInteger(measured.inlineSize)).toBe(false);

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      expect(g.getNode(node.id)!.components.transform.width).toBe(
        Math.ceil(measured.inlineSize),
      );
    });
  });

  describe('auto-height — only height written back', () => {
    it('leaves width unchanged and grows height when content wraps', () => {
      const g = createStandaloneSceneGraph();
      const userWidth = 80;
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: userWidth, height: 1, rotation: 0 },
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
      const system = new SceneGeometrySystem();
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
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-width');
      writeContent(g, node.id, makeParagraphJSON('Hello world'));

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // Width should grow to fit the text
      expect(after.components.transform.width).toBeGreaterThan(1);
      // A 19.2px line owns a 20px integer box.
      expect(after.components.transform.height).toBe(20);
    });

    it('height stays at one line even with multi-paragraph content (auto-width clips to first line)', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-width');
      writeContent(
        g,
        node.id,
        makeMultiParagraphJSON(['Line one', 'Line two', 'Line three']),
      );

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      expect(after.components.transform.height).toBe(20);
    });

    it('ceils fractional intrinsic width so auto-width never clips the last glyph', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-width');
      writeContent(g, node.id, makeTrackedParagraphJSON('ABC'));

      const before = g.getNode(node.id)!;
      const text = before.components.text!;
      const measured = layoutTextDoc(text.doc, {
        boxWidth: before.components.transform.width,
        boxHeight: before.components.transform.height,
        autoResize: text.autoResize,
        verticalAlign: text.verticalAlign,
        textTruncation: text.textTruncation,
        maxLines: text.maxLines,
      });
      expect(Number.isInteger(measured.inlineSize)).toBe(false);

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      expect(g.getNode(node.id)!.components.transform.width).toBe(
        Math.ceil(measured.inlineSize),
      );
    });
  });

  describe('fixed mode — system skips the node', () => {
    it('does not change transform for nodes with autoResize=fixed', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 200, height: 50, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'fixed');
      writeContent(g, node.id, makeParagraphJSON('Some text'));

      const { state, commitEphemeralMock } = makeContext(g);
      const system = new SceneGeometrySystem();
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
        transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeEmptyParagraphJSON());

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // No min-size floor: width = layout.inlineSize = 0 for empty content.
      // Content-driven bounds ceil the 19.2px line so the box cannot clip it.
      expect(after.components.transform.width).toBe(0);
      expect(after.components.transform.height).toBe(20);
    });

    it('auto-height: empty paragraph height is one line height', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-height');
      writeContent(g, node.id, makeEmptyParagraphJSON());

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // Auto-height preserves width and ceils the content-driven line height.
      expect(after.components.transform.width).toBe(100);
      expect(after.components.transform.height).toBe(20);
    });

    it('uses the active stored typing style for a completely empty text', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 0, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeEmptyParagraphJSON());

      const { state } = makeContext(g, {
        nodeId: node.id,
        defaults: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontSize: 30,
          lineHeight: { unit: 'px', value: 24 },
        },
      });
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      expect(g.getNode(node.id)!.components.transform.height).toBe(24);
    });
  });

  describe('multi-line growth', () => {
    it('auto-both: height grows with number of paragraphs', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(
        g,
        node.id,
        makeMultiParagraphJSON(['Line A', 'Line B', 'Line C']),
      );

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(node.id)!;
      // Three 19.2px lines need a 58px integer box.
      expect(after.components.transform.height).toBe(58);
    });

    it('auto-height: height grows with wrapped lines at narrow box width', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 60, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-height');
      writeContent(
        g,
        node.id,
        makeParagraphJSON(
          'The quick brown fox jumps over the lazy dog and more text here',
        ),
      );

      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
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
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      const { state, commitEphemeralMock } = makeContext(g);
      const system = new SceneGeometrySystem();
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
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      g.addNode(rect);

      const { state, commitEphemeralMock } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state } as never);
      system.update();

      const after = g.getNode(rect.id)!;
      expect(after.components.transform.width).toBe(100);
      expect(after.components.transform.height).toBe(100);
      expect(commitEphemeralMock.mock.calls.length).toBe(0);
    });
  });
});
