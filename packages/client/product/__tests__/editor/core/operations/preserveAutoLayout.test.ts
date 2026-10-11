import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SceneGeometryProjection,
  materializeSceneGeometry,
} from '@repo/renderer';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { autoLayoutPaintOrder } from '@repo/engine/layout';
import { removeAutoLayout } from '@/features/editor/core/operations/removeAutoLayout';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';

let doc: WorkspaceDoc;
beforeEach(async () => {
  doc = await WorkspaceTesting.open({
    workspaceId: `preserve-${crypto.randomUUID()}`,
  });
});
afterEach(() => doc.destroy());

function scene() {
  const page = doc.getPages()[0]!;
  return { doc, page, graph: page.sceneGraph };
}

describe('apply auto-layout preserves the authored snapshot', () => {
  it('keeps asymmetric padding, fractional gaps, centered children and the frame size in local rotated axes', async () => {
    const context = scene();
    const frame = createNode('frame', {
      transform: { x: 80, y: 50, width: 300, height: 200, rotation: 37 },
    });
    context.graph.addNode(frame);
    const a = createNode('rect', {
      transform: { x: 17.25, y: 20, width: 100, height: 20, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 7.25, y: 47.375, width: 120, height: 30, rotation: 0 },
    });
    context.graph.addNode(a, frame.id);
    context.graph.addNode(b, frame.id);
    context.graph.updateComponent(
      a.id,
      'transform',
      { x: 17.25, y: 20 },
      { preserveFractionalTransform: true },
    );
    context.graph.updateComponent(
      b.id,
      'transform',
      { x: 7.25, y: 47.375 },
      { preserveFractionalTransform: true },
    );
    const before = [frame, a, b].map((node) => ({
      ...context.graph.getNode(node.id)!.components.transform,
    }));

    expect((await applyAutoLayout({ nodeIds: [frame.id] }, context)).ok).toBe(
      true,
    );
    [frame, a, b].forEach((node, i) =>
      expect(context.graph.getNode(node.id)!.components.transform).toEqual(
        before[i],
      ),
    );
    expect(
      context.graph.getNode(frame.id)!.components.children!.flexLayout,
    ).toMatchObject({
      direction: 'vertical',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      alignment: { horizontal: 'center', vertical: 'start' },
      distribution: { gap: 7.375 },
      padding: { left: 7.25, right: 172.75, top: 20, bottom: 122.625 },
    });
    expect(
      context.graph.getNode(a.id)!.components.layoutChild?.participation,
    ).toBe('flow');
    expect(
      context.graph.getNode(b.id)!.components.layoutChild?.participation,
    ).toBe('flow');
  });

  it('keeps an overlay and hidden child in their original paint order and geometry', async () => {
    const context = scene();
    const frame = createNode('frame', {
      transform: { width: 200, height: 120 },
    });
    context.graph.addNode(frame);
    const specs = [
      { x: 10, y: 10, width: 50, height: 40 },
      { x: 48, y: -5, width: 25, height: 25 },
      { x: 80, y: 10, width: 50, height: 40 },
    ];
    const children = specs.map((transform) =>
      createNode('rect', { transform }),
    );
    const hidden = createNode('rect', {
      transform: { x: -100, y: 200, width: 400, height: 50 },
      appearance: { visible: false },
    });
    children.push(hidden);
    children.forEach((child) => context.graph.addNode(child, frame.id));
    const before = children.map((child) => ({
      ...context.graph.getNode(child.id)!.components.transform,
    }));
    await applyAutoLayout({ nodeIds: [frame.id] }, context);
    expect(context.graph.getChildIds(frame.id)).toEqual(
      children.map((child) => child.id),
    );
    children.forEach((child, i) =>
      expect(context.graph.getNode(child.id)!.components.transform).toEqual(
        before[i],
      ),
    );
    expect(
      context.graph.getNode(children[0]!.id)!.components.layoutChild
        ?.participation,
    ).toBe('flow');
    expect(
      context.graph.getNode(children[1]!.id)!.components.layoutChild
        ?.participation,
    ).toBe('absolute');
    expect(
      context.graph.getNode(children[2]!.id)!.components.layoutChild
        ?.participation,
    ).toBe('flow');
  });
  it('wraps fractional overlapping siblings without changing their geometry or paint order', async () => {
    const context = scene();
    const a = createNode('rect'),
      b = createNode('rect');
    context.graph.addNode(a);
    context.graph.addNode(b);
    context.graph.updateComponent(
      a.id,
      'transform',
      { x: 30.25, y: 9.5, width: 50.375, height: 40.125 },
      { preserveFractionalTransform: true },
    );
    context.graph.updateComponent(
      b.id,
      'transform',
      { x: 10.125, y: 19.75, width: 50.25, height: 40.5 },
      { preserveFractionalTransform: true },
    );
    const before = [a, b].map((node) =>
      getNodeWorldBounds(context.graph, node.id),
    );
    const result = await applyAutoLayout({ nodeIds: [b.id, a.id] }, context);
    expect(result.ok).toBe(true);
    const id = result.data!.frameIds[0]!;
    expect(context.graph.getChildIds(id)).toEqual([a.id, b.id]);
    [a, b].forEach((node, i) =>
      expect(getNodeWorldBounds(context.graph, node.id)).toEqual(before[i]),
    );
  });
  it('does not let intrinsic text metrics shift captured neighbours on first render', async () => {
    const context = scene();
    const ir = await convertWebLayersToSourceIR({
      assets: [],
      root: {
        kind: 'frame',
        name: 'page',
        rect: { x: 0, y: 0, width: 200, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'text',
            name: 'label',
            rect: { x: 10, y: 10, width: 40.25, height: 30 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            text: {
              measured: true,
              characters: 'Label',
              fontSize: 24,
              fontFamily: 'Inter',
              color: { r: 0, g: 0, b: 0, a: 1 },
            },
          },
          {
            kind: 'rect',
            name: 'next',
            rect: { x: 60.25, y: 10, width: 40, height: 30 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
          },
        ],
      },
    });
    await finalizeSourceImport(doc, ir, { label: 'Import HTML' });
    const root = context.graph.getRootIds()[0]!;
    const next = context.graph
      .getChildren(root)
      .find((node) => node.name === 'next')!;
    const before = { ...next.components.transform };
    const projection = new SceneGeometryProjection({
      textLayoutMetrics: {
        internFont: () => 0,
        measureText: (request) => ({
          revision: request.revision,
          logicalSize: { width: 40.25, height: 30 },
          firstLine: { blockSize: 30, baselineFromTop: 24 },
        }),
      },
    });
    materializeSceneGeometry(context.graph, [root], projection);
    expect(context.graph.getNode(next.id)!.components.transform).toEqual(
      before,
    );
    expect(context.graph.getNode(root)!.components.transform).toMatchObject({
      width: 200,
      height: 100,
    });
  });
  it('preserves painting through inferred reversal, removal and undo', async () => {
    const context = scene();
    const frame = createNode('frame', {
      transform: { width: 130, height: 120 },
    });
    context.graph.addNode(frame);
    const children = [
      { x: 10, y: 55, width: 40, height: 30 },
      { x: 60, y: 15, width: 40, height: 30 },
      { x: 10, y: 15, width: 40, height: 30 },
      { x: 20, y: 20, width: 15, height: 15 },
    ].map((transform) => createNode('rect', { transform }));
    children.forEach((node) => context.graph.addNode(node, frame.id));
    const order = children.map((node) => node.id);
    const geometry = children.map((node) => ({
      ...context.graph.getNode(node.id)!.components.transform,
    }));
    await applyAutoLayout({ nodeIds: [frame.id] }, context);
    expect(
      context.graph.getNode(frame.id)!.components.children!.flexLayout
        ?.stacking,
    ).toBe('first-on-top');
    expect(
      autoLayoutPaintOrder(
        context.graph.getNode(frame.id),
        context.graph.getChildIds(frame.id),
      ),
    ).toEqual(order);
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;
    await removeAutoLayout({ nodeIds: [frame.id] }, context);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
    expect(context.graph.getChildIds(frame.id)).toEqual(order);
    children.forEach((node, i) =>
      expect(context.graph.getNode(node.id)!.components.transform).toEqual(
        geometry[i],
      ),
    );
    await doc.undo.undoAsync();
    expect(
      autoLayoutPaintOrder(
        context.graph.getNode(frame.id),
        context.graph.getChildIds(frame.id),
      ),
    ).toEqual(order);
    expect(
      context.graph.getNode(frame.id)!.components.children!.flexLayout
        ?.stacking,
    ).toBe('first-on-top');
  });
});
