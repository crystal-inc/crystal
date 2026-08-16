/**
 * Derive a flat list of tree nodes from token paths within a single type.
 * Splits each path on `.`. Synthetic folder nodes are inserted for missing
 * parents (e.g. `color.primary` when no literal `color.primary` token
 * exists but `color.primary.500` does).
 *
 * Returns a depth-first flat list — each entry knows its `level` for
 * rendering indentation. Mirrors `setsTree.ts` but for dot-paths.
 */

import type { Token, TokenId } from '@repo/engine/variables';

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
