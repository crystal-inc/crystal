import {
  createVariableId,
  type Variable,
  type VariableId,
  type VariableSet,
  type VariableStore,
} from '@repo/engine/variables';

export function setTestVariable(
  store: VariableStore,
  setId: string,
  path: string,
  variable: Variable,
): VariableId {
  const located = store.getVariableAtPath(setId, path);
  if (located.kind === 'VariablePathConflict') throw new Error(located.kind);
  const variableId = variable.id
    ?? (located.kind === 'Found' ? located.variableId : createVariableId());
  const result = store.setVariable(setId, variableId, {
    ...variable,
    id: variableId,
    setId,
    path,
    name: path,
  });
  if (!result.ok) throw new Error(result.reason);
  return variableId;
}

export function getTestVariable(
  store: VariableStore,
  setId: string,
  path: string,
): Variable | undefined {
  const located = store.getVariableAtPath(setId, path);
  return located.kind === 'Found' ? store.getVariable(located.variableId) : undefined;
}

export function addTestSet(store: VariableStore, set: VariableSet): void {
  const variables: Record<string, Variable> = {};
  for (const [legacyPath, variable] of Object.entries(set.variables)) {
    const path = variable.path ?? legacyPath;
    const variableId = variable.id ?? createVariableId();
    variables[variableId] = {
      ...variable,
      id: variableId,
      setId: set.id,
      path,
      name: path,
    };
  }
  store.addSet({ ...set, variables });
}
