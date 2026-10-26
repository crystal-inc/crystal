import { solidFill, hexToRgba } from '@repo/paint';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';

/**
 * Low-hanging fidelity cell (Task 5.10d — mixed text): the HEADLESS SVG text
 * fallback must preserve PER-RUN marks (weight / style / color / decoration), not
 * collapse the whole node to the FIRST run's style. Without this, a mixed-run
 * text node loses every run's distinct styling on export — a silent fidelity loss
 * that breaks the import→export→import round trip for styled text.
 */
describe('serializeNodeToSvg — headless text fallback preserves mixed runs', () => {
  it('emits one <tspan> per run carrying that run\'s weight + colour', () => {
    const graph = createStandaloneSceneGraph();
    const doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Bold',
            marks: [
              { type: 'fontSize', attrs: { value: 16 } },
              { type: 'fontWeight', attrs: { value: 700 } },
              { type: 'fills', attrs: { value: [solidFill(hexToRgba('#ff0000'))] } },
            ],
          },
          {
            text: 'Normal',
            marks: [
              { type: 'fontSize', attrs: { value: 16 } },
              { type: 'fills', attrs: { value: [solidFill(hexToRgba('#0000ff'))] } },
            ],
          },
        ],
      },
    ]);
    const textNode = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } });
    const text = textNode.components.text;
    if (!text) throw new Error('expected default text component');
    text.doc = doc;
    graph.addNode(textNode);

    const { svg, report } = serializeNodeToSvg(graph, textNode.id);

    // Both runs' text present…
    expect(svg).toContain('>Bold</tspan>');
    expect(svg).toContain('>Normal</tspan>');
    // …AND both runs' distinct marks survive (the second run's blue must NOT be
    // lost to the first run's red — the pre-fix collapse dropped it).
    expect(svg).toContain('font-weight="700"');
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('fill="#0000ff"');
    // still never-silent about the dropped positioning.
    expect(
      report.outcomes.some((o) => o.kind === 'omitted' && o.reason.code === 'text-unpositioned'),
    ).toBe(true);
  });

  it('preserves italic + decoration marks per run', () => {
    const graph = createStandaloneSceneGraph();
    const doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Plain ',
            marks: [{ type: 'fontSize', attrs: { value: 18 } }],
          },
          {
            text: 'Emphasis',
            marks: [
              { type: 'fontSize', attrs: { value: 18 } },
              { type: 'fontStyle', attrs: { value: 'italic' } },
              { type: 'textDecoration', attrs: { value: 'underline' } },
            ],
          },
        ],
      },
    ]);
    const textNode = createNode('text', { transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } });
    const text = textNode.components.text;
    if (!text) throw new Error('expected default text component');
    text.doc = doc;
    graph.addNode(textNode);

    const { svg } = serializeNodeToSvg(graph, textNode.id);
    expect(svg).toContain('>Plain </tspan>');
    expect(svg).toContain('>Emphasis</tspan>');
    expect(svg).toContain('font-style="italic"');
    expect(svg).toContain('text-decoration="underline"');
  });
});

describe('serializeNodeToSvg — headless text fallback paints the node fill on glyphs', () => {
  it('lets run fills override the node default fill', () => {
    const graph = createStandaloneSceneGraph();
    const textNode = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
      fills: {
        fills: [
          {
            paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
            opacity: 0.5,
            visible: true,
          },
        ],
      },
    });
    textNode.components.text!.doc = buildTextDocFragment([
      {
        runs: [
          {
            text: 'Save',
            marks: [{ type: 'fills', attrs: { value: [solidFill(hexToRgba('#ff0000'))] } }],
          },
        ],
      },
    ]);
    graph.addNode(textNode);

    const { svg } = serializeNodeToSvg(graph, textNode.id);

    expect(svg).toContain('fill="#ff0000"');
    expect(svg).not.toContain('#ffffff');
    expect(svg).not.toContain('<rect');
  });
});
