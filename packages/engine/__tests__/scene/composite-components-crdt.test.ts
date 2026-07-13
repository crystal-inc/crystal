import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { CONSTRAINTS, EXPORT_SETTINGS, LAYOUT_GRIDS } from '../../src/scene/keys';
import type { BaseNode, ExportSetting, LayoutGrid } from '../../src/nodes/types';

const ORIGIN = Symbol('composite-crdt-test');

function node(): BaseNode {
  return {
    id: 'n', type: 'frame', name: 'n', parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

function peersWithLegacy(key: string, value: unknown) {
  const leftDoc = new Y.Doc();
  const leftNodes = leftDoc.getMap<Y.Map<unknown>>('nodes');
  const left = new SceneGraph(leftDoc, leftNodes, ORIGIN);
  left.addNode(node());
  leftDoc.transact(() => leftNodes.get('n')!.set(key, value));
  const rightDoc = new Y.Doc();
  Y.applyUpdate(rightDoc, Y.encodeStateAsUpdate(leftDoc));
  const rightNodes = rightDoc.getMap<Y.Map<unknown>>('nodes');
  const right = new SceneGraph(rightDoc, rightNodes, ORIGIN);
  return { leftDoc, left, rightDoc, right };
}

function sync(leftDoc: Y.Doc, rightDoc: Y.Doc): void {
  const leftUpdate = Y.encodeStateAsUpdate(leftDoc);
  const rightUpdate = Y.encodeStateAsUpdate(rightDoc);
  Y.applyUpdate(leftDoc, rightUpdate);
  Y.applyUpdate(rightDoc, leftUpdate);
}

describe('composite component CRDT migration', () => {
  it('merges concurrent edits to distinct legacy constraint axes', () => {
    const p = peersWithLegacy(CONSTRAINTS, { horizontal: 'min', vertical: 'min' });
    p.left.updateComponent('n', 'constraints', { horizontal: 'max' });
    p.right.updateComponent('n', 'constraints', { vertical: 'scale' });
    sync(p.leftDoc, p.rightDoc);
    expect(p.left.getNode('n')?.components.constraints).toEqual({ horizontal: 'max', vertical: 'scale' });
    expect(p.right.getNode('n')?.components.constraints).toEqual({ horizontal: 'max', vertical: 'scale' });
  });

  it('migrates stable grid rows and merges edits to distinct existing rows', () => {
    const base = (pattern: 'columns' | 'rows'): LayoutGrid => ({
      pattern, visible: true, color: { r: 0, g: 0, b: 0, a: 0.1 },
      count: 4, size: 20, gutter: 8, margin: 10, alignment: 'stretch',
    });
    const columns = base('columns');
    const rows = base('rows');
    const p = peersWithLegacy(LAYOUT_GRIDS, { grids: [columns, rows] });
    p.left.updateComponent('n', 'layoutGrids', { grids: [{ ...columns, count: 12 }, rows] });
    p.right.updateComponent('n', 'layoutGrids', { grids: [columns, { ...rows, gutter: 24 }] });
    sync(p.leftDoc, p.rightDoc);
    for (const graph of [p.left, p.right]) {
      expect(graph.getNode('n')?.components.layoutGrids?.grids).toEqual([
        { ...columns, count: 12 }, { ...rows, gutter: 24 },
      ]);
    }
  });

  it('migrates stable export rows and merges edits to distinct existing rows', () => {
    const png: ExportSetting = { format: 'png', scale: 1, suffix: '' };
    const svg: ExportSetting = { format: 'svg', scale: 1, suffix: '', contentsOnly: false };
    const p = peersWithLegacy(EXPORT_SETTINGS, [png, svg]);
    p.left.updateComponent('n', 'exportSettings', { settings: [{ ...png, scale: 2 }, svg] });
    p.right.updateComponent('n', 'exportSettings', { settings: [png, { ...svg, contentsOnly: true }] });
    sync(p.leftDoc, p.rightDoc);
    for (const graph of [p.left, p.right]) {
      expect(graph.getNode('n')?.components.exportSettings?.settings).toEqual([
        { ...png, scale: 2 }, { ...svg, contentsOnly: true },
      ]);
    }
  });

  it('persists a pure reorder of otherwise unchanged grid and export rows', () => {
    const grid = (pattern: 'columns' | 'rows'): LayoutGrid => ({
      pattern, visible: true, color: { r: 0, g: 0, b: 0, a: 0.1 },
      count: 4, size: 20, gutter: 8, margin: 10, alignment: 'stretch',
    });
    const columns = grid('columns');
    const rows = grid('rows');
    const grids = peersWithLegacy(LAYOUT_GRIDS, { grids: [columns, rows] });
    grids.left.updateComponent('n', 'layoutGrids', { grids: [rows, columns] });
    expect(grids.left.getNode('n')?.components.layoutGrids?.grids).toEqual([rows, columns]);

    const png: ExportSetting = { format: 'png', scale: 1, suffix: '' };
    const svg: ExportSetting = { format: 'svg', scale: 1, suffix: '' };
    const exports = peersWithLegacy(EXPORT_SETTINGS, [png, svg]);
    exports.left.updateComponent('n', 'exportSettings', { settings: [svg, png] });
    expect(exports.left.getNode('n')?.components.exportSettings?.settings).toEqual([svg, png]);
  });
});
