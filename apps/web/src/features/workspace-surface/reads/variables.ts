import type { WorkspaceDoc } from '@repo/workspace';
import type { VariableView, ModeView } from '@repo/workspace/surface';

export function createVariableReads(doc: WorkspaceDoc) {
  const store = () => doc.variableStore;

  return {
    async getVariables(setId?: string): Promise<VariableView[]> {
      const variableStore = store();
      const result: VariableView[] = [];

      if (setId !== undefined) {
        const set = variableStore.getSet(setId);
        if (!set) return [];
        for (const [path, variable] of Object.entries(set.variables)) {
          result.push({
            setId,
            path,
            name: variable.name,
            type: variable.type,
            value: variable.value,
          });
        }
      } else {
        for (const [sid, set] of variableStore.getSets()) {
          for (const [path, variable] of Object.entries(set.variables)) {
            result.push({
              setId: sid,
              path,
              name: variable.name,
              type: variable.type,
              value: variable.value,
            });
          }
        }
      }

      return result;
    },

    async getVariable(setId: string, path: string): Promise<VariableView | null> {
      const variable = store().getVariable(setId, path);
      if (!variable) return null;
      return {
        setId,
        path,
        name: variable.name,
        type: variable.type,
        value: variable.value,
      };
    },

    async getModes(): Promise<ModeView[]> {
      const modes = store().getVariableModes();
      const result: ModeView[] = [];
      for (const [, mode] of modes) {
        // Modes belong to collections; find their collection id
        for (const [collectionId, collection] of store().getVariableCollections()) {
          if (collection.modeIds.includes(mode.id)) {
            result.push({ id: mode.id, collectionId, name: mode.name });
            break;
          }
        }
      }
      return result;
    },

    async getActiveModes(): Promise<Record<string, string>> {
      const activeModes = store().getActiveVariableModes();
      const result: Record<string, string> = {};
      for (const [collectionId, modeId] of activeModes) {
        result[collectionId] = modeId;
      }
      return result;
    },
  };
}
