import { describe, it, expect } from 'vitest';
import { buildTree } from '@/features/figma-import/buildTree';

function makeNode(sessionID: number, localID: number, type: string, parentSession?: number, parentLocal?: number) {
  return {
    guid: { sessionID, localID },
    type,
    name: `node-${localID}`,
    parentIndex: parentSession != null
      ? { guid: { sessionID: parentSession, localID: parentLocal! }, position: String(localID).padStart(10, '0') }
      : undefined,
  } as any;
}

describe('buildTree', () => {
  it('groups children under parent nodes', () => {
    const nodes = [
      makeNode(0, 0, 'DOCUMENT'),
      makeNode(0, 1, 'CANVAS', 0, 0),
      makeNode(1, 1, 'FRAME', 0, 1),
      makeNode(1, 2, 'RECTANGLE', 1, 1),
    ];

    const tree = buildTree(nodes);

    expect(tree.type).toBe('DOCUMENT');
    expect(tree.children).toHaveLength(1);
    expect(tree.children[0].type).toBe('CANVAS');
    expect(tree.children[0].children).toHaveLength(1);
    expect(tree.children[0].children[0].type).toBe('FRAME');
    expect(tree.children[0].children[0].children).toHaveLength(1);
    expect(tree.children[0].children[0].children[0].type).toBe('RECTANGLE');
  });

  it('sorts children by position string', () => {
    const nodes = [
      makeNode(0, 0, 'DOCUMENT'),
      makeNode(0, 1, 'CANVAS', 0, 0),
      makeNode(1, 3, 'RECTANGLE', 0, 1),
      makeNode(1, 1, 'ELLIPSE', 0, 1),
      makeNode(1, 2, 'FRAME', 0, 1),
    ];

    const tree = buildTree(nodes);
    const canvas = tree.children[0];

    expect(canvas.children.map((c) => c.node.type)).toEqual(['ELLIPSE', 'FRAME', 'RECTANGLE']);
  });
});
