import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { serializeNodesToHtml } from '../../src/html-export';

const STILL = 'data:image/png;base64,iVBORw0KGgo=';

function exportProgramFill(
  programFill?: (id: string, i: number) => string | null,
) {
  const graph = createStandaloneSceneGraph();
  const node = createNode('rect', {
    transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    fills: {
      fills: [
        {
          visible: true,
          opacity: 0.5,
          paint: { type: 'program', programId: 'tide', inputs: {} },
        },
      ],
    },
  });
  graph.addNode(node);
  const result = serializeNodesToHtml(graph, [node.id], {
    title: 'Program',
    ...(programFill ? { resources: { programFill } } : {}),
  });
  if (!result.ok) throw new Error('export failed');
  return { result, id: node.id };
}

describe('program fills', () => {
  it('draws the host’s still of a program fill over the box', () => {
    const asked: [string, number][] = [];
    const { result, id } = exportProgramFill((nodeId, index) => {
      asked.push([nodeId, index]);
      return STILL;
    });
    expect(asked).toEqual([[id, 0]]);
    expect(result.html).toContain(`background-image:url(&quot;${STILL}&quot;)`);
    expect(result.html).toContain('background-size:100% 100%');
    expect(result.html).toContain('opacity:0.5');
    expect(result.warnings.map((w) => w.code)).not.toContain(
      'program-unsupported',
    );
  });

  it('omits the fill with a warning when the host has no still', () => {
    for (const programFill of [
      undefined,
      () => null,
      () => 'https://x/y.png',
    ]) {
      const { result } = exportProgramFill(programFill);
      expect(result.html).not.toContain('background-image');
      expect(result.warnings.map((w) => w.code)).toContain(
        'program-unsupported',
      );
    }
  });
});
