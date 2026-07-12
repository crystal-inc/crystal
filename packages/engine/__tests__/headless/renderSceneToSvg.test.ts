import { parseSync, type INode } from 'svgson';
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

function findNodeGroup(root: INode, nodeId: string): INode {
  if (root.name === 'g' && root.attributes['data-node-id'] === nodeId) return root;
  for (const child of root.children) {
    const found = findNodeGroupOrNull(child, nodeId);
    if (found) return found;
  }
  throw new Error(`SVG group for node "${nodeId}" not found`);
}

function findNodeGroupOrNull(root: INode, nodeId: string): INode | null {
  if (root.name === 'g' && root.attributes['data-node-id'] === nodeId) return root;
  for (const child of root.children) {
    const found = findNodeGroupOrNull(child, nodeId);
    if (found) return found;
  }
  return null;
}

function childElement(root: INode, name: string): INode {
  const child = root.children.find((candidate) => candidate.name === name);
  if (!child) throw new Error(`<${name}> child not found`);
  return child;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

type Matrix = readonly [number, number, number, number, number, number];

function multiply(left: Matrix, right: Matrix): Matrix {
  const [a, b, c, d, e, f] = left;
  const [g, h, i, j, k, l] = right;
  return [
    a * g + c * h,
    b * g + d * h,
    a * i + c * j,
    b * i + d * j,
    a * k + c * l + e,
    b * k + d * l + f,
  ];
}

function svgTransformMatrix(transform: string): Matrix {
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  for (const match of transform.matchAll(/(translate|rotate)\(([^)]*)\)/g)) {
    const values = match[2]!.trim().split(/[ ,]+/).map(Number);
    let command: Matrix;
    if (match[1] === 'translate') {
      command = [1, 0, 0, 1, values[0] ?? 0, values[1] ?? 0];
    } else {
      const radians = ((values[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const rotation: Matrix = [cos, sin, -sin, cos, 0, 0];
      const cx = values[1] ?? 0;
      const cy = values[2] ?? 0;
      command = multiply(
        multiply([1, 0, 0, 1, cx, cy], rotation),
        [1, 0, 0, 1, -cx, -cy],
      );
    }
    matrix = multiply(matrix, command);
  }
  return matrix;
}

function transformPoint(matrix: Matrix, point: Point): Point {
  return {
    x: matrix[0] * point.x + matrix[2] * point.y + matrix[4],
    y: matrix[1] * point.x + matrix[3] * point.y + matrix[5],
  };
}

describe('renderSceneToSvg', () => {
  it('preserves explicit root order, subtree selection, and parent-relative transforms', () => {
    const document = createHeadlessDocument();
    try {
      const frame = node('frame', 'frame', {
        transform: { x: 20, y: 30, width: 160, height: 100 },
        cornerRadius: { cornerRadius: 12 },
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
        'data-node-id="nested" aria-label="nested" transform="translate(5 7) rotate(15 15 10)"',
      );
      const ast = parseSync(result.svg);
      const frameGroup = findNodeGroup(ast, 'frame');
      const defs = childElement(frameGroup, 'defs');
      const clipPath = childElement(defs, 'clipPath');
      const clipRect = childElement(clipPath, 'rect');
      const clippedChildren = frameGroup.children.find(
        (candidate) => candidate.name === 'g' && candidate.attributes['clip-path'] === 'url(#clip-0)',
      );

      expect(clipRect.attributes).toMatchObject({
        width: '160',
        height: '100',
        rx: '12',
        ry: '12',
      });
      expect(clippedChildren).toBeDefined();
      expect(clippedChildren!.children).toContain(findNodeGroup(ast, 'nested'));
    } finally {
      document.dispose();
    }
  });

  it('rotates root and nested nodes around the renderer center pivot', () => {
    const document = createHeadlessDocument();
    try {
      const frame = node('frame', 'pivot-frame', {
        transform: { x: 10, y: 20, width: 100, height: 20, rotation: 90 },
        children: { clipContent: false, layout: null },
      });
      const child = node('rect', 'pivot-child', {
        transform: { x: 20, y: 5, width: 10, height: 30, rotation: -30 },
      });
      document.graph.addNode(frame);
      document.graph.addNode(child, frame.id);

      const result = renderSceneToSvg(document.graph, [frame.id]);
      const ast = parseSync(result.svg);
      const frameMatrix = svgTransformMatrix(findNodeGroup(ast, frame.id).attributes.transform!);
      const childMatrix = svgTransformMatrix(findNodeGroup(ast, child.id).attributes.transform!);

      expect(transformPoint(frameMatrix, { x: 50, y: 10 })).toEqual({ x: 60, y: 30 });
      expect(transformPoint(frameMatrix, { x: 0, y: 0 }).x).toBeCloseTo(70);
      expect(transformPoint(frameMatrix, { x: 0, y: 0 }).y).toBeCloseTo(-20);

      const nestedWorldMatrix = multiply(frameMatrix, childMatrix);
      const nestedCenter = transformPoint(nestedWorldMatrix, { x: 5, y: 15 });
      const expectedNestedCenter = transformPoint(frameMatrix, { x: 25, y: 20 });
      expect(nestedCenter.x).toBeCloseTo(expectedNestedCenter.x);
      expect(nestedCenter.y).toBeCloseTo(expectedNestedCenter.y);
      expect(result.issues).toEqual([]);
    } finally {
      document.dispose();
    }
  });

  it('renders a selected section as a visual container with ordered nested descendants', () => {
    const document = createHeadlessDocument();
    try {
      const section = node('section', 'section', {
        transform: { x: 11, y: 22, width: 300, height: 180 },
      });
      const first = node('rect', 'first-child', {
        transform: { x: 7, y: 9, width: 20, height: 10 },
      });
      const nestedFrame = node('frame', 'nested-frame', {
        transform: { x: 40, y: 50, width: 100, height: 80, rotation: 5 },
        children: { clipContent: false, layout: null },
      });
      const deep = node('ellipse', 'deep-child', {
        transform: { x: 3, y: 4, width: 30, height: 20 },
      });
      document.graph.addNode(section);
      document.graph.addNode(first, section.id);
      document.graph.addNode(nestedFrame, section.id);
      document.graph.addNode(deep, nestedFrame.id);

      const result = renderSceneToSvg(document.graph, [section.id]);

      const ast = parseSync(result.svg);
      const sectionGroup = findNodeGroup(ast, section.id);
      const firstGroup = findNodeGroup(ast, first.id);
      const nestedGroup = findNodeGroup(ast, nestedFrame.id);
      const deepGroup = findNodeGroup(ast, deep.id);
      expect(result.issues).toEqual([{
        code: 'unsupported-component',
        nodeId: section.id,
        detail: 'inside and outside stroke positions are not supported',
      }]);
      expect(sectionGroup.attributes.transform).toBe('translate(11 22)');
      expect(childElement(sectionGroup, 'rect').attributes.fill).toBe('#aaaaaa');
      expect(sectionGroup.children).toContain(firstGroup);
      expect(sectionGroup.children).toContain(nestedGroup);
      expect(sectionGroup.children.indexOf(firstGroup)).toBeLessThan(
        sectionGroup.children.indexOf(nestedGroup),
      );
      expect(nestedGroup.attributes.transform).toBe('translate(40 50) rotate(5 50 40)');
      expect(nestedGroup.children).toContain(deepGroup);
      expect(deepGroup.attributes.transform).toBe('translate(3 4)');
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
        cornerRadius: { cornerRadius: 14 },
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
      const imageGroup = findNodeGroup(ast, image.id);
      const imageDefs = childElement(imageGroup, 'defs');
      const imageClip = childElement(childElement(imageDefs, 'clipPath'), 'rect');
      const roundedPlaceholder = imageGroup.children.find(
        (candidate) => candidate.name === 'g' && candidate.attributes['clip-path'] !== undefined,
      );
      const placeholderRect = roundedPlaceholder?.children.find(
        (candidate) => candidate.attributes['data-image-placeholder'] === 'true',
      );
      expect(imageClip.attributes).toMatchObject({
        width: '100',
        height: '80',
        rx: '14',
        ry: '14',
      });
      expect(placeholderRect?.attributes).toMatchObject({
        width: '100',
        height: '80',
        rx: '14',
        ry: '14',
      });
      expect(result.issues).toContainEqual({
        code: 'unsupported-component',
        nodeId: 'image',
        detail: 'image source is represented by a deterministic placeholder',
      });
      expect(result.issues).toContainEqual({
        code: 'unsupported-component',
        nodeId: 'image',
        detail: 'image fit "cover" is not applied to the deterministic placeholder',
      });
      expect(result.issues).toHaveLength(2);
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

  it.each([
    ['negative scalar', -12, undefined],
    ['oversized scalar', 999, '10'],
    ['oversized uniform tuple', [999, 999, 999, 999], '10'],
  ] as const)('clamps %s corner radius like the renderer', (_name, radius, expected) => {
    const document = createHeadlessDocument();
    try {
      const cornerRadius: number | [number, number, number, number] =
        typeof radius === 'number'
          ? radius
          : [radius[0], radius[1], radius[2], radius[3]];
      const rect = node('rect', 'radius', {
        transform: { width: 100, height: 20 },
        cornerRadius: { cornerRadius },
      });
      document.graph.addNode(rect);

      const ast = parseSync(renderSceneToSvg(document.graph, [rect.id]).svg);
      const shape = childElement(findNodeGroup(ast, rect.id), 'rect');

      expect(shape.attributes.rx).toBe(expected);
      expect(shape.attributes.ry).toBe(expected);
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
