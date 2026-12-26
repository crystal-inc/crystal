import type { WorkspaceDoc } from '@repo/workspace';

/**
 * Counts the token bindings a document goes through one by one: every reader of all of them
 * asks its public `valueSourceIndex` for the list, so the list's length is that reader's work.
 * Returns the running total.
 */
export function countBindingChecks(doc: WorkspaceDoc): () => number {
  const index = doc.valueSourceIndex;
  const listAll = index.getAllConsumers.bind(index);
  let checked = 0;
  index.getAllConsumers = () => {
    const bindings = listAll();
    checked += bindings.length;
    return bindings;
  };
  return () => checked;
}
