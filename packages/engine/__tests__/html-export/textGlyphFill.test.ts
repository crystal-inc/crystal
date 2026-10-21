import { describe, expect, it } from 'vitest';
import type { Fill } from '@repo/paint';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { serializeNodesToHtml } from '../../src/html-export';
import type { HtmlSerializationResult } from '../../src/html-export';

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

/** Export one text node carrying `fills` and one run with `marks`. */
function exportText(
  fills: Fill[],
  marks: { type: string; attrs: Record<string, unknown> }[],
) {
  const graph = createStandaloneSceneGraph();
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    fills: { fills },
  });
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: 'Save changes',
          marks: [{ type: 'fontSize', attrs: { value: 16 } }, ...marks],
        },
      ],
    },
  ]);
  graph.addNode(node);
  const result = ok(serializeNodesToHtml(graph, [node.id]));
  const body = result.html.slice(result.html.indexOf('<main'));
  const container = body.match(
    /<div class="crystal-text" style="([^"]*)"/,
  )![1]!;
  const run = body.match(/<span style="([^"]*)">Save changes/)![1]!;
  return { body, container, run, warnings: result.warnings };
}

describe('HTML export — a text node paints its fills on its glyphs', () => {
  it('turns a solid fill into the glyph colour, never a box behind the text', () => {
    const { body, container } = exportText([solid(1, 1, 1)], []);
    expect(container).toContain(
      'color:var(--crystal-text-color,rgba(255,255,255,1))',
    );
    expect(body).not.toContain('crystal-paint');
  });

  it('lets the node fill override a run colour mark, as the canvas does', () => {
    const { container, run } = exportText(
      [solid(0, 0, 1)],
      [{ type: 'color', attrs: { value: '#ff0000' } }],
    );
    expect(container).toContain(
      'color:var(--crystal-text-color,rgba(0,0,255,1))',
    );
    expect(run).not.toContain('color:');
  });

  it('keeps the run colour mark when the node has no solid fill', () => {
    const { container, run } = exportText(
      [],
      [{ type: 'color', attrs: { value: '#ff0000' } }],
    );
    expect(container).not.toContain('color:');
    expect(run).toContain('color:var(--crystal-text-color,#ff0000)');
  });

  it('folds the fill opacity into the glyph alpha', () => {
    const { container } = exportText([solid(1, 0, 0, { opacity: 0.5 })], []);
    expect(container).toContain(
      'color:var(--crystal-text-color,rgba(255,0,0,0.5))',
    );
  });

  it('ignores a hidden fill and uses the first visible solid one', () => {
    const { body, container } = exportText(
      [solid(1, 0, 0, { visible: false }), solid(0, 1, 0)],
      [],
    );
    expect(container).toContain(
      'color:var(--crystal-text-color,rgba(0,255,0,1))',
    );
    expect(body).not.toContain('crystal-paint');
  });

  it('paints nothing for a gradient fill and says so', () => {
    const { body, container, warnings } = exportText(
      [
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
      ],
      [],
    );
    expect(body).not.toContain('crystal-paint');
    expect(container).not.toContain('color:');
    expect(warnings.map((warning) => warning.code)).toContain(
      'text-fill-unsupported',
    );
  });
});
