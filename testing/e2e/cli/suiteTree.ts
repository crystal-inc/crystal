import type { SuiteName } from '../config/suites.ts';

export interface SuiteTreeGroup {
  readonly kind: 'group';
  readonly label: string;
  readonly children: readonly SuiteTreeNode[];
}

export interface SuiteTreeSuite {
  readonly kind: 'suite';
  readonly name: SuiteName;
  readonly children?: readonly SuiteTreeNode[];
}

export type SuiteTreeNode = SuiteTreeGroup | SuiteTreeSuite;

export const SUITE_TREE = [
  {
    kind: 'group',
    label: 'Current product',
    children: [
      {
        kind: 'suite',
        name: 'full',
        children: [
          {
            kind: 'suite',
            name: 'editor',
            children: [
              { kind: 'suite', name: 'components' },
              {
                kind: 'suite',
                name: 'creation',
                children: [{ kind: 'suite', name: 'smoke' }],
              },
              { kind: 'suite', name: 'tokens' },
            ],
          },
          { kind: 'suite', name: 'renderer' },
          { kind: 'suite', name: 'auth' },
          { kind: 'suite', name: 'teams' },
          { kind: 'suite', name: 'product-access' },
        ],
      },
    ],
  },
] as const satisfies readonly SuiteTreeNode[];

export interface FlatSuiteTreeGroup {
  readonly kind: 'group';
  readonly label: string;
  readonly depth: number;
}

export interface FlatSuiteTreeSuite {
  readonly kind: 'suite';
  readonly name: SuiteName;
  readonly depth: number;
  readonly ancestors: readonly SuiteName[];
}

export type FlatSuiteTreeEntry = FlatSuiteTreeGroup | FlatSuiteTreeSuite;

export function flattenSuiteTree(
  tree: readonly SuiteTreeNode[],
): readonly FlatSuiteTreeEntry[] {
  const entries: FlatSuiteTreeEntry[] = [];

  const visit = (
    nodes: readonly SuiteTreeNode[],
    depth: number,
    ancestors: readonly SuiteName[],
  ): void => {
    for (const node of nodes) {
      if (node.kind === 'group') {
        entries.push({ kind: 'group', label: node.label, depth });
        visit(node.children, depth + 1, ancestors);
        continue;
      }

      entries.push({
        kind: 'suite',
        name: node.name,
        depth,
        ancestors,
      });
      visit(node.children ?? [], depth + 1, [...ancestors, node.name]);
    }
  };

  visit(tree, 0, []);
  return entries;
}

export interface SuiteParentChildEdge {
  readonly parent: SuiteName;
  readonly child: SuiteName;
}

export function suiteParentChildEdges(
  tree: readonly SuiteTreeNode[],
): readonly SuiteParentChildEdge[] {
  const edges: SuiteParentChildEdge[] = [];

  const visit = (
    nodes: readonly SuiteTreeNode[],
    parent: SuiteName | undefined,
  ): void => {
    for (const node of nodes) {
      if (node.kind === 'group') {
        visit(node.children, parent);
        continue;
      }
      if (parent !== undefined) {
        edges.push({ parent, child: node.name });
      }
      visit(node.children ?? [], node.name);
    }
  };

  visit(tree, undefined);
  return edges;
}
