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
      out.push({
        kind: 'leaf',
        setId: set.id,
        label: set.name,
        level: 0,
        parentPath: '',
      });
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
