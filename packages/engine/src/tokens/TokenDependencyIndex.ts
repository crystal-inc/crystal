import { compareCodeUnits } from './conflicts';
import type { MaterializedToken } from './types';
import { collectReferencedPaths } from './usage';

/** Reverse token-reference graph with a deterministic, cycle-safe closure. */
export class TokenDependencyIndex {
  private readonly dependents = new Map<string, Map<string, number>>();
  private readonly entries = new Map<
    string,
    { readonly path: string; readonly references: readonly string[] }
  >();

  rebuild(tokens: Iterable<MaterializedToken>): void {
    this.dependents.clear();
    this.entries.clear();
    for (const token of tokens) this.upsert(token);
  }

  upsert(token: MaterializedToken): void {
    this.remove(token);
    const references = Object.freeze([
      ...new Set(collectReferencedPaths(token.value)),
    ]);
    this.entries.set(entryKey(token), { path: token.path, references });
    for (const referencedPath of references) {
      let paths = this.dependents.get(referencedPath);
      if (!paths) {
        paths = new Map();
        this.dependents.set(referencedPath, paths);
      }
      paths.set(token.path, (paths.get(token.path) ?? 0) + 1);
    }
  }

  remove(token: MaterializedToken): void {
    const key = entryKey(token);
    const previous = this.entries.get(key);
    if (!previous) return;
    this.entries.delete(key);
    for (const referencedPath of previous.references) {
      const paths = this.dependents.get(referencedPath);
      if (!paths) continue;
      const count = paths.get(previous.path) ?? 0;
      if (count <= 1) paths.delete(previous.path);
      else paths.set(previous.path, count - 1);
      if (paths.size === 0) this.dependents.delete(referencedPath);
    }
  }

  getAffectedPaths(changedPaths: Iterable<string>): readonly string[] {
    const roots = [...new Set(changedPaths)];
    const visited = new Set(roots);
    const queue = [...roots];
    const result = [...roots];

    for (let index = 0; index < queue.length; index++) {
      const path = queue[index]!;
      const direct = [...(this.dependents.get(path)?.keys() ?? [])].sort(
        compareCodeUnits,
      );
      for (const dependent of direct) {
        if (visited.has(dependent)) continue;
        visited.add(dependent);
        queue.push(dependent);
        result.push(dependent);
      }
    }
    return Object.freeze(result);
  }
}

function entryKey(token: MaterializedToken): string {
  return `${token.setId.length}:${token.setId}${token.id.length}:${token.id}`;
}
