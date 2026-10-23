import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode, buildTextDocFragment } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';

it('pins the real REVIEW overlay and LIVE serializer bytes consumed by the Metal pixel proof', () => {
  const graph = createStandaloneSceneGraph();
  const red = { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] };
  const blue = { fills: [solidFill({ r: 0, g: 0, b: 1, a: 1 })] };
  const root = {
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      fills: red,
    }),
    id: 'observation-root',
  };
  graph.addNode(root, null);
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        fills: { fills: [solidFill({ r: 0, g: 1, b: 0, a: 1 })] },
      }),
      id: 'outside-scope',
    },
    null,
  );
  const local = new LocalScene(graph),
    serializer = new DeltaSerializerV2(graph, local);
  const canonical = serializer.serializeBulk();
  const text = {
    ...createNode('text', {
      transform: { x: 10, y: 10, width: 80, height: 30, rotation: 0 },
      fills: { fills: [solidFill({ r: 1, g: 1, b: 1, a: 1 })] },
      text: {
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([
          {
            runs: [
              {
                text: 'Preview',
                marks: [
                  { type: 'fontFamily', attrs: { value: 'Inter' } },
                  { type: 'fontSize', attrs: { value: 16 } },
                ],
              },
            ],
          },
        ]),
      },
    }),
    id: 'preview-text',
  };
  local.forOwner('design').overrideNode(root.id, { fills: blue });
  local.forOwner('design').addGhost(text, root.id, 'a0');
  const overlay = serializer.serializeIncremental();
  expect(serializer.internedId(root.id)).toBe(1);
  expect(serializer.resolveFontId('Inter', 400, false)).toBe(1);
  expect(graph.getNode(root.id)?.components.fills).toMatchObject(red);
  const liveGraph = createStandaloneSceneGraph();
  liveGraph.addNode(
    { ...root, components: { ...root.components, fills: blue } },
    null,
  );
  liveGraph.addNode(text, root.id, 0);
  const live = new DeltaSerializerV2(liveGraph, new LocalScene(liveGraph));
  for (const [name, bytes] of [
    ['canonical', canonical],
    ['review', overlay],
    ['live', live.serializeBulk()],
  ] as const) {
    const path = resolve(
      dirname(fileURLToPath(import.meta.url)),
      `../../../../render-core/tests/fixtures/checkpoint-observation-${name}.bin`,
    );
    if (process.env.UPDATE_FIXTURES === '1')
      writeFileSync(path, new Uint8Array(bytes));
    else
      expect(new Uint8Array(readFileSync(path))).toEqual(new Uint8Array(bytes));
  }
  serializer.dispose();
  live.dispose();
});
