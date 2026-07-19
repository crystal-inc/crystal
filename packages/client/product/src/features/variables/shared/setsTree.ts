/**
 * Derive a flat list of tree nodes from set paths.
 * Splits each set name on `/`. Synthetic folder nodes are inserted for
 * missing parents (e.g. `colors/light` when no literal `colors` set exists).
 *
 * Returns a depth-first flat list — each entry knows its `level` for
 * rendering indentation (5px per level).
 *
 * Tree ORDER follows the input order: leaves keep their original position;
 * folder headers appear immediately above the first leaf that needs them.
 */
import type { SelectNode, SelectGroup } from '@repo/ui-kit/inputs/Select';

export interface SetsTreeLeaf {
  kind: 'leaf';
  setId: string;
  label: string;
  level: number;
  parentPath: string; // e.g. 'colors', or '' at root
}

export interface SetsTreeFolder {
  kind: 'folder';
  path: string; // e.g. 'colors' or 'ui/buttons'
  label: string; // last segment, e.g. 'buttons'
  level: number;
}

export type SetsTreeNode = SetsTreeLeaf | SetsTreeFolder;

export function buildSetsTree(
  sets: Array<{ id: string; name: string }>,
): SetsTreeNode[] {
  const out: SetsTreeNode[] = [];
  const seenFolders = new Set<string>();

  for (const set of sets) {
    const segments = set.name.split('/').filter((s) => s.length > 0);
    if (segments.length === 0) {
      // Defensive: treat empty-name set as root-level leaf with literal name.
      out.push({ kind: 'leaf', setId: set.id, label: set.name, level: 0, parentPath: '' });
      continue;
    }

    // Emit synthetic folders for each missing parent path.
    for (let depth = 0; depth < segments.length - 1; depth++) {
      const path = segments.slice(0, depth + 1).join('/');
      if (!seenFolders.has(path)) {
        seenFolders.add(path);
        out.push({
          kind: 'folder',
          path,
          label: segments[depth]!,
          level: depth,
        });
      }
    }

    const leafLabel = segments[segments.length - 1]!;
    const parentPath = segments.slice(0, segments.length - 1).join('/');
    out.push({
      kind: 'leaf',
      setId: set.id,
      label: leafLabel,
      level: segments.length - 1,
      parentPath,
    });
  }

  return out;
}

/**
 * Build a NESTED option tree for the custom `<Select>` from set names — the
 * same `/`-splitting convention as `buildSetsTree` (the manager's sidebar tree),
 * shaped as `SelectNode[]` with arbitrarily deep groups (a native `<select>`
 * caps at one `<optgroup>` level; the custom Select doesn't). A set named
 * `a/b/c` nests under groups `a` → `b`, leaf labelled `c`. Input order is
 * preserved; a shared prefix reuses its group. A set literally named like a
 * folder (`colors` alongside `colors/light`) becomes a sibling leaf of that
 * group — mirroring `buildSetsTree`.
 */
export function buildSetSelectTree(
  sets: readonly { id: string; name: string }[],
): SelectNode[] {
  const root: SelectNode[] = [];
  const groups = new Map<string, SelectGroup>();

  const childrenOf = (parentPath: string): SelectNode[] =>
    parentPath === '' ? root : (groups.get(parentPath)?.options ?? root);

  for (const set of sets) {
    const segments = set.name.split('/').filter((s) => s.length > 0);
    if (segments.length === 0) {
      root.push({ value: set.id, label: set.name });
      continue;
    }
    // Create a group for each ancestor folder (parents before children).
    for (let depth = 0; depth < segments.length - 1; depth++) {
      const path = segments.slice(0, depth + 1).join('/');
      if (!groups.has(path)) {
        const group: SelectGroup = { label: segments[depth]!, options: [] };
        groups.set(path, group);
        childrenOf(segments.slice(0, depth).join('/')).push(group);
      }
    }
    const parentPath = segments.slice(0, segments.length - 1).join('/');
    childrenOf(parentPath).push({ value: set.id, label: segments[segments.length - 1]! });
  }

  return root;
}
