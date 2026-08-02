import type {
  MaterializedVariableSet,
  Variable,
  VariableId,
  VariableSet,
} from "@repo/engine/variables";

/**
 * Two shapes describe the same variable set:
 *
 * - the **portable** one a native resource bundle carries — keyed by PATH,
 *   with no identity fields, because identity is workspace-local and must not
 *   enter a content hash;
 * - the **canonical** one the store holds — keyed by `VariableId`, each record
 *   carrying its own `id` / `setId` / `path`.
 *
 * Both directions live here so hydration and the frozen-resource check can
 * never disagree about the mapping: whatever `identityKeyedVariableSet` writes
 * in must hash the same after `resourceVariablesFromSet` reads it back out.
 */

/**
 * Project a materialized set back to the portable, path-keyed record a
 * resource bundle hashes. Identity fields are dropped, not renamed — the wire
 * shape has no place for them.
 */
export function resourceVariablesFromSet(
  set: MaterializedVariableSet,
): Record<string, Variable> {
  const variables: Record<string, Variable> = {};
  for (const variable of set.variables.values()) {
    const { id: _id, setId: _setId, path, ...portable } = variable;
    variables[path] = portable;
  }
  return variables;
}

/** The whole portable set — what `hashNativeSceneResourceEntry` is fed. */
export function resourceShapeFromSet(set: MaterializedVariableSet): {
  id: string;
  name: string;
  variables: Record<string, Variable>;
} {
  return {
    id: set.id,
    name: set.name,
    variables: resourceVariablesFromSet(set),
  };
}

/**
 * Build a store-ready set from the portable, path-keyed record. `variableIds`
 * must hold one caller-allocated id per entry, in `Object.entries` order.
 */
export function identityKeyedVariableSet(
  setId: string,
  name: string,
  variablesByPath: Readonly<Record<string, Variable>>,
  variableIds: readonly VariableId[],
): VariableSet {
  const entries = Object.entries(variablesByPath);
  if (entries.length !== variableIds.length) {
    throw new Error(
      `Variable set "${setId}" needs ${entries.length} identities, got ${variableIds.length}`,
    );
  }
  return {
    id: setId,
    name,
    variables: Object.fromEntries(
      entries.map(([path, variable], position) => {
        const variableId = variableIds[position]!;
        return [variableId, { ...variable, id: variableId, setId, path }];
      }),
    ),
  };
}
