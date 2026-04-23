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
  VariableStore as EngineVariableStore,
  serializeVariableStore,
  deserializeVariableStore,
  flattenDTCG,
  type SerializedVariableStore,
  type VariableSet,
} from '@repo/engine/variables';
import { generateId } from '@repo/shared/utils/id';
import type { WorkspaceDoc, VariableStore } from '@repo/workspace';
import { propagateVariableModeChange } from './propagation';

/** Build a plain legacy-engine VariableStore from the new Y-backed store.
 *  Used only to drive `serializeVariableStore`, which is written against
 *  the legacy shape. */
function toEngineStore(store: VariableStore): EngineVariableStore {
  const engine = new EngineVariableStore();
  for (const [, set] of store.getSets()) engine.addSet(structuredClone(set));
  for (const [, mode] of store.getVariableModes()) engine.addVariableMode(structuredClone(mode));
  for (const [, collection] of store.getVariableCollections()) engine.addVariableCollection(structuredClone(collection));
  for (const [collectionId, modeId] of store.getActiveVariableModes()) {
    engine.setActiveVariableMode(collectionId, modeId);
  }
  for (const setId of store.getSetOrder()) {
    engine.setSetStatus(setId, store.getSetStatus(setId));
  }
  engine.setBaseFontSize(store.getBaseFontSize());
  return engine;
}

export function exportVariables(doc: WorkspaceDoc): void {
  const engine = toEngineStore(doc.variableStore);
  const data = serializeVariableStore(engine);
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = 'variables.tokens.json';
  a.click();
  URL.revokeObjectURL(url);
}

export type ImportResult = { ok: true } | { ok: false; error: string };

/**
 * Replace the doc's variable store with `newStore` inside a single labeled
 * transaction. Existing sets/modes/collections are wiped first.
 */
function replaceAll(doc: WorkspaceDoc, newStore: EngineVariableStore): void {
  const store = doc.variableStore;
  doc.labeledTransact('Import variables', () => {
    // Clear existing state
    for (const [id] of [...store.getSets()]) store.removeSet(id);
    for (const [id] of [...store.getVariableModes()]) store.removeVariableMode(id);
    for (const [id] of [...store.getVariableCollections()]) store.removeVariableCollection(id);
    store.clearAllActiveVariableModes();

    // Write new content
    for (const [, set] of newStore.getSets()) store.addSet(structuredClone(set));
    for (const [, mode] of newStore.getVariableModes()) store.addVariableMode(structuredClone(mode));
    for (const [, collection] of newStore.getVariableCollections()) {
      store.addVariableCollection(structuredClone(collection));
    }
    for (const [collectionId, modeId] of newStore.getActiveVariableModes()) {
      store.setActiveVariableMode(collectionId, modeId);
    }
    for (const setId of newStore.getSetOrder()) {
      const status = newStore.getSetStatus(setId);
      if (status !== 'enabled') store.setSetStatus(setId, status);
    }
    store.setBaseFontSize(newStore.getBaseFontSize());
    propagateVariableModeChange(doc);
  });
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
      const newStore = deserializeVariableStore(obj as unknown as SerializedVariableStore);
      replaceAll(doc, newStore);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: `Malformed variable-store file: ${(err as Error).message}` };
    }
  }

  try {
    const variables = flattenDTCG(obj);
    const name = file.name.replace(/\.(tokens\.json|tokens|json)$/, '') || 'Imported';
    const newSet: VariableSet = { id: generateId(), name, variables };
    const tempStore = new EngineVariableStore();
    tempStore.addSet(newSet);
    replaceAll(doc, tempStore);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Malformed DTCG tokens: ${(err as Error).message}` };
  }
}
