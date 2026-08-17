import type { WorkspaceDoc } from '@repo/workspace';
import type { TokenView, ThemeView } from '@repo/workspace/surface';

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

    async getThemes(): Promise<ThemeView[]> {
      // A Theme names the Group that owns it. Deriving that by scanning every
      // Group's `themeIds` would silently DROP a Theme whose two sides
      // disagree — which is the one state `groupId` exists to make visible.
      return [...store().getThemes().values()].map((theme) => ({
        id: theme.id,
        themeGroupId: theme.groupId,
        name: theme.name,
      }));
    },

    async getActiveThemes(): Promise<Record<string, string>> {
      const activeModes = store().getActiveThemes();
      const result: Record<string, string> = {};
      for (const [themeGroupId, themeId] of activeModes) {
        result[themeGroupId] = themeId;
      }
      return result;
    },
  };
}
