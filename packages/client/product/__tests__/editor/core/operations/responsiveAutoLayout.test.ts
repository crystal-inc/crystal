import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createNode,
  buildTextDocFragment,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import {
  SceneGeometryProjection,
  materializeSceneGeometry,
} from '@repo/renderer';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type {
  WebImportLayerTree,
  WebImportLayerNode,
} from '@repo/api-contracts';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';

let doc: WorkspaceDoc;
beforeEach(async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: `responsive-${crypto.randomUUID()}`,
  });
});
afterEach(() => doc.destroy());
const projection = new SceneGeometryProjection({
  textLayoutMetrics: {
    internFont: () => 0,
    measureText: (request) => ({
      revision: request.revision,
      logicalSize: {
        width: request.boxWidth,
        height: Math.ceil(600 / request.boxWidth) * 24,
      },
      firstLine: { blockSize: 24, baselineFromTop: 18 },
    }),
  },
});
function context() {
  const page = doc.getPages()[0]!;
  return { doc, page, graph: page.sceneGraph, geometryProjection: projection };
}
function resize(root: string, width: number) {
  const { graph } = context();
  graph.updateComponent(root, 'transform', { width });
  return materializeSceneGeometry(graph, [root], projection);
}

describe('responsive native auto-layout', () => {
  it('preserves the intentional height and alignment of a fixed text box on conversion', async () => {
    const ctx = context();
    const frame = createNode('frame', {
      transform: { width: 200, height: 170 },
    });
    const text = createNode('text', {
      transform: { x: 10, y: 10, width: 180, height: 100 },
    });
    text.components.text!.autoResize = 'fixed';
    text.components.text!.verticalAlign = 'middle';
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'One line', marks: [] }] },
    ]);
    const next = createNode('rect', {
      transform: { x: 10, y: 130, width: 180, height: 30 },
    });
    ctx.graph.addNode(frame);
    ctx.graph.addNode(text, frame.id);
    ctx.graph.addNode(next, frame.id);
    const baseline = [frame, text, next].map((node) => ({
      ...ctx.graph.getNode(node.id)!.components.transform,
    }));
    const oneLine = new SceneGeometryProjection({
      textLayoutMetrics: {
        internFont: () => 0,
        measureText: (request) => ({
          revision: request.revision,
          logicalSize: { width: 180, height: 24 },
          firstLine: { blockSize: 24, baselineFromTop: 18 },
        }),
      },
    });
    await applyAutoLayout(
      { nodeIds: [frame.id] },
      { ...ctx, geometryProjection: oneLine },
    );
    [frame, text, next].forEach((node, i) =>
      expect(ctx.graph.getNode(node.id)!.components.transform).toEqual(
        baseline[i],
      ),
    );
    expect(ctx.graph.getNode(text.id)!.components.text!.verticalAlign).toBe(
      'middle',
    );
  });
  it.each(['fixed', 'auto-height', 'auto-width'] as const)(
    'preserves authored %s text resizing and never infers Fill during creation',
    async (mode) => {
      const geometryProjection = new SceneGeometryProjection({
        textLayoutMetrics: {
          internFont: () => 0,
          measureText: (request) => ({
            revision: request.revision,
            logicalSize: { width: 600, height: 24 },
            firstLine: { blockSize: 24, baselineFromTop: 18 },
          }),
        },
      });
      const ctx = { ...context(), geometryProjection };
      const frame = createNode('frame', {
        transform: { width: 640, height: 112 },
      });
      const text = createNode('text', {
        transform: { x: 20, y: 20, width: 600, height: 24 },
      });
      text.components.text!.autoResize = mode;
      text.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            {
              text: 'A paragraph that changes its number of lines as the frame becomes narrower.',
              marks: [],
            },
          ],
        },
      ]);
      const next = createNode('rect', {
        transform: { x: 20, y: 60, width: 600, height: 32 },
      });
      ctx.graph.addNode(frame);
      ctx.graph.addNode(text, frame.id);
      ctx.graph.addNode(next, frame.id);
      const baseline = [frame, text, next].map((node) => ({
        ...ctx.graph.getNode(node.id)!.components.transform,
      }));
      expect((await applyAutoLayout({ nodeIds: [frame.id] }, ctx)).ok).toBe(
        true,
      );
      [frame, text, next].forEach((node, i) =>
        expect(ctx.graph.getNode(node.id)!.components.transform).toEqual(
          baseline[i],
        ),
      );
      expect(ctx.graph.getNode(text.id)!.components.text!.autoResize).toBe(
        mode,
      );
      expect(
        ctx.graph.getNode(text.id)!.components.layoutChild?.sizing.horizontal ??
          'fixed',
      ).toBe('fixed');
      expect(
        ctx.graph.getNode(frame.id)!.components.children!.flexLayout?.sizing,
      ).toEqual({ horizontal: 'fixed', vertical: 'hug' });
      ctx.graph.updateComponent(frame.id, 'transform', { width: 340 });
      materializeSceneGeometry(ctx.graph, [frame.id], geometryProjection);
      [frame, text, next].forEach((node, i) =>
        expect(ctx.graph.getNode(node.id)!.components.transform).toEqual(
          node === frame ? { ...baseline[i], width: 340 } : baseline[i],
        ),
      );
      ctx.graph.updateComponent(frame.id, 'transform', { width: 640 });
      materializeSceneGeometry(ctx.graph, [frame.id], geometryProjection);
      [frame, text, next].forEach((node, i) =>
        expect(ctx.graph.getNode(node.id)!.components.transform).toEqual(
          baseline[i],
        ),
      );
    },
  );
  it('leaves unselected nested frames and their text semantics untouched', async () => {
    const ctx = context();
    const root = createNode('frame', {
      transform: { width: 768, height: 132 },
    });
    ctx.graph.addNode(root);
    const cards = [20, 268, 516].map((x) =>
      createNode('frame', { transform: { x, y: 20, width: 232, height: 92 } }),
    );
    const texts = cards.map((card) => {
      ctx.graph.addNode(card, root.id);
      const text = createNode('text', {
        transform: { x: 10, y: 10, width: 212, height: 72 },
      });
      text.components.text!.autoResize = 'auto-height';
      text.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            {
              text: 'A complete editable paragraph inside the nested card.',
              marks: [],
            },
          ],
        },
      ]);
      ctx.graph.addNode(text, card.id);
      return text;
    });
    const baseline = [root, ...cards, ...texts].map((node) => ({
      ...ctx.graph.getNode(node.id)!.components.transform,
    }));
    expect((await applyAutoLayout({ nodeIds: [root.id] }, ctx)).ok).toBe(true);
    [root, ...cards, ...texts].forEach((node, i) =>
      expect(ctx.graph.getNode(node.id)!.components.transform).toEqual(
        baseline[i],
      ),
    );
    for (const card of cards)
      expect(
        ctx.graph.getNode(card.id)!.components.children?.flexLayout,
      ).toBeUndefined();
    for (const text of texts)
      expect(ctx.graph.getNode(text.id)!.components.text!.autoResize).toBe(
        'auto-height',
      );
    resize(root.id, 375);
    [root, ...cards, ...texts].forEach((node, i) =>
      expect(ctx.graph.getNode(node.id)!.components.transform).toEqual(
        baseline[i],
      ),
    );
    resize(root.id, 768);
    [root, ...cards, ...texts].forEach((node, i) =>
      expect(ctx.graph.getNode(node.id)!.components.transform).toEqual(
        baseline[i],
      ),
    );
  });
  it('imports logical HTML paragraphs and CSS grid intent through persisted IR and resizes 3→2→1→3 columns', async () => {
    const card = (name: string, x: number): WebImportLayerNode => ({
      kind: 'frame',
      name,
      rect: { x, y: 20, width: 232, height: 72 },
      opacity: 1,
      fills: [],
      cornerRadius: 8,
      flow: {
        participation: 'flow',
        sizing: { horizontal: 'fill', vertical: 'hug' },
      },
      layout: {
        display: 'block',
        direction: 'vertical',
        wrap: false,
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: 'packed',
        gap: 0,
        counterGap: 0,
        padding: [0, 0, 0, 0],
      },
      textFlow: {
        characters:
          'The complete paragraph is editable and must wrap after import.',
        wrap: true,
        textAlign: 'left',
      },
      children: [0, 1, 2].map((line) => ({
        kind: 'text',
        name: `line ${line}`,
        rect: { x: 0, y: line * 24 + 2, width: 200, height: 20 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        text: {
          measured: true,
          characters: 'captured line',
          fontSize: 20,
          fontFamily: 'Inter',
          color: { r: 0, g: 0, b: 0, a: 1 },
          lineHeight: { unit: 'px', value: 24 },
        },
      })),
    });
    const tree: WebImportLayerTree = {
      assets: [],
      root: {
        kind: 'frame',
        name: 'grid',
        rect: { x: 0, y: 0, width: 768, height: 112 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        flow: {
          participation: 'flow',
          sizing: { horizontal: 'fill', vertical: 'hug' },
        },
        layout: {
          display: 'grid',
          direction: 'horizontal',
          wrap: true,
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: 'packed',
          gap: 16,
          counterGap: 16,
          padding: [20, 20, 20, 20],
          gridBasis: 220,
        },
        children: [card('first', 20), card('second', 268), card('third', 516)],
      },
    };
    const ir = await convertWebLayersToSourceIR(tree);
    expect(ir.warnings).toEqual([]);
    await finalizeSourceImport(doc, ir, { label: 'Import HTML' });
    const { graph } = context();
    const root = graph.getRootIds()[0]!;
    const cards = graph.getChildren(root);
    expect(cards.map((card) => graph.getChildren(card.id).length)).toEqual([
      1, 1, 1,
    ]);
    expect(
      JSON.stringify(
        textFragmentToPmJson(
          graph.getChildren(cards[0]!.id)[0]!.components.text!.doc,
        ),
      ),
    ).toContain('The complete paragraph is editable');
    const baseline = cards.map((card) => ({ ...card.components.transform }));
    resize(root, 768);
    cards.forEach((card, i) =>
      expect(graph.getNode(card.id)!.components.transform).toEqual(baseline[i]),
    );
    resize(root, 600);
    expect(
      cards.map((card) => graph.getNode(card.id)!.components.transform.width),
    ).toEqual([272, 272, 272]);
    expect(graph.getNode(cards[2]!.id)!.components.transform).toMatchObject({
      x: 20,
      y: 108,
    });
    resize(root, 375);
    expect(
      cards.map((card) => graph.getNode(card.id)!.components.transform.width),
    ).toEqual([335, 335, 335]);
    expect(
      cards.map(
        (card) => graph.getChildren(card.id)[0]!.components.transform.height,
      ),
    ).toEqual([48, 48, 48]);
    resize(root, 768);
    cards.forEach((card, i) =>
      expect(graph.getNode(card.id)!.components.transform).toEqual(baseline[i]),
    );
  });
});
