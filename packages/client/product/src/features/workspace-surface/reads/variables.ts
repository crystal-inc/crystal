import type { WorkspaceDoc } from '@repo/workspace';
import type { TokenView, ModeView } from '@repo/workspace/surface';

export function createTokenReads(doc: WorkspaceDoc) {
  const store = () => doc.tokenStore;

  return {
    async getTokens(setId?: string): Promise<TokenView[]> {
      const tokenStore = store();
      const result: TokenView[] = [];

      if (setId !== undefined) {
        const set = tokenStore.getSet(setId);
        if (!set) return [];
        for (const token of set.tokens.values()) {
          if (!token.id) continue;
          const path = token.path ?? token.name;
          result.push({
            tokenId: token.id,
            setId,
            path,
            name: token.name,
            type: token.type,
            value: token.value,
          });
        }
      } else {
        for (const [sid, set] of tokenStore.getSets()) {
          for (const token of set.tokens.values()) {
            if (!token.id) continue;
            const path = token.path ?? token.name;
            result.push({
              tokenId: token.id,
              setId: sid,
              path,
              name: token.name,
              type: token.type,
              value: token.value,
            });
          }
        }
      }

      return result;
    },

    async getToken(setId: string, path: string): Promise<TokenView | null> {
      const located = store().getTokenAtPath(setId, path);
      if (located.kind !== 'Found') return null;
      const token = store().getToken(located.tokenId);
      if (!token) return null;
      return {
        tokenId: located.tokenId,
        setId,
        path,
        name: token.name,
        type: token.type,
        value: token.value,
      };
    },

    async getModes(): Promise<ModeView[]> {
      const modes = store().getThemes();
      const result: ModeView[] = [];
      for (const [, mode] of modes) {
        // Modes belong to collections; find their collection id
        for (const [collectionId, collection] of store().getThemeGroups()) {
          if (collection.themeIds.includes(mode.id)) {
            result.push({ id: mode.id, collectionId, name: mode.name });
            break;
          }
        }
      }
      return result;
    },

    async getActiveModes(): Promise<Record<string, string>> {
      const activeModes = store().getActiveThemes();
      const result: Record<string, string> = {};
      for (const [collectionId, modeId] of activeModes) {
        result[collectionId] = modeId;
      }
      return result;
    },
  };
}
