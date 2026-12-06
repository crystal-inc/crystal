import { describe, expect, it } from 'vitest';
import type { Fill } from '@repo/paint';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { serializeNodesToHtml } from '../../src/html-export';
import type {
  HtmlSerializationResult,
  HtmlExportResources,
} from '../../src/html-export';

function ok(result: HtmlSerializationResult) {
  if (!result.ok) throw new Error(result.error.kind);
  return result;
}

const solid = (
  r: number,
  g: number,
  b: number,
  extra: Partial<Fill> = {},
): Fill => ({
  paint: { type: 'solid', color: { r, g, b, a: 1 } },
  opacity: 1,
  visible: true,
  ...extra,
});

function textNode(
  fills: Fill[],
  marks: { type: string; attrs: Record<string, unknown> }[],
  text = 'Save changes',
) {
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    fills: { fills },
  });
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        { text, marks: [{ type: 'fontSize', attrs: { value: 16 } }, ...marks] },
      ],
    },
  ]);
  return node;
}

/** Export one text node carrying `fills` and no run-level override. */
function exportText(fills: Fill[], resources?: HtmlExportResources) {
  const graph = createStandaloneSceneGraph();
  const node = textNode(fills, []);
  graph.addNode(node);
  const result = ok(serializeNodesToHtml(graph, [node.id], { resources }));
  const body = result.html.slice(result.html.indexOf('<main'));
  const container = body.match(
    /<div class="crystal-text" style="([^"]*)"/,
  )![1]!;
  const run = body.match(/<span style="([^"]*)">Save changes/)![1]!;
  return { body, container, run, warnings: result.warnings };
}

describe('HTML export — a text node paints its fills on its glyphs', () => {
  it('resolves inherited, overridden, empty, translucent and hidden fills on distinct glyphs', () => {
    const graph = createStandaloneSceneGraph();
    const red = solid(1, 0, 0);
    const blue = solid(0, 0, 1);
    const cases = [
      {
        text: 'White default',
        fills: [solid(1, 1, 1)],
        marks: [],
        color: 'var(--crystal-text-color,rgba(255,255,255,1))',
      },
      {
        text: 'Red override',
        fills: [blue],
        marks: [{ type: 'fills', attrs: { value: [red] } }],
        color: 'var(--crystal-text-color,rgba(255,0,0,1))',
      },
      {
        text: 'Clear override',
        fills: [blue],
        marks: [{ type: 'fills', attrs: { value: [] } }],
        color: 'transparent',
      },
      {
        text: 'Half opacity',
        fills: [solid(1, 0, 0, { opacity: 0.5 })],
        marks: [],
        color: 'var(--crystal-text-color,rgba(255,0,0,0.5))',
      },
      {
        text: 'Visible green',
        fills: [solid(1, 0, 0, { visible: false }), solid(0, 1, 0)],
        marks: [],
        color: 'var(--crystal-text-color,rgba(0,255,0,1))',
      },
    ];
    const nodeIds = cases.map(({ text, fills, marks }) => {
      const node = textNode(fills, marks, text);
      graph.addNode(node);
      return node.id;
    });
    const { html } = ok(serializeNodesToHtml(graph, nodeIds, {}));
    const body = html.slice(html.indexOf('<main'));
    expect(body).not.toContain('crystal-paint');
    expect(body.match(/<div class="crystal-text" style="[^"]*"/g)).toHaveLength(
      cases.length,
    );
    const spans = [...body.matchAll(/<span style="([^"]*)">([^<]*)<\/span>/g)];
    expect(spans).toHaveLength(cases.length);
    const stylesByText = new Map(spans.map(([, style, text]) => [text, style]));
    for (const { text, color } of cases) {
      expect(stylesByText.get(text), text).toContain(`color:${color}`);
    }
  });

  it('paints a gradient through one inline glyph mask', () => {
    const { body, run, warnings } = exportText([
      {
        paint: {
          type: 'linear-gradient',
          angle: 0,
          stops: [
            { id: 'a', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { id: 'b', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        },
        opacity: 1,
        visible: true,
      },
    ]);
    expect(body).not.toContain('crystal-paint');
    expect(run).toContain('background-clip:text');
    expect(run).toContain('linearGradient');
    expect(warnings.map((warning) => warning.code)).not.toContain(
      'text-fill-unsupported',
    );
  });
});

it('exports a composed Fill stack once without duplicating selectable text', () => {
  const { body, run } = exportText([
    solid(1, 0, 0),
    solid(0, 0, 1, { opacity: 0.5 }),
  ]);
  expect(body.match(/Save changes/g)).toHaveLength(1);
  expect(run).toContain('background-clip:text');
  expect(run).toContain('linear-gradient(rgba(255,0,0,1),rgba(255,0,0,1))');
  expect(run).toContain('linear-gradient(rgba(0,0,255,0.5),rgba(0,0,255,0.5))');
});

it('keeps an image Fill in the same single selectable text span', () => {
  const source =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  const { body, run, warnings } = exportText([
    {
      paint: { type: 'image', imageHash: source, scaleMode: 'fit' },
      opacity: 0.5,
      visible: true,
    },
  ]);
  expect(body.match(/Save changes/g)).toHaveLength(1);
  expect(run).toContain('background-clip:text');
  expect(run).toContain('patternUnits');
  expect(
    warnings.filter((warning) => warning.code.startsWith('image-')),
  ).toEqual([]);
});

it('keeps translucent tiles at their intrinsic image size within a Fill stack', () => {
  const source = 'data:image/png;base64,aA==';
  const { body, run, warnings } = exportText(
    [
      solid(1, 0, 0),
      {
        paint: { type: 'image', imageHash: source, scaleMode: 'tile' },
        opacity: 0.5,
        visible: true,
      },
    ],
    { imageSize: () => ({ width: 32, height: 24 }) },
  );
  expect(body.match(/Save changes/g)).toHaveLength(1);
  expect(run).toContain('background-repeat:repeat,no-repeat');
  expect(run).toContain('background-size:auto,100% 100%');
  expect(run).toContain('width%3D%2232%22');
  expect(run).toContain('height%3D%2224%22');
  expect(
    warnings.filter((warning) => warning.code.startsWith('image-')),
  ).toEqual([]);
});
