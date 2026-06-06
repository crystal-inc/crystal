import type { FigmaTreeNode } from '@/features/figma-import/buildTree';

export function treeNode(
  type: string,
  name: string,
  overrides: Partial<FigmaTreeNode['node']> = {},
  children: FigmaTreeNode[] = [],
): FigmaTreeNode {
  return {
    type,
    node: {
      name,
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      size: { x: 100, y: 100 },
      ...overrides,
    } as FigmaTreeNode['node'],
    children,
  };
}
