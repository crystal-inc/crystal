import { parseSync } from 'svgson';
import { describe, expect, it } from 'vitest';
import {
  createHeadlessDocument,
  renderSceneToSvg,
} from '@repo/engine/headless';
import {
  buildTextDocFragment,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';

function node(
  type: BaseNode['type'],
  id: string,
  init?: Parameters<typeof createNode>[1],
): BaseNode {
  return { ...createNode(type, init), id, name: id };
}

describe('renderSceneToSvg', () => {
  it('preserves explicit root order, subtree selection, and parent-relative transforms', () => {
    const document = createHeadlessDocument();
    try {
      const frame = node('frame', 'frame', {
        transform: { x: 20, y: 30, width: 160, height: 100 },
      });
      const nested = node('rect', 'nested', {
        transform: { x: 5, y: 7, width: 30, height: 20, rotation: 15 },
      });
      const first = node('ellipse', 'first', {
        transform: { x: 200, y: 10, width: 40, height: 20 },
      });
      const excluded = node('rect', 'excluded');
      document.graph.addNode(frame);
      document.graph.addNode(nested, frame.id);
      document.graph.addNode(first);
      document.graph.addNode(excluded);

      const result = renderSceneToSvg(document.graph, ['first', 'frame']);

      expect(result.issues).toEqual([]);
      expect(result.svg.indexOf('data-node-id="first"')).toBeLessThan(
        result.svg.indexOf('data-node-id="frame"'),
      );
      expect(result.svg).not.toContain('data-node-id="excluded"');
      expect(result.svg).toContain(
        'data-node-id="frame" aria-label="frame" transform="translate(20 30)"',
      );
      expect(result.svg).toContain(
        'data-node-id="nested" aria-label="nested" transform="translate(5 7) rotate(15)"',
      );
      expect(result.svg).toContain('clip-path="url(#clip-0)"');
      expect(() => parseSync(result.svg)).not.toThrow();
    } finally {
      document.dispose();
    }
  });

  it('renders frame, rect, ellipse, plain text, and an image placeholder', () => {
    const document = createHeadlessDocument();
    try {
      const frame = node('frame', 'frame', {
        transform: { width: 400, height: 200 },
        children: { clipContent: false, layout: null },
      });
      const rect = node('rect', 'rect', {
        transform: { x: 10, y: 10, width: 80, height: 40 },
      });
      const ellipse = node('ellipse', 'ellipse', {
        transform: { x: 100, y: 10, width: 60, height: 40 },
      });
      const text = node('text', 'text', {
        transform: { x: 10, y: 80, width: 180, height: 30 },
        text: {
          ...createNode('text').components.text!,
          doc: buildTextDocFragment([{ runs: [{ text: 'Hello SVG', marks: [] }] }]),
        },
      });
      const image = node('image', 'image', {
        transform: { x: 220, y: 20, width: 100, height: 80 },
        image: { src: 'asset://photo', fit: 'cover' },
      });
      document.graph.addNode(frame);
      for (const child of [rect, ellipse, text, image]) {
        document.graph.addNode(child, frame.id);
      }

      const result = renderSceneToSvg(document.graph, [frame.id]);

      const ast = parseSync(result.svg);
      expect(ast.name).toBe('svg');
      expect(result.svg).toContain('<rect width="400" height="200"');
      expect(result.svg).toContain('<rect width="80" height="40"');
      expect(result.svg).toContain('<ellipse cx="30" cy="20" rx="30" ry="20"');
      expect(result.svg).toContain('<text x="0" y="30">Hello SVG</text>');
      expect(result.svg).toContain('data-image-placeholder="true"');
      expect(result.issues).toContainEqual({
        code: 'unsupported-component',
        nodeId: 'image',
        detail: 'image source is represented by a deterministic placeholder',
      });
    } finally {
      document.dispose();
    }
  });

  it('renders solid fill, stroke, node opacity, and visibility', () => {
    const document = createHeadlessDocument();
    try {
      const styled = node('rect', 'styled', {
        transform: { width: 12.5, height: 8 },
        appearance: { opacity: 0.5, visible: false },
        fills: {
          fills: [{
            paint: { type: 'solid', color: { r: 1, g: 0.5, b: 0, a: 0.8 } },
            opacity: 0.75,
            visible: true,
          }],
        },
        strokes: {
          strokes: [{
            paint: { type: 'solid', color: { r: 0, g: 0.25, b: 1, a: 0.5 } },
            width: 2,
            opacity: 0.4,
            position: 'center',
            visible: true,
          }],
        },
      });
      document.graph.addNode(styled);

      const result = renderSceneToSvg(document.graph, [styled.id]);

      expect(result.svg).toContain('opacity="0.5" visibility="hidden"');
      expect(result.svg).toContain(
        'fill="#ff8000" fill-opacity="0.6" stroke="#0040ff" stroke-opacity="0.2" stroke-width="2"',
      );
      expect(result.issues).toEqual([]);
    } finally {
      document.dispose();
    }
  });

  it('escapes XML in names, text, and node-id attributes', () => {
    const document = createHeadlessDocument();
    try {
      const text = node('text', 'id<&"', {
        text: {
          ...createNode('text').components.text!,
          doc: buildTextDocFragment([{
            runs: [{ text: '<tag> & "quoted"', marks: [] }],
          }]),
        },
      });
      text.name = 'A < B & "quoted"';
      document.graph.addNode(text);

      const result = renderSceneToSvg(document.graph, [text.id]);

      expect(result.svg).toContain('data-node-id="id&lt;&amp;&quot;"');
      expect(result.svg).toContain('aria-label="A &lt; B &amp; &quot;quoted&quot;"');
      expect(result.svg).toContain('&lt;tag&gt; &amp; "quoted"');
      expect(() => parseSync(result.svg)).not.toThrow();
    } finally {
      document.dispose();
    }
  });

  it('returns an empty SVG for an empty selection', () => {
    const document = createHeadlessDocument();
    try {
      expect(renderSceneToSvg(document.graph, [])).toEqual({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        issues: [],
      });
    } finally {
      document.dispose();
    }
  });

  it('reports missing roots without dropping valid roots', () => {
    const document = createHeadlessDocument();
    try {
      document.graph.addNode(node('rect', 'present'));

      const result = renderSceneToSvg(document.graph, ['missing', 'present']);

      expect(result.svg).toContain('data-node-id="present"');
      expect(result.issues).toEqual([{
        code: 'missing-node',
        nodeId: 'missing',
        detail: 'selected root does not exist',
      }]);
    } finally {
      document.dispose();
    }
  });

  it('reports unsupported nodes and visual capabilities as structured, deduplicated issues', () => {
    const document = createHeadlessDocument();
    try {
      const line = node('line', 'line');
      const rect = node('rect', 'advanced', {
        fills: {
          fills: [{
            paint: {
              type: 'linear-gradient',
              stops: [
                { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
              ],
              angle: 0,
            },
            opacity: 1,
            visible: true,
          }],
        },
        effects: {
          effects: [
            { type: 'blur', visible: true, radius: 4 },
            { type: 'blur', visible: true, radius: 8 },
          ],
        },
      });
      document.graph.addNode(line);
      document.graph.addNode(rect);

      const result = renderSceneToSvg(document.graph, [line.id, rect.id]);

      expect(result.issues).toEqual([
        { code: 'unsupported-node', nodeId: 'line', detail: 'node type "line" is not supported' },
        { code: 'unsupported-component', nodeId: 'advanced', detail: 'fills use non-solid paint' },
        { code: 'unsupported-component', nodeId: 'advanced', detail: 'effects are not supported' },
      ]);
      expect(result.svg).not.toContain('data-node-id="line"');
      expect(result.svg).toContain('data-node-id="advanced"');
      expect(result.svg).toContain('fill="none"');
    } finally {
      document.dispose();
    }
  });
});
