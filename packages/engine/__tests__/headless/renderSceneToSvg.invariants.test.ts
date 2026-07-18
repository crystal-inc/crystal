import fc from 'fast-check';
import { parseSync } from 'svgson';
import { describe, expect, it } from 'vitest';
import {
  createHeadlessDocument,
  renderSceneToSvg,
  type SvgExportIssue,
} from '@repo/engine/headless';
import {
  buildTextDocFragment,
  createNode,
  textFragmentToPmJson,
  type BaseNode,
} from '@repo/engine/nodes';
import { serializeVariableStore } from '@repo/engine/variables';

function rect(id: string, x = 0): BaseNode {
  return {
    ...createNode('rect', { transform: { x, width: 20, height: 10 } }),
    id,
    name: id,
  };
}

function canonicalGraphState(graph: ReturnType<typeof createHeadlessDocument>['graph']) {
  const nodes = [...graph.getAllNodes()].map(([id, node]) => {
    const components = Object.fromEntries(
      Object.entries(node.components).map(([key, value]) => {
        if (key !== 'text') return [key, structuredClone(value)];
        const text = value as NonNullable<BaseNode['components']['text']>;
        const { doc, ...container } = text;
        return [key, {
          ...structuredClone(container),
          doc: structuredClone(textFragmentToPmJson(doc)),
        }];
      }),
    );
    return {
      id,
      type: node.type,
      name: node.name,
      parentId: node.parentId,
      components,
      children: structuredClone(graph.getChildEntries(id)),
    };
  });
  return {
    roots: structuredClone(graph.getChildEntries(null)),
    nodes,
  };
}

type IssueCode = SvgExportIssue['code'];

interface UnsupportedCase {
  readonly name: string;
  readonly code: IssueCode;
  readonly detail: string;
  readonly create: () => BaseNode;
}

function target(
  type: BaseNode['type'] = 'rect',
  init?: Parameters<typeof createNode>[1],
): BaseNode {
  return { ...createNode(type, init), id: 'target', name: 'target' };
}

const solidFill = (blendMode?: 'multiply') => ({
  paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
  opacity: 1,
  visible: true,
  ...(blendMode ? { blendMode } : {}),
});

const solidStroke = (
  overrides: Partial<{
    position: 'inside' | 'outside' | 'center';
    blendMode: 'multiply';
  }> = {},
) => ({
  paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
  width: 1,
  opacity: 1,
  position: 'center' as const,
  visible: true,
  ...overrides,
});

const layout = {
  mode: 'horizontal' as const,
  gap: 8,
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  primaryAxisAlign: 'min' as const,
  crossAxisAlign: 'min' as const,
  itemReverseZIndex: false,
  widthSizing: 'fixed' as const,
  heightSizing: 'fixed' as const,
};

const unsupportedNodeCases: UnsupportedCase[] = (
  ['line', 'arrow', 'path', 'slice'] as const
).map((type) => ({
  name: `node type ${type}`,
  code: 'unsupported-node',
  detail: `node type "${type}" is not supported`,
  create: () => target(type),
}));

const unsupportedComponentCases: UnsupportedCase[] = [
  {
    name: 'non-solid fill',
    code: 'unsupported-component',
    detail: 'fills use non-solid paint',
    create: () => target('rect', { fills: { fills: [{
      paint: { type: 'linear-gradient', stops: [], angle: 0 },
      opacity: 1,
      visible: true,
    }] } }),
  },
  {
    name: 'multiple fills',
    code: 'unsupported-component',
    detail: 'multiple visible fills are not supported',
    create: () => target('rect', { fills: { fills: [solidFill(), solidFill()] } }),
  },
  {
    name: 'fill blend mode',
    code: 'unsupported-component',
    detail: 'fill blend modes are not supported',
    create: () => target('rect', { fills: { fills: [solidFill('multiply')] } }),
  },
  {
    name: 'non-solid stroke',
    code: 'unsupported-component',
    detail: 'strokes use non-solid paint',
    create: () => target('rect', { strokes: { strokes: [{
      ...solidStroke(),
      paint: {
        type: 'radial-gradient',
        stops: [],
        center: { x: 0.5, y: 0.5 },
        radius: { x: 0.5, y: 0.5 },
      },
    }] } }),
  },
  {
    name: 'multiple strokes',
    code: 'unsupported-component',
    detail: 'multiple visible strokes are not supported',
    create: () => target('rect', { strokes: { strokes: [solidStroke(), solidStroke()] } }),
  },
  {
    name: 'stroke position',
    code: 'unsupported-component',
    detail: 'inside and outside stroke positions are not supported',
    create: () => target('rect', { strokes: { strokes: [solidStroke({ position: 'inside' })] } }),
  },
  {
    name: 'stroke blend mode',
    code: 'unsupported-component',
    detail: 'stroke blend modes are not supported',
    create: () => target('rect', { strokes: { strokes: [solidStroke({ blendMode: 'multiply' })] } }),
  },
  {
    name: 'effects',
    code: 'unsupported-component',
    detail: 'effects are not supported',
    create: () => target('rect', {
      effects: { effects: [{ type: 'blur', visible: true, radius: 2 }] },
    }),
  },
  {
    name: 'horizontal reflection',
    code: 'unsupported-component',
    detail: 'horizontal reflection is not supported',
    create: () => target('rect', { transform: { flipHorizontal: true } }),
  },
  {
    name: 'node blend mode',
    code: 'unsupported-component',
    detail: 'node blend mode is not supported',
    create: () => target('rect', { appearance: { blendMode: 'multiply' } }),
  },
  {
    name: 'auto-layout',
    code: 'unsupported-component',
    detail: 'auto-layout is not supported',
    create: () => target('frame', { children: { clipContent: false, layout } }),
  },
  {
    name: 'layout child',
    code: 'unsupported-component',
    detail: 'auto-layout child settings are not supported',
    create: () => target('rect', {
      layoutChild: {
        sizingAlongPrimary: 'fixed',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
      },
    }),
  },
  {
    name: 'corner smoothing',
    code: 'unsupported-component',
    detail: 'corner smoothing is not supported',
    create: () => target('rect', { cornerSmoothing: { cornerSmoothing: 0.5 } }),
  },
  {
    name: 'independent corner radii',
    code: 'unsupported-component',
    detail: 'independent corner radii are not supported',
    create: () => target('rect', { cornerRadius: { cornerRadius: [1, 2, 3, 4] } }),
  },
  {
    name: 'component marker',
    code: 'unsupported-component',
    detail: 'component-system metadata is not supported',
    create: () => target('frame', { component: { isComponent: true } }),
  },
  {
    name: 'component set marker',
    code: 'unsupported-component',
    detail: 'component-system metadata is not supported',
    create: () => target('frame', { componentSet: { defaultVariantId: 'variant' } }),
  },
  {
    name: 'instance marker',
    code: 'unsupported-component',
    detail: 'component-system metadata is not supported',
    create: () => target('frame', {
      instance: { mainComponentId: 'component', activeVariantId: 'variant' },
    }),
  },
  {
    name: 'value sources',
    code: 'unsupported-component',
    detail: 'unresolved variable metadata is not supported',
    create: () => target('rect', {
      valueSources: { sources: { width: { source: '{size.base}' } } },
    }),
  },
  {
    name: 'variable mode overrides',
    code: 'unsupported-component',
    detail: 'unresolved variable metadata is not supported',
    create: () => target('rect', {
      variableModeOverrides: { overrides: { collection: 'dark' } },
    }),
  },
  {
    name: 'image source',
    code: 'unsupported-component',
    detail: 'image source is represented by a deterministic placeholder',
    create: () => target('image', { image: { src: 'asset://image', fit: 'fill' } }),
  },
  {
    name: 'image fit',
    code: 'unsupported-component',
    detail: 'image fit "contain" is not applied to the deterministic placeholder',
    create: () => target('image', { image: { src: '', fit: 'contain' } }),
  },
  {
    name: 'rich text',
    code: 'unsupported-component',
    detail: 'rich text formatting is flattened to plain text',
    create: () => target('text', {
      text: {
        ...createNode('text').components.text!,
        doc: buildTextDocFragment([{
          runs: [{
            text: 'formatted',
            marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
          }],
        }]),
      },
    }),
  },
  {
    name: 'text container layout',
    code: 'unsupported-component',
    detail: 'text container layout is not supported',
    create: () => {
      const base = createNode('text').components.text!;
      return target('text', { text: { ...base, autoResize: 'fixed' } });
    },
  },
];

const unsupportedCases = [...unsupportedNodeCases, ...unsupportedComponentCases];

describe('renderSceneToSvg invariants', () => {
  it('the same canonical graph and root list produce byte-identical SVG', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 1, maxLength: 8 }),
      (xs) => {
        const document = createHeadlessDocument();
        try {
          xs.forEach((x, index) => document.graph.addNode(rect(`node-${index}`, x)));
          const clippedFrame = {
            ...createNode('frame', {
              transform: { width: 80, height: 60 },
              cornerRadius: { cornerRadius: 8 },
            }),
            id: 'clipped-frame',
            name: 'clipped-frame',
          };
          const roundedImage = {
            ...createNode('image', {
              transform: { width: 30, height: 20 },
              cornerRadius: { cornerRadius: 4 },
            }),
            id: 'rounded-image',
            name: 'rounded-image',
          };
          document.graph.addNode(clippedFrame);
          document.graph.addNode(roundedImage, clippedFrame.id);
          const roots = [...document.graph.getRootIds()].reverse();

          const first = renderSceneToSvg(document.graph, roots);
          const second = renderSceneToSvg(document.graph, roots);

          expect(second).toEqual(first);
          expect(first.svg).toContain('clip-path="url(#clip-0)"');
          expect(first.svg).toContain('clip-path="url(#clip-1)"');
        } finally {
          document.dispose();
        }
      },
    ));
  });

  it('rendering never mutates deep canonical graph state or document variables', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: -100, max: 100 }), { minLength: 1, maxLength: 6 }),
      (xs) => {
        const document = createHeadlessDocument();
        try {
          xs.forEach((x, index) => document.graph.addNode(rect(`node-${index}`, x)));
          document.graph.addNode({
            ...createNode('text', {
              text: {
                ...createNode('text').components.text!,
                doc: buildTextDocFragment([{
                  runs: [{ text: 'canonical text', marks: [] }],
                }]),
              },
            }),
            id: 'text-node',
            name: 'text-node',
          });
          document.variables.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
          document.variables.setVariable('tokens', 'size.base', {
            name: 'base',
            type: 'dimension',
            value: { type: 'dimension', source: '16' },
          });
          const beforeVersion = document.graph.getVersion();
          const beforeGraph = canonicalGraphState(document.graph);
          const beforeVariables = structuredClone(serializeVariableStore(document.variables));

          renderSceneToSvg(document.graph, document.graph.getRootIds());

          expect(document.graph.getVersion()).toBe(beforeVersion);
          expect(canonicalGraphState(document.graph)).toEqual(beforeGraph);
          expect(serializeVariableStore(document.variables)).toEqual(beforeVariables);
        } finally {
          document.dispose();
        }
      },
    ));
  });

  it('preserves arbitrary root and sibling order', () => {
    fc.assert(fc.property(
      fc.uniqueArray(fc.integer({ min: 0, max: 20 }), { minLength: 2, maxLength: 8 }),
      fc.shuffledSubarray(['child-a', 'child-b', 'child-c', 'child-d'], {
        minLength: 4,
        maxLength: 4,
      }),
      (rootOrder, childOrder) => {
        const document = createHeadlessDocument();
        try {
          const frame = { ...createNode('frame'), id: 'frame', name: 'frame' };
          document.graph.addNode(frame);
          for (const childId of childOrder) {
            document.graph.addNode(rect(childId), frame.id);
          }
          for (const id of rootOrder) {
            document.graph.addNode(rect(`root-${id}`));
          }
          const selectedRoots = rootOrder.map((id) => `root-${id}`);
          selectedRoots.splice(1, 0, frame.id);

          const svg = renderSceneToSvg(document.graph, selectedRoots).svg;
          const positions = selectedRoots.map((id) => svg.indexOf(`data-node-id="${id}"`));
          const childPositions = childOrder.map((id) => svg.indexOf(`data-node-id="${id}"`));

          expect(positions).toEqual([...positions].sort((a, b) => a - b));
          expect(childPositions).toEqual([...childPositions].sort((a, b) => a - b));
        } finally {
          document.dispose();
        }
      },
    ));
  });

  it('an independent unselected root cannot change output', () => {
    fc.assert(fc.property(fc.string(), fc.integer(), (name, x) => {
      const document = createHeadlessDocument();
      try {
        document.graph.addNode(rect('selected'));
        const before = renderSceneToSvg(document.graph, ['selected']);
        const unrelated = rect('unrelated', x);
        unrelated.name = name;
        document.graph.addNode(unrelated);

        expect(renderSceneToSvg(document.graph, ['selected'])).toEqual(before);
      } finally {
        document.dispose();
      }
    }));
  });

  it('arbitrary binary Unicode names, ids, and text always produce well-formed XML', () => {
    const unicodeString = fc.string({ unit: 'binary', maxLength: 48 });
    fc.assert(fc.property(unicodeString, unicodeString, unicodeString, (idSuffix, name, content) => {
      const document = createHeadlessDocument();
      try {
        const id = `text-${idSuffix}`;
        const text = {
          ...createNode('text', {
            text: {
              ...createNode('text').components.text!,
              doc: buildTextDocFragment([{
                runs: content.length > 0 ? [{ text: content, marks: [] }] : [],
              }]),
            },
          }),
          id,
          name,
        };
        document.graph.addNode(text);

        const result = renderSceneToSvg(document.graph, [id]);

        expect(() => parseSync(result.svg)).not.toThrow();
      } finally {
        document.dispose();
      }
    }));
  });

  it.each([
    ['NUL', '\u0000', true],
    ['XML controls', '\u0001\u0008\u000b\u000c\u000e\u001f', true],
    ['lone high surrogate', '\ud800', true],
    ['lone low surrogate', '\udfff', true],
    ['astral scalar', '\u{1f431}', false],
    ['BMP noncharacters', '\ufffe\uffff', true],
    ['astral noncharacters', '\u{1fffe}\u{10ffff}', true],
  ] as const)(
    'sanitizes explicit Unicode edge: %s',
    (_name, value, expectsReplacement) => {
      const document = createHeadlessDocument();
      try {
        const text = target('text', {
          text: {
            ...createNode('text').components.text!,
            doc: buildTextDocFragment([{ runs: [{ text: value, marks: [] }] }]),
          },
        });
        text.name = value;
        document.graph.addNode(text);

        const svg = renderSceneToSvg(document.graph, [text.id]).svg;

        expect(() => parseSync(svg)).not.toThrow();
        expect(svg.includes('\ufffd')).toBe(expectsReplacement);
        if (!expectsReplacement) expect(svg).toContain(value);
      } finally {
        document.dispose();
      }
    },
  );

  it('terminates deterministic export of a cyclic public SceneGraph with one cycle issue', () => {
    const document = createHeadlessDocument();
    try {
      const a = target('frame', { children: { clipContent: false, layout: null } });
      a.id = 'a';
      a.name = 'a';
      const b = target('frame', { children: { clipContent: false, layout: null } });
      b.id = 'b';
      b.name = 'b';
      document.graph.addNode(a);
      document.graph.addNode(b, a.id);
      document.graph.moveNode(a.id, b.id);

      const first = renderSceneToSvg(document.graph, [a.id]);
      const second = renderSceneToSvg(document.graph, [a.id]);

      expect(second).toEqual(first);
      expect(first.issues).toEqual([{
        code: 'unsupported-component',
        nodeId: a.id,
        detail: 'cyclic hierarchy is not supported',
      }]);
      expect(first.svg.match(/data-node-id=/g)).toHaveLength(2);
      expect(first.svg.length).toBeLessThan(10_000);
    } finally {
      document.dispose();
    }
  });

  it.each([
    ['parent before child', ['frame', 'child'], ['frame', 'child']],
    ['child before parent', ['child', 'frame'], ['child', 'frame']],
    ['duplicate parent', ['frame', 'frame'], ['frame', 'child']],
  ] as const)(
    'emits overlapping roots once with first occurrence winning: %s',
    (_name, roots, expectedOrder) => {
      const document = createHeadlessDocument();
      try {
        const frame = { ...createNode('frame', {
          children: { clipContent: false, layout: null },
        }), id: 'frame', name: 'frame' };
        const child = rect('child');
        document.graph.addNode(frame);
        document.graph.addNode(child, frame.id);

        const result = renderSceneToSvg(document.graph, roots);
        const emittedIds = [...result.svg.matchAll(/data-node-id="([^"]+)"/g)]
          .map((match) => match[1]);

        expect(emittedIds).toEqual(expectedOrder);
        expect(new Set(emittedIds).size).toBe(emittedIds.length);
        expect(result.issues).toEqual([]);
      } finally {
        document.dispose();
      }
    },
  );

  it('exports a 1500-node legal chain without stack overflow', () => {
    const deepDocument = createHeadlessDocument();
    try {
      const depth = 1_500;
      let parentId: string | null = null;
      for (let index = 0; index < depth; index++) {
        const id = `deep-${index}`;
        deepDocument.graph.addNode({
          ...createNode('frame', { children: { clipContent: false, layout: null } }),
          id,
          name: id,
        }, parentId);
        parentId = id;
      }

      const result = renderSceneToSvg(deepDocument.graph, ['deep-0']);
      expect(result.svg.match(/data-node-id=/g)).toHaveLength(depth);
      expect(result.issues).toEqual([]);
    } finally {
      deepDocument.dispose();
    }
  });

  it('exports a 2500-child container without argument overflow', () => {
    const wideDocument = createHeadlessDocument();
    try {
      const width = 2_500;
      const frame = {
        ...createNode('frame', { children: { clipContent: false, layout: null } }),
        id: 'wide-frame',
        name: 'wide-frame',
      };
      wideDocument.graph.addNode(frame);
      for (let index = 0; index < width; index++) {
        wideDocument.graph.addNode(rect(`wide-${index}`), frame.id);
      }

      const result = renderSceneToSvg(wideDocument.graph, [frame.id]);
      expect(result.svg.match(/data-node-id=/g)).toHaveLength(width + 1);
      expect(result.svg.indexOf('data-node-id="wide-0"')).toBeLessThan(
        result.svg.indexOf(`data-node-id="wide-${width - 1}"`),
      );
      expect(result.issues).toEqual([]);
    } finally {
      wideDocument.dispose();
    }
  }, 30_000);

  it.each(unsupportedCases)(
    'reports exactly the expected issue for unsupported $name',
    ({ code, detail, create }) => {
      const document = createHeadlessDocument();
      try {
        const unsupported = create();
        document.graph.addNode(unsupported);

        const result = renderSceneToSvg(document.graph, [unsupported.id]);

        expect(result.issues).toEqual([{ code, nodeId: unsupported.id, detail }]);
      } finally {
        document.dispose();
      }
    },
  );

  it.each([
    ['frame', () => target('frame')],
    ['rect', () => target('rect')],
    ['ellipse', () => target('ellipse')],
    ['plain text', () => target('text')],
    ['empty image placeholder', () => target('image')],
    ['section container without unsupported stroke alignment', () =>
      target('section', { strokes: { strokes: [] } })],
  ])('supported default %s produces no issues', (_name, create) => {
    const document = createHeadlessDocument();
    try {
      const supported = create();
      document.graph.addNode(supported);

      expect(renderSceneToSvg(document.graph, [supported.id]).issues).toEqual([]);
    } finally {
      document.dispose();
    }
  });
});
