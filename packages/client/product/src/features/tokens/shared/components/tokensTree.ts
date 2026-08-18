/**
 * Derive a flat list of tree nodes from token paths within a single type.
 * Splits each path on `.`. Synthetic folder nodes are inserted for missing
 * parents (e.g. `color.primary` when no literal `color.primary` token
 * exists but `color.primary.500` does).
 *
 * Returns a depth-first flat list — each entry knows its `level` for
 * rendering indentation. Mirrors `setsTree.ts` but for dot-paths.
 */

import type { Token, TokenId } from '@repo/engine/tokens';

export interface TokensTreeLeaf {
  kind: 'leaf';
  path: string;
  tokenId: TokenId;
  token: Token;
  label: string;
  level: number;
  parentPath: string;
}

export interface TokensTreeFolder {
  kind: 'folder';
  path: string;
  label: string;
  level: number;
}

export type TokensTreeNode = TokensTreeLeaf | TokensTreeFolder;

export function buildTokensTree(
  entries: Array<[TokenId, string, Token]>,
): TokensTreeNode[] {
  const out: TokensTreeNode[] = [];
  const seenFolders = new Set<string>();

  for (const [tokenId, path, token] of entries) {
    const segments = path.split('.').filter((s) => s.length > 0);
    if (segments.length === 0) {
      out.push({ kind: 'leaf', tokenId, path, token, label: path, level: 0, parentPath: '' });
      continue;
    }

    for (let depth = 0; depth < segments.length - 1; depth++) {
      const folderPath = segments.slice(0, depth + 1).join('.');
      if (!seenFolders.has(folderPath)) {
        seenFolders.add(folderPath);
        out.push({
          kind: 'folder',
          path: folderPath,
          label: segments[depth]!,
          level: depth,
        });
      }
    }

    const leafLabel = segments[segments.length - 1]!;
    const parentPath = segments.slice(0, segments.length - 1).join('.');
    out.push({
      kind: 'leaf',
      tokenId,
      path,
      token,
      label: leafLabel,
      level: segments.length - 1,
      parentPath,
    });
  }

  return out;
}

/**
 * A run of Tokens that sit together under the same folder, or one folder
 * header. Rendering the flat tree band-by-band is what lets the Tokens in a
 * run be laid out BESIDE each other while their folder headers stay full-width
 * rules above them.
 */
export type TokensTreeBand =
  | { kind: 'folder'; node: TokensTreeFolder }
  | { kind: 'leaves'; nodes: TokensTreeLeaf[]; level: number };

/**
 * Group a depth-first tree into bands: every maximal run of adjacent leaves
 * becomes one band, and each folder its own.
 *
 * Adjacency in the flat list already means "same parent, nothing between them"
 * — a nested folder interrupts the run, which is exactly where a new row
 * should start. So the grouping needs no extra rule about depth: it reads the
 * order the tree already put things in.
 */
export function groupTokensTreeIntoBands(
  nodes: readonly TokensTreeNode[],
): TokensTreeBand[] {
  const bands: TokensTreeBand[] = [];

  for (const node of nodes) {
    if (node.kind === 'folder') {
      bands.push({ kind: 'folder', node });
      continue;
    }
    const last = bands.at(-1);
    if (last?.kind === 'leaves' && last.level === node.level) {
      last.nodes.push(node);
    } else {
      bands.push({ kind: 'leaves', nodes: [node], level: node.level });
    }
  }

  return bands;
}
