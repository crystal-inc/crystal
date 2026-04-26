/**
 * Import/export variable files.
 *
 * Export serializes the active doc's VariableStore to DTCG JSON and
 * streams the file to the user's downloads. Import parses either a
 * full serialized-variable-store shape (older exports) or a DTCG token
 * tree (Tokens Studio format) and writes it into the doc.
 *
 * Imports wipe any existing sets/modes/collections and replace them with
 * the imported contents inside a single labeled transaction so Cmd+Z
 * reverts the whole operation.
 */

import {
  serializeVariableStore,
  deserializeIntoVariableStore,
  flattenDTCG,
  type SerializedVariableStore,
  type ImportReport,
} from '@repo/engine/variables';
import { generateId } from '@repo/shared/utils/id';
import type { WorkspaceDoc } from '@repo/workspace';
import { propagateVariableModeChange } from './propagation';

export function exportVariables(doc: WorkspaceDoc): void {
  const data = serializeVariableStore(doc.variableStore);
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = 'variables.tokens.json';
  a.click();
  URL.revokeObjectURL(url);
}

export type ImportResult =
  | { ok: true; report: ImportReport }
  | { ok: false; error: string };

/**
 * Replace the doc's variable store contents with `data` inside a single
 * labeled transaction. Existing sets/modes/collections are wiped first.
 * Returns the import report so the caller can surface skipped / migrated
 * tokens in the UI.
 */
function replaceAll(doc: WorkspaceDoc, data: SerializedVariableStore): ImportReport {
  const store = doc.variableStore;
  let report: ImportReport = { skipped: [], migrated: [] };
  doc.labeledTransact('Import variables', () => {
    for (const [id] of [...store.getSets()]) store.removeSet(id);
    for (const [id] of [...store.getVariableModes()]) store.removeVariableMode(id);
    for (const [id] of [...store.getVariableCollections()]) store.removeVariableCollection(id);
    store.clearAllActiveVariableModes();

    report = deserializeIntoVariableStore(store, data);
    propagateVariableModeChange(doc);
  });
  return report;
}

export async function importVariables(doc: WorkspaceDoc, file: File): Promise<ImportResult> {
  const text = await file.text();

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `Invalid JSON in ${file.name}: ${(err as Error).message}` };
  }

  if (typeof json !== 'object' || json === null) {
    return { ok: false, error: `${file.name} is not a JSON object` };
  }

  const obj = json as Record<string, unknown>;

  if (obj.sets && obj.modes && obj.collections) {
    try {
      const report = replaceAll(doc, obj as unknown as SerializedVariableStore);
      return { ok: true, report };
    } catch (err) {
      return { ok: false, error: `Malformed variable-store file: ${(err as Error).message}` };
    }
  }

  try {
    // Validate upfront so we fail before touching the doc. `replaceAll` will
    // re-flatten inside the transaction.
    flattenDTCG(obj);
    const name = file.name.replace(/\.(tokens\.json|tokens|json)$/, '') || 'Imported';
    const report = replaceAll(doc, {
      sets: { [generateId()]: { name, variables: obj } },
      modes: {},
      collections: {},
      activeModes: {},
    });
    return { ok: true, report };
  } catch (err) {
    return { ok: false, error: `Malformed DTCG tokens: ${(err as Error).message}` };
  }
}
