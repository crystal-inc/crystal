/**
 * Derive a flat list of tree nodes from token paths within a single type.
 * Splits each path on `.`. Synthetic folder nodes are inserted for missing
 * parents (e.g. `color.primary` when no literal `color.primary` token
 * exists but `color.primary.500` does).
 *
 * Returns a depth-first flat list — each entry knows its `level` for
 * rendering indentation. Mirrors `setsTree.ts` but for dot-paths.
 *
 * At every level a folder's OWN Tokens come before its sub-folders; see
 * `emitFolder` for why the list cannot be read correctly the other way round.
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

interface FolderBuild {
  path: string;
  label: string;
  level: number;
  /** This folder's OWN Tokens, in the order they arrived. */
  leaves: TokensTreeLeaf[];
  /** Its sub-folders, in the order they were first needed. */
  folders: FolderBuild[];
  byLabel: Map<string, FolderBuild>;
}

function makeFolder(path: string, label: string, level: number): FolderBuild {
  return { path, label, level, leaves: [], folders: [], byLabel: new Map() };
}

/**
 * A folder's own Tokens first, then its sub-folders — each sub-folder read the
 * same way, all the way down.
 *
 * The order matters because the list has no rules or boxes: depth is said by
 * indentation alone, so a Token is read as belonging to whatever folder it
 * FOLLOWS. Emitting sub-folders first strands a parent's own Tokens after a
 * subtree that has nothing to do with them — `2color.400` printed under
 * `2color.primary` and read as one of its shades.
 *
 * Within each of the two runs the input order is kept, so this reorders only
 * across the folder/Token boundary and never within it.
 */
function emitFolder(folder: FolderBuild, out: TokensTreeNode[]): void {
  for (const leaf of folder.leaves) out.push(leaf);
  for (const child of folder.folders) {
    out.push({
      kind: 'folder',
      path: child.path,
      label: child.label,
      level: child.level,
    });
    emitFolder(child, out);
  }
}

export function buildTokensTree(
  entries: Array<[TokenId, string, Token]>,
): TokensTreeNode[] {
  const root = makeFolder('', '', -1);

  for (const [tokenId, path, token] of entries) {
    const segments = path.split('.').filter((s) => s.length > 0);
    if (segments.length === 0) {
      root.leaves.push({
        kind: 'leaf',
        tokenId,
        path,
        token,
        label: path,
        level: 0,
        parentPath: '',
      });
      continue;
    }

    let parent = root;
    for (let depth = 0; depth < segments.length - 1; depth++) {
      const label = segments[depth]!;
      let child = parent.byLabel.get(label);
      if (!child) {
        child = makeFolder(
          segments.slice(0, depth + 1).join('.'),
          label,
          depth,
        );
        parent.byLabel.set(label, child);
        parent.folders.push(child);
      }
      parent = child;
    }

    parent.leaves.push({
      kind: 'leaf',
      tokenId,
      path,
      token,
      label: segments[segments.length - 1]!,
      level: segments.length - 1,
      parentPath: segments.slice(0, segments.length - 1).join('.'),
    });
  }

  const out: TokensTreeNode[] = [];
  emitFolder(root, out);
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
