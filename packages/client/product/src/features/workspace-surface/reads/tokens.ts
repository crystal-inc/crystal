import type { WorkspaceDoc } from '@repo/workspace';
import type { TokenView, ThemeView } from '@repo/workspace/surface';

export function createTokenReads(doc: WorkspaceDoc) {
  const store = () => doc.tokenStore;
  const themes = () => doc.themeStore;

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
      // Through the ThemeStore, not the raw TokenStore shadow, so a consumer
      // of the surface is told exactly what the product's own UI is told. The
      // difference is an ORPHAN — a Theme naming a deleted Group — which the
      // ThemeStore withholds; handing one out here would give a plugin a Group
      // id that every follow-up call then fails to resolve. Divergence is
      // reported by `ThemeStore.integrityFailure()`, which is built for it.
      return [...themes().getThemes().values()].map((theme) => ({
        id: theme.id,
        themeGroupId: theme.groupId,
        name: theme.name,
      }));
    },

    async getActiveThemes(): Promise<Record<string, string>> {
      // Same store as `getThemes` above, for the same reason.
      const result: Record<string, string> = {};
      for (const [themeGroupId, themeId] of themes().getActiveThemes()) {
        result[themeGroupId] = themeId;
      }
      return result;
    },
  };
}
