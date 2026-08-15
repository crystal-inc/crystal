import {
  applyPreparedTokenStoreImport,
  prepareStandardTokenStoreImport,
  prepareTokenStoreImport,
  type PreparedTokenStoreImport,
  type TokenStoreDiagnostic,
  type TokenStoreImportMode,
} from '@repo/engine/tokens';
import type { PropertySourceResult } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import { WorkspaceActionRunner } from '../../mutations/WorkspaceActionRunner';
import { propagateAllValueSources } from '../values/propagateValueSources';

export interface TokenStoreWorkspaceImportInput {
  readonly format: 'native' | 'standard';
  readonly mode: TokenStoreImportMode;
  readonly input: unknown;
}

export type WorkspaceTokenStoreDiagnostic = TokenStoreDiagnostic | {
  readonly code: 'workspace-action-failed';
  readonly path: readonly [];
  readonly message: string;
};

export type TokenStoreWorkspaceImportResult =
  | {
      readonly ok: true;
      /** Derived, runtime-only diagnostics produced while re-resolving consumers. */
      readonly propertySourceResults: readonly PropertySourceResult[];
    }
  | {
      readonly ok: false;
      readonly diagnostics: readonly WorkspaceTokenStoreDiagnostic[];
    };

function danglingNodeThemeOverrides(
  doc: WorkspaceDoc,
  prepared: PreparedTokenStoreImport,
): readonly TokenStoreDiagnostic[] {
  if (prepared.mode !== 'replace') return [];
  const groups = new Map(
    prepared.plan.collections.map((group) => [group.id, group] as const),
  );
  const themes = new Map(
    prepared.plan.modes.map((theme) => [theme.id, theme] as const),
  );
  const diagnostics: TokenStoreDiagnostic[] = [];

  for (const page of doc.getPages()) {
    for (const node of page.sceneGraph.getAllNodes().values()) {
      const overrides = node.components.variableModeOverrides?.overrides;
      if (!overrides) continue;
      for (const [groupId, themeId] of Object.entries(overrides)) {
        const group = groups.get(groupId);
        const theme = themes.get(themeId);
        if (group && theme && group.modeIds.includes(themeId)) continue;
        diagnostics.push({
          code: 'dangling-relation',
          path: [
            'pages',
            page.id,
            'nodes',
            node.id,
            'themeOverrides',
            groupId,
          ],
          message: `Theme override '${groupId}' → '${themeId}' would dangle after replace`,
        });
      }
    }
  }
  return diagnostics;
}

/**
 * Fully preflight, then atomically commit, one canonical Token-store import.
 * Invalid input never opens a Workspace action and therefore cannot create an
 * undo item or a partial write.
 */
export async function importTokenStore(
  doc: WorkspaceDoc,
  input: TokenStoreWorkspaceImportInput,
): Promise<TokenStoreWorkspaceImportResult> {
  const prepared =
    input.format === 'native'
      ? prepareTokenStoreImport(doc.variableStore, input.input, input.mode)
      : prepareStandardTokenStoreImport(doc.variableStore, input.input, input.mode);
  if (!prepared.ok) return prepared;

  const sceneDiagnostics = danglingNodeThemeOverrides(doc, prepared.value);
  if (sceneDiagnostics.length > 0) {
    return { ok: false, diagnostics: sceneDiagnostics };
  }

  const runner = new WorkspaceActionRunner(doc, {
    ownerId: 'token-store-import',
  });
  const committed = await runner.run('Import Tokens', (mutation) => {
    const applied = applyPreparedTokenStoreImport(
      mutation.variables(),
      prepared.value,
    );
    if (!applied.ok) return applied;
    return {
      ok: true as const,
      propertySourceResults: propagateAllValueSources(doc, mutation),
    };
  });
  if (!committed.ok) {
    return {
      ok: false,
      diagnostics: [{
        code: 'workspace-action-failed',
        path: [],
        message: committed.error.message,
      }],
    };
  }
  return committed.value;
}
