import {
  applyPreparedTokenStoreImport,
  prepareStandardTokenStoreImport,
  prepareTokenStoreImport,
  type PrepareTokenStoreImportResult,
  type PreparedTokenStoreImport,
  type TokenStoreDiagnostic,
  type TokenStoreImportMode,
  type PropertySourceResult,
} from '@repo/engine/tokens';
import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import { WorkspaceActionRunner } from '../../mutations/WorkspaceActionRunner';
import {
  captureValueSourceResolutions,
  propagateChangedValueSources,
  type ValueSourcePropagationOptions,
} from '../values/propagateValueSources';

export interface TokenStoreWorkspaceImportInput {
  readonly format: 'native' | 'standard';
  readonly mode: TokenStoreImportMode;
  readonly input: unknown;
}

export type WorkspaceTokenStoreDiagnostic =
  | TokenStoreDiagnostic
  | {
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

function danglingNodeTokenThemeOverrides(
  doc: WorkspaceDoc,
  prepared: PreparedTokenStoreImport,
): readonly TokenStoreDiagnostic[] {
  if (prepared.mode !== 'replace') return [];
  const groups = new Map(
    prepared.plan.themeGroups.map((group) => [group.id, group] as const),
  );
  const themes = new Map(
    prepared.plan.themes.map(
      (tokenTheme) => [tokenTheme.id, tokenTheme] as const,
    ),
  );
  const diagnostics: TokenStoreDiagnostic[] = [];

  for (const page of doc.getPages()) {
    for (const node of page.sceneGraph.getAllNodes().values()) {
      const overrides = node.components.themeOverrides?.overrides;
      if (!overrides) continue;
      for (const [groupId, themeId] of Object.entries(overrides)) {
        const group = groups.get(groupId);
        const tokenTheme = themes.get(themeId);
        if (group && tokenTheme && group.themeIds.includes(themeId)) continue;
        diagnostics.push({
          code: 'dangling-relation',
          path: ['pages', page.id, 'nodes', node.id, 'themeOverrides', groupId],
          message: `Theme override '${groupId}' → '${themeId}' would dangle after replace`,
        });
      }
    }
  }
  return diagnostics;
}

/**
 * The ONE Token-store import preflight: the engine's store-level preparation
 * plus the workspace's scene-level check that a replace leaves no node Theme
 * override dangling. Pure — nothing is written. `importTokenStore` commits
 * only what this accepts, and a preview built on it can therefore never offer
 * a mode the commit would refuse.
 */
export function prepareWorkspaceTokenStoreImport(
  doc: WorkspaceDoc,
  input: TokenStoreWorkspaceImportInput,
): PrepareTokenStoreImportResult {
  const prepared =
    input.format === 'native'
      ? prepareTokenStoreImport(doc.tokenStore, input.input, input.mode)
      : prepareStandardTokenStoreImport(
          doc.tokenStore,
          input.input,
          input.mode,
        );
  if (!prepared.ok) return prepared;
  const sceneDiagnostics = danglingNodeTokenThemeOverrides(doc, prepared.value);
  return sceneDiagnostics.length > 0
    ? { ok: false, diagnostics: sceneDiagnostics }
    : prepared;
}

/**
 * Fully preflight, then atomically commit, one canonical Token-store import.
 * Invalid input never opens a Workspace action and therefore cannot create an
 * undo item or a partial write.
 */
export async function importTokenStore(
  doc: WorkspaceDoc,
  input: TokenStoreWorkspaceImportInput,
  propagationOptions: ValueSourcePropagationOptions = {},
): Promise<TokenStoreWorkspaceImportResult> {
  const prepared = prepareWorkspaceTokenStoreImport(doc, input);
  if (!prepared.ok) return prepared;

  const runner = new WorkspaceActionRunner(doc, {
    ownerId: 'token-store-import',
  });
  const committed = await runner.run('Import Tokens', (mutation) => {
    const before = captureValueSourceResolutions(doc, propagationOptions);
    const applied = applyPreparedTokenStoreImport(
      mutation.tokens(),
      prepared.value,
    );
    if (!applied.ok) return applied;
    return {
      ok: true as const,
      propertySourceResults: propagateChangedValueSources(
        doc,
        mutation,
        before,
        propagationOptions,
      ),
    };
  });
  if (!committed.ok) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'workspace-action-failed',
          path: [],
          message: committed.error.message,
        },
      ],
    };
  }
  return committed.value;
}
