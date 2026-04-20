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

export async function importVariables(file: File): Promise<void> {
  const text = await file.text();

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    console.warn('[importVariables] Invalid JSON file:', file.name);
    return;
  }

  if (typeof json !== 'object' || json === null) return;

  const store = useWorkspaceStore.getState();
  const obj = json as Record<string, unknown>;

  if (obj.sets && obj.modes && obj.collections) {
    // Full serialized variable store format — atomic replace
    try {
      const newStore = deserializeVariableStore(obj as SerializedVariableStore);
      getHistoryManager().capture('Import variables');
      store.replaceVariableStore(newStore.snapshot());
    } catch {
      console.warn('[importVariables] Failed to parse variable store:', file.name);
    }
  } else {
    // DTCG token file — import as a single set, atomic replace via snapshot
    try {
      const variables = flattenDTCG(obj);
      const name = file.name.replace(/\.(tokens\.json|tokens|json)$/, '') || 'Imported';
      const newSet: VariableSet = { id: generateId(), name, variables };

      const tempStore = new VariableStore();
      tempStore.addSet(newSet);
      getHistoryManager().capture('Import variables');
      store.replaceVariableStore(tempStore.snapshot());
    } catch {
      console.warn('[importVariables] Failed to parse DTCG tokens:', file.name);
    }
  }
}
