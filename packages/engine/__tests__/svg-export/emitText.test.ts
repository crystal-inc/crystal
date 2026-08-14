import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';
import type { TextGeometryProvider } from '../../src/svg-export/types';
import { uniformValue } from '@repo/shared';

describe('serializeNodeToSvg — text with a provider', () => {
  it('emits one positioned <tspan> per run carrying the run style', () => {
    const graph = createStandaloneSceneGraph();
    const textNode = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 60, rotation: 0 },
    });
    graph.addNode(textNode);

    const provider: TextGeometryProvider = {
      getPositionedText: () => [
        {
          x: 0,
          baseline: 16,
          runs: [
            {
              xOffset: 0,
              text: 'Hel',
              fontFamily: 'Inter',
              fontSize: 16,
              fontWeight: 400,
              fontStyle: 'normal',
              fill: '#111111',
            },
          ],
        },
        {
          x: 4,
          baseline: 32,
          runs: [
            {
              xOffset: 2,
              text: 'lo',
              fontFamily: 'Inter',
              fontSize: 16,
              fontWeight: 700,
              fontStyle: 'italic',
              fill: '#222222',
            },
          ],
        },
      ],
    };

    const { svg, report } = serializeNodeToSvg(graph, textNode.id, {
      text: provider,
    });
    expect(svg).toContain('<text>');
    // line 1 run
    expect(svg).toContain('<tspan x="0" y="16"');
    expect(svg).toContain('font-weight="400"');
    expect(svg).toContain('fill="#111111"');
    expect(svg).toContain('>Hel</tspan>');
    // line 2 run: x = line.x(4) + run.xOffset(2) = 6, italic bold
    expect(svg).toContain('<tspan x="6" y="32"');
    expect(svg).toContain('font-weight="700"');
    expect(svg).toContain('font-style="italic"');
    expect(svg).toContain('>lo</tspan>');
    // positioned text is faithful vector — no omitted outcome
    expect(report.outcomes.some((o) => o.kind === 'omitted')).toBe(false);
    expect(report.outcomes).toContainEqual({
      kind: 'vector',
      nodeId: textNode.id,
    });
  });

  it('emits a visible text stroke and reports unsupported alignment honestly', () => {
    const graph = createStandaloneSceneGraph();
    const textNode = createNode('text', {
      transform: {
        x: 0,
        y: 0,
        width: 200,
        height: 60,
        rotation: 0,
      },
      strokes: {
        strokes: [
          {
            paint: {
              type: 'solid',
              color: { r: 1, g: 0, b: 0, a: 1 },
            },
            weight: uniformValue(4),
            opacity: 0.5,
            position: 'outside',
            visible: true,
          },
        ],
      },
    });
    graph.addNode(textNode);
    const provider: TextGeometryProvider = {
      getPositionedText: () => [
        {
          x: 0,
          baseline: 20,
          runs: [
            {
              xOffset: 0,
              text: 'Outlined',
              fontFamily: 'Inter',
              fontSize: 18,
              fontWeight: 400,
              fontStyle: 'normal',
              fill: '#111111',
            },
          ],
        },
      ],
    };

    const { svg, report } = serializeNodeToSvg(graph, textNode.id, {
      text: provider,
    });

    expect(svg).toContain(
      '<text stroke="#ff0000" stroke-width="4" stroke-opacity="0.5">',
    );
    expect(report.outcomes).toContainEqual({
      kind: 'approximated',
      nodeId: textNode.id,
      reason: {
        code: 'stroke-alignment-approximated',
        detail: 'outside stroke approximated as SVG center stroke',
      },
    });
  });
});

describe('serializeNodeToSvg — text without a provider (headless fallback)', () => {
  it('emits a single <text> block from readPlainText + reports text-unpositioned', () => {
    const graph = createStandaloneSceneGraph();
    const doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Hello world',
            marks: [
              { type: 'fontSize', attrs: { value: 24 } },
              { type: 'color', attrs: { value: '#ff0000' } },
            ],
          },
        ],
      },
    ]);
    const textNode = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    });
    const text = textNode.components.text;
    if (!text) throw new Error('expected default text component');
    text.doc = doc;
    graph.addNode(textNode);

    const { svg, report } = serializeNodeToSvg(graph, textNode.id);
    expect(svg).toContain('<text');
    expect(svg).toContain('Hello world');
    // representative style pulled from the first run's marks
    expect(svg).toContain('font-size="24"');
    expect(svg).toContain('fill="#ff0000"');
    // never-silent: the dropped positioning is an omitted outcome
    expect(
      report.outcomes.some(
        (o) => o.kind === 'omitted' && o.reason.code === 'text-unpositioned',
      ),
    ).toBe(true);
  });
});
