import { geometryTestScene } from './_geometryTestScene';
/**
 * `SceneGeometrySystem`'s text behaviour as a SYSTEM: what it commits, what it
 * refuses to touch, and when it runs at all.
 *
 * The numbers come from an installed {@link TextLayoutMetricsProvider} rather
 * than from any font, because that is now the only place a text box can come
 * from. Where a box HAS to be a particular size — the resize-mode policy — the
 * assertions live in `SceneGeometrySystem.textMetrics.test.ts` beside the
 * policy they pin.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textSchema,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from '../../src/text-metrics/types';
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
  const node = geometryTestScene(graph).getEffectiveNode(nodeId);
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
 * The installed authority, standing in for render-core's SkParagraph layout.
 *
 * The dimensions are supplied explicitly per scenario — deliberately detached
 * from the encoded document, because wire decoding belongs to render-core's
 * canonical decoder tests. This system suite observes that the provider sees
 * the request and that its answer drives the geometry policy.
 */
function installProvider(
  options: {
    readonly width?: number;
    readonly height?: number;
  } = {},
) {
  const width = options.width ?? 50;
  const height = options.height ?? 20;
  const requests: TextLayoutMetricsRequest[] = [];
  const provider: TextLayoutMetricsProvider = {
    internFont: () => 0,
    measureText: (request): TextLayoutMetrics => {
      requests.push(request);
      return {
        revision: request.revision,
        logicalSize: { width, height },
        firstLine: { blockSize: 20, baselineFromTop: 16 },
      };
    },
  };
  setActiveTextLayoutMetricsProvider(provider);
  return { provider, requests };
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

afterEach(() => {
  setActiveTextLayoutMetricsProvider(null);
});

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

      installProvider();
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      expect(after.components.transform.width).toBe(50);
      expect(after.components.transform.height).toBe(20);
    });

    it('keeps startup sizing private — no commit or undo entry', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello world'));

      installProvider();
      const { state, commitEphemeralMock, commitMock } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      expect(commitEphemeralMock.mock.calls.length).toBe(0);
      expect(commitMock.mock.calls.length).toBe(0);
    });

    it('measures against the box it is about to change, not a box it invented', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 137, height: 41, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      const { requests } = installProvider();
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      expect(requests[0]).toMatchObject({
        nodeId: node.id,
        boxWidth: 137,
        boxHeight: 41,
      });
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
      writeContent(
        g,
        node.id,
        makeMultiParagraphJSON(['The quick brown fox', 'jumps over the dog']),
      );

      installProvider({ height: 40 });
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      // Width must remain exactly what the user set
      expect(after.components.transform.width).toBe(userWidth);
      // Height must have grown from the initial 1px
      expect(after.components.transform.height).toBe(40);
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

      installProvider({ width: 110 });
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      expect(after.components.transform.width).toBe(110);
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

      installProvider();
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      expect(after.components.transform.height).toBe(20);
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

      const { requests } = installProvider();
      const { state, commitEphemeralMock } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      expect(after.components.transform.width).toBe(200);
      expect(after.components.transform.height).toBe(50);
      expect(commitEphemeralMock.mock.calls.length).toBe(0);
      // Not measured at all: a fixed box owns neither number, so asking would
      // be paying SkParagraph for an answer nothing may read.
      expect(requests).toEqual([]);
    });
  });

  describe('no authority — the box is left alone rather than guessed at', () => {
    it('writes nothing when no metrics provider is installed', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 7, height: 3, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      setActiveTextLayoutMetricsProvider(null);
      const { state, commitEphemeralMock } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      expect(after.components.transform.width).toBe(7);
      expect(after.components.transform.height).toBe(3);
      expect(commitEphemeralMock.mock.calls.length).toBe(0);
    });
  });

  describe('empty doc — the line box its style implies', () => {
    it('auto-both: an empty paragraph is still measured, and is still a line', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeEmptyParagraphJSON());

      const { requests } = installProvider({ width: 0 });
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      expect(after.components.transform.width).toBe(0);
      expect(after.components.transform.height).toBe(20);
      // The paragraph reaches the provider carrying a run, not empty-handed —
      // that synthesized zero-length run is what carries its style.
      expect(requests).toHaveLength(1);
      expect(requests[0]!.document.byteLength).toBeGreaterThan(0);
    });

    it('auto-height: empty paragraph height is one line height', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 100, height: 0, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-height');
      writeContent(g, node.id, makeEmptyParagraphJSON());

      installProvider();
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      expect(after.components.transform.width).toBe(100);
      expect(after.components.transform.height).toBe(20);
    });

    it('sends the caret’s typing style for a completely empty text', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 0, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeEmptyParagraphJSON());

      const { requests } = installProvider();
      const { state } = makeContext(g, {
        nodeId: node.id,
        defaults: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontSize: 30,
          lineHeight: { unit: 'px', value: 24 },
        },
      });
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      // The same empty paragraph, encoded WITHOUT the caret's style, is a
      // different document — so the style genuinely travelled.
      const styled = requests[0]!.document;
      writeContent(g, node.id, makeEmptyParagraphJSON());
      const plainSystem = new SceneGeometrySystem();
      plainSystem.init({ state: makeContext(g).state } as never);
      plainSystem.update();
      const plain = requests.at(-1)!.document;
      expect([...styled]).not.toEqual([...plain]);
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

      installProvider({ height: 60 });
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(node.id)!;
      expect(after.components.transform.height).toBe(60);
    });

    it('a blank line between two paragraphs is a line like any other', () => {
      // The encoded document must contain three paragraphs, each carrying a run.
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeMultiParagraphJSON(['A', '', 'B']));

      const { requests } = installProvider({ height: 60 });
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      expect(requests).toHaveLength(1);
      expect(requests[0]!.document.byteLength).toBeGreaterThan(0);
      expect(
        geometryTestScene(g).getEffectiveNode(node.id)!.components.transform
          .height,
      ).toBe(60);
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

      installProvider();
      const { state, commitEphemeralMock } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);

      // First update: transform written back
      system.update();
      const firstCount = commitEphemeralMock.mock.calls.length;
      expect(firstCount).toBe(0);

      // Second update: graph version unchanged (no external mutations); system
      // detects same version via lastVersion guard and skips.
      system.update();
      expect(commitEphemeralMock.mock.calls.length).toBe(firstCount);
    });

    it('takes no new measurement for a settled node', () => {
      const g = createStandaloneSceneGraph();
      const node = createNode('text', {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      });
      g.addNode(node);
      setAutoResize(g, node.id, 'auto-both');
      writeContent(g, node.id, makeParagraphJSON('Hello'));

      const { requests } = installProvider();
      const { state } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const settled = requests.length;
      // Force the version gate open without changing the document.
      g.updateComponent(node.id, 'appearance', { opacity: 0.5 });
      system.update();

      expect(requests.length).toBe(settled);
    });

    it('does not touch non-text nodes', () => {
      const g = createStandaloneSceneGraph();
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      g.addNode(rect);

      installProvider();
      const { state, commitEphemeralMock } = makeContext(g);
      const system = new SceneGeometrySystem();
      system.init({ state, localScene: geometryTestScene(g) } as never);
      system.update();

      const after = geometryTestScene(g).getEffectiveNode(rect.id)!;
      expect(after.components.transform.width).toBe(100);
      expect(after.components.transform.height).toBe(100);
      expect(commitEphemeralMock.mock.calls.length).toBe(0);
    });
  });
});
