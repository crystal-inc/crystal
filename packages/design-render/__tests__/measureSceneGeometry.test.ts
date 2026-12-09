import { describe, expect, it } from 'vitest';
import { parse } from '@repo/crystal-format';
import type { TextLayoutMetricsProvider } from '@repo/renderer/geometry-projection';
import { buildRasterScene, subtreeIds } from '../src/rasterScene';
import { createRendererGeometryEnvironment } from '../src/geometryEnvironment';
import { measureSceneGeometry } from '../src/measureSceneGeometry';

const noText: TextLayoutMetricsProvider = {
  internFont: () => 0,
  measureText: () => {
    throw new Error('no text in this scene');
  },
};

async function sceneOf(body: string) {
  const parsed = parse(
    `<Crystal version="1">\n  <Page id="p1" name="Home">\n${body}\n  </Page>\n</Crystal>`,
    { mode: 'strict' },
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  const built = await buildRasterScene(parsed.doc, {
    pageId: 'p1',
    rootIds: [],
    maxNodes: 100,
  });
  if (!built.ok) throw new Error(built.detail);
  return built.scene;
}

describe('measureSceneGeometry', () => {
  it('returns the boxes auto-layout moves as patches without writing them', async () => {
    const scene = await sceneOf(`
    <Frame id="f" x={0} y={0} w={200} h={100} layout="row" gap={10} padding={20}>
      <Rect id="a" x={0} y={0} w={30} h={30} />
      <Rect id="b" x={0} y={0} w={30} h={30} />
    </Frame>`);
    try {
      const nodeIds = scene.roots.flatMap((root) =>
        subtreeIds(scene.graph, root),
      );
      const measured = measureSceneGeometry({
        graph: scene.graph,
        nodeIds,
        environment: createRendererGeometryEnvironment([]),
        textLayoutMetrics: noText,
        maxPasses: 8,
        maxTextBytesPerPass: 1024 * 1024,
      });
      expect(measured.boxes.get('a')).toMatchObject({ x: 20, y: 20 });
      expect(measured.boxes.get('b')).toMatchObject({ x: 60, y: 20 });
      expect(measured.patches.get('b')).toMatchObject({ x: 60 });
      expect(scene.graph.getNode('b')!.components.transform).toMatchObject({
        x: 0,
        y: 0,
      });
      expect(measured.textExtents.size).toBe(0);
      expect(measured.diagnostics).toEqual([]);
    } finally {
      await scene.dispose();
    }
  });

  it('keeps the stored boxes and reports a projection that throws', async () => {
    const scene = await sceneOf(`<Rect id="a" x={5} y={6} w={30} h={30} />`);
    try {
      const measured = measureSceneGeometry({
        graph: scene.graph,
        nodeIds: ['a'],
        environment: createRendererGeometryEnvironment([]),
        textLayoutMetrics: noText,
        maxPasses: 0, // refused by the projection's own option check
        maxTextBytesPerPass: 1024,
      });
      expect(measured.diagnostics).toEqual(['projection-failed:RangeError']);
      expect(measured.boxes.get('a')).toMatchObject({
        x: 5,
        y: 6,
        width: 30,
        height: 30,
      });
      expect(measured.patches.size).toBe(0);
    } finally {
      await scene.dispose();
    }
  });
});
