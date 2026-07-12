import fc from 'fast-check';
import { parseSync } from 'svgson';
import { describe, expect, it } from 'vitest';
import { createHeadlessDocument, renderSceneToSvg } from '@repo/engine/headless';
import {
  buildTextDocFragment,
  createNode,
  readPlainText,
  type BaseNode,
} from '@repo/engine/nodes';

function rect(id: string, x = 0): BaseNode {
  return {
    ...createNode('rect', { transform: { x, width: 20, height: 10 } }),
    id,
    name: id,
  };
}

function graphState(graph: ReturnType<typeof createHeadlessDocument>['graph']) {
  return [...graph.getAllNodes()].map(([id, node]) => ({
    id,
    node,
    children: [...graph.getChildIds(id)],
    text: node.components.text ? readPlainText(node.components.text.doc) : null,
  }));
}

describe('renderSceneToSvg invariants', () => {
  it('the same canonical graph and root list produce byte-identical SVG', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 1, maxLength: 8 }),
      (xs) => {
        const document = createHeadlessDocument();
        try {
          xs.forEach((x, index) => document.graph.addNode(rect(`node-${index}`, x)));
          const roots = [...document.graph.getRootIds()].reverse();

          const first = renderSceneToSvg(document.graph, roots);
          const second = renderSceneToSvg(document.graph, roots);

          expect(second).toEqual(first);
        } finally {
          document.dispose();
        }
      },
    ));
  });

  it('rendering never mutates the graph', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: -100, max: 100 }), { minLength: 1, maxLength: 6 }),
      (xs) => {
        const document = createHeadlessDocument();
        try {
          xs.forEach((x, index) => document.graph.addNode(rect(`node-${index}`, x)));
          const beforeVersion = document.graph.getVersion();
          const before = graphState(document.graph);

          renderSceneToSvg(document.graph, document.graph.getRootIds());

          expect(document.graph.getVersion()).toBe(beforeVersion);
          expect(graphState(document.graph)).toEqual(before);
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

  it('arbitrary generated names, ids, and text always produce well-formed XML', () => {
    fc.assert(fc.property(fc.string(), fc.string(), fc.string(), (idSuffix, name, content) => {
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

  it('every unsupported capability produces an issue instead of silent omission', () => {
    const capability = fc.constantFrom(
      'unsupported-node' as const,
      'gradient-fill' as const,
      'effects' as const,
      'flip-horizontal' as const,
      'auto-layout' as const,
      'rich-text' as const,
    );

    fc.assert(fc.property(capability, (kind) => {
      const document = createHeadlessDocument();
      try {
        let target: BaseNode;
        switch (kind) {
          case 'unsupported-node':
            target = { ...createNode('path'), id: 'target', name: 'target' };
            break;
          case 'gradient-fill':
            target = {
              ...createNode('rect', {
                fills: { fills: [{
                  paint: {
                    type: 'radial-gradient',
                    stops: [],
                    center: { x: 0.5, y: 0.5 },
                    radius: { x: 0.5, y: 0.5 },
                  },
                  opacity: 1,
                  visible: true,
                }] },
              }),
              id: 'target',
              name: 'target',
            };
            break;
          case 'effects':
            target = {
              ...createNode('rect', {
                effects: { effects: [{ type: 'blur', visible: true, radius: 2 }] },
              }),
              id: 'target',
              name: 'target',
            };
            break;
          case 'flip-horizontal':
            target = {
              ...createNode('rect', { transform: { flipHorizontal: true } }),
              id: 'target',
              name: 'target',
            };
            break;
          case 'auto-layout':
            target = {
              ...createNode('frame'),
              id: 'target',
              name: 'target',
            };
            target.components.children!.layout = {
              mode: 'horizontal',
              gap: 8,
              paddingTop: 0,
              paddingRight: 0,
              paddingBottom: 0,
              paddingLeft: 0,
              primaryAxisAlign: 'min',
              crossAxisAlign: 'min',
              itemReverseZIndex: false,
              widthSizing: 'fixed',
              heightSizing: 'fixed',
            };
            break;
          case 'rich-text':
            target = {
              ...createNode('text', {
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
              id: 'target',
              name: 'target',
            };
            break;
        }
        document.graph.addNode(target);

        const result = renderSceneToSvg(document.graph, [target.id]);

        expect(result.issues.some((issue) => issue.nodeId === target.id)).toBe(true);
      } finally {
        document.dispose();
      }
    }));
  });
});
