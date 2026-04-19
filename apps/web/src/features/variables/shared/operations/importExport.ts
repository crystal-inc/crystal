import {
  serializeVariableStore,
  deserializeVariableStore,
  flattenDTCG,
  type SerializedVariableStore,
  type VariableSet,
} from '@repo/engine/variables';
import { generateId } from '@repo/shared/utils/id';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';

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
  const json = JSON.parse(text);
  const store = useWorkspaceStore.getState();

  if (json.sets && json.themes && json.themeGroups) {
    // Full serialized variable store format
    const newStore = deserializeVariableStore(json as SerializedVariableStore);
    store.replaceVariableStore(newStore.snapshot());
  } else {
    // DTCG token file — import as a single set
    const variables = flattenDTCG(json);
    const name = file.name.replace(/\.(tokens\.json|tokens|json)$/, '') || 'Imported';

    const currentSets = store.workspace?.variableStore.getSets();
    if (currentSets) {
      for (const [id] of currentSets) store.removeVariableSet(id);
    }

    const newSet: VariableSet = { id: generateId(), name, variables };
    store.addVariableSet(newSet);
  }
}
