import { compareCodeUnits } from './conflicts';
import type { MaterializedVariable } from './types';
import { collectReferencedPaths } from './usage';

/** Reverse variable-reference graph with a deterministic, cycle-safe closure. */
export class VariableDependencyIndex {
  private readonly dependents = new Map<string, Set<string>>();

  rebuild(variables: Iterable<MaterializedVariable>): void {
    this.dependents.clear();
    for (const variable of variables) {
      for (const referencedPath of new Set(
        collectReferencedPaths(variable.value),
      )) {
        let paths = this.dependents.get(referencedPath);
        if (!paths) {
          paths = new Set();
          this.dependents.set(referencedPath, paths);
        }
        paths.add(variable.path);
      }
    }
  }

  getAffectedPaths(changedPaths: Iterable<string>): readonly string[] {
    const roots = [...new Set(changedPaths)];
    const visited = new Set(roots);
    const queue = [...roots];
    const result = [...roots];

    for (let index = 0; index < queue.length; index++) {
      const path = queue[index]!;
      const direct = [...(this.dependents.get(path) ?? [])].sort(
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
