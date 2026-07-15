import { compareCodeUnits } from './conflicts';
import type { MaterializedVariable } from './types';
import { collectReferencedPaths } from './usage';

/** Reverse variable-reference graph with a deterministic, cycle-safe closure. */
export class VariableDependencyIndex {
  private readonly dependents = new Map<string, Map<string, number>>();
  private readonly entries = new Map<
    string,
    { readonly path: string; readonly references: readonly string[] }
  >();

  rebuild(variables: Iterable<MaterializedVariable>): void {
    this.dependents.clear();
    this.entries.clear();
    for (const variable of variables) this.upsert(variable);
  }

  upsert(variable: MaterializedVariable): void {
    this.remove(variable);
    const references = Object.freeze([
      ...new Set(collectReferencedPaths(variable.value)),
    ]);
    this.entries.set(entryKey(variable), { path: variable.path, references });
    for (const referencedPath of references) {
      let paths = this.dependents.get(referencedPath);
      if (!paths) {
        paths = new Map();
        this.dependents.set(referencedPath, paths);
      }
      paths.set(variable.path, (paths.get(variable.path) ?? 0) + 1);
    }
  }

  remove(variable: MaterializedVariable): void {
    const key = entryKey(variable);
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

function entryKey(variable: MaterializedVariable): string {
  return `${variable.setId.length}:${variable.setId}${variable.id.length}:${variable.id}`;
}
