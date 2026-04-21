import {
  VariableStore,
  serializeVariableStore,
  deserializeVariableStore,
  flattenDTCG,
  type SerializedVariableStore,
  type VariableSet,
} from '@repo/engine/variables';
import { generateId } from '@repo/shared/utils/id';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { getHistoryManager } from '@/shared/history/useHistory';

export function exportVariables(): void {
  const { workspace } = useWorkspaceStore.getState();
  if (!workspace) return;

  const data = serializeVariableStore(workspace.variableStore);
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

export async function importVariables(file: File): Promise<ImportResult> {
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

  const store = useWorkspaceStore.getState();
  const obj = json as Record<string, unknown>;

  if (obj.sets && obj.modes && obj.collections) {
    try {
      const newStore = deserializeVariableStore(obj as SerializedVariableStore);
      getHistoryManager().capture('Import variables');
      store.replaceVariableStore(newStore.snapshot());
      return { ok: true };
    } catch (err) {
      return { ok: false, error: `Malformed variable-store file: ${(err as Error).message}` };
    }
  }

  try {
    const variables = flattenDTCG(obj);
    const name = file.name.replace(/\.(tokens\.json|tokens|json)$/, '') || 'Imported';
    const newSet: VariableSet = { id: generateId(), name, variables };

    const tempStore = new VariableStore();
    tempStore.addSet(newSet);
    getHistoryManager().capture('Import variables');
    store.replaceVariableStore(tempStore.snapshot());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Malformed DTCG tokens: ${(err as Error).message}` };
  }
}
