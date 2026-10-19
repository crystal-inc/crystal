import { describe, expect, it } from 'vitest';
import {
  canonicalizeFlexState,
  autoLayoutPaintOrder,
  createAuthoredFlexState,
  resolveFlexLayout,
} from '@repo/engine/layout';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import { WorkspaceTesting } from '../../src/testing';
import { convertWebLayersToSourceIR } from '../../src/web-import/convertToSourceIR';
import { finalizeSourceImport } from '../../src/import/finalizeSourceImport';
import { convertWebLayers } from '../../src/web-import/convertWebLayers';

const box = (
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
): WebImportLayerNode => ({
  kind: 'rect',
  name,
  rect: { x, y, width, height },
  opacity: 1,
  fills: [],
  cornerRadius: 0,
});

describe('HTML capture auto-layout fidelity', () => {
  it('creates nested editable flex frames while preserving every captured box', async () => {
    const tree: WebImportLayerTree = {
      assets: [],
      root: {
        kind: 'frame',
        name: 'page',
        rect: { x: 0, y: 0, width: 800, height: 600 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'frame',
            name: 'row',
            rect: { x: 24, y: 16, width: 300, height: 60 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            children: [box('a', 7.25, 12, 40, 20), box('b', 55.625, 7, 80, 30)],
          },
          box('body', 24, 92.5, 300, 200),
        ],
      },
    };
    const result = await convertWebLayers(tree);
    expect(result.warnings).toEqual([]);
    for (const frame of result.nodes.filter(
      (node) => node.components.children && node.name !== '',
    )) {
      const children = result.nodes.filter(
        (child) => child.parentId === frame.id,
      );
      expect(frame.components.children!.flexLayout).toBeDefined();
      const state = createAuthoredFlexState(frame, children, {
        surface: 'test',
        revision: '1',
      })!;
      const resolved = resolveFlexLayout(canonicalizeFlexState(state).state);
      expect(resolved.diagnostics).toEqual([]);
      expect(resolved.container).toEqual(frame.components.transform);
      for (const child of children)
        expect(
          resolved.items.get(child.id) ?? child.components.transform,
        ).toEqual(child.components.transform);
      expect(
        children.every(
          (child) => child.components.layoutChild?.participation === 'flow',
        ),
      ).toBe(true);
    }
    const ir = await convertWebLayersToSourceIR(tree);
    const doc = await WorkspaceTesting.open({
      workspaceId: `html-layout-${crypto.randomUUID()}`,
    });
    try {
      await finalizeSourceImport(doc, ir, { label: 'Import HTML' });
      const graph = doc.getPages()[0]!.sceneGraph;
      for (const node of ir.pages[0]!.nodes) {
        expect(graph.getNode(node.id)!.components.transform).toEqual(
          node.components.transform,
        );
        expect(graph.getNode(node.id)!.components.children?.flexLayout).toEqual(
          node.components.children?.flexLayout,
        );
      }
    } finally {
      doc.destroy();
    }
    expect(
      result.nodes.map((node) => [
        node.name,
        node.components.transform.x,
        node.components.transform.y,
        node.components.transform.width,
        node.components.transform.height,
      ]),
    ).toEqual([
      ['page', 0, 0, 800, 600],
      ['row', 24, 16, 300, 60],
      ['a', 7.25, 12, 40, 20],
      ['b', 55.625, 7, 80, 30],
      ['body', 24, 92.5, 300, 200],
    ]);
  });
  it('does not use degenerate leaves removed by import cleanup as flow spacers', async () => {
    const tree: WebImportLayerTree = {
      assets: [],
      root: {
        kind: 'frame',
        name: 'page',
        rect: { x: 0, y: 0, width: 200, height: 100 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          box('first', 10, 10, 40, 30),
          box('removed', 60, 10, 0, 30),
          box('last', 70, 10, 40, 30),
        ],
      },
    };
    const ir = await convertWebLayersToSourceIR(tree);
    const doc = await WorkspaceTesting.open({
      workspaceId: `html-cleanup-${crypto.randomUUID()}`,
    });
    try {
      await finalizeSourceImport(doc, ir, { label: 'Import HTML' });
      const graph = doc.getPages()[0]!.sceneGraph;
      const root = graph.getNode(graph.getRootIds()[0]!)!;
      const children = graph.getChildren(root.id);
      expect(children.map((node) => node.name)).toEqual(['first', 'last']);
      const state = createAuthoredFlexState(root, children, {
        surface: 'test',
        revision: '1',
      })!;
      const resolved = resolveFlexLayout(canonicalizeFlexState(state).state);
      for (const child of children)
        expect(
          resolved.items.get(child.id) ?? child.components.transform,
        ).toEqual(child.components.transform);
    } finally {
      doc.destroy();
    }
  });
  it('persists inferred reversed grid order while preserving the original painter order', async () => {
    const tree: WebImportLayerTree = {
      assets: [],
      root: {
        kind: 'frame',
        name: 'page',
        rect: { x: 0, y: 0, width: 130, height: 120 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          box('bottom', 10, 55, 40, 30),
          box('right', 60, 15, 40, 30),
          box('left', 10, 15, 40, 30),
          box('badge', 90, 5, 15, 15),
        ],
      },
    };
    const ir = await convertWebLayersToSourceIR(tree);
    const doc = await WorkspaceTesting.open({
      workspaceId: `html-paint-${crypto.randomUUID()}`,
    });
    try {
      await finalizeSourceImport(doc, ir, { label: 'Import HTML' });
      const graph = doc.getPages()[0]!.sceneGraph;
      const root = graph.getNode(graph.getRootIds()[0]!)!;
      const children = graph.getChildren(root.id);
      expect(root.components.children!.flexLayout).toMatchObject({
        wrap: true,
        stacking: 'first-on-top',
      });
      expect(
        children.filter(
          (child) => child.components.layoutChild?.participation === 'flow',
        ),
      ).toHaveLength(3);
      expect(
        autoLayoutPaintOrder(
          root,
          children.map((node) => node.id),
        ).map((id) => graph.getNode(id)!.name),
      ).toEqual(['bottom', 'right', 'left', 'badge']);
      const state = createAuthoredFlexState(root, children, {
        surface: 'test',
        revision: '1',
      })!;
      const resolved = resolveFlexLayout(canonicalizeFlexState(state).state);
      for (const child of children)
        expect(
          resolved.items.get(child.id) ?? child.components.transform,
        ).toEqual(child.components.transform);
    } finally {
      doc.destroy();
    }
  });
});
