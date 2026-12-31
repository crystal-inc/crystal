import { useCallback, useMemo } from 'react';
import { useSelectedScene } from '@/features/editor/core/hooks';
import { useOrderedSets, useTokenVersion } from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useAppliedTokenPaths } from '../../shared/hooks';
import { buildTokenSections } from '../domain/tokenSections';
import type { TokenEditorController } from '../editor/useTokenEditor';
import { useEffectiveTokens } from '../hooks/useEffectiveTokens';
import { TokenListMenus } from './TokenListMenus';
import { TokenSections } from './TokenSections';
import type { TokenGroupActions, TokenSetOption } from './types';
import { useApplyMenuFor } from './useApplyMenuFor';
import { useTokenPillActions } from './useTokenPillActions';
import type { UseTokenPanelActions } from './useTokenPanelActions';

const MESSAGE = 'px-2 py-1.5 text-label text-app-label-muted';

/** The effective list (spec §4.2): Sections by type, filtered by the query. */
export function TokenListPane({
  query,
  editor,
  listActions,
}: {
  readonly query: string;
  readonly editor: TokenEditorController;
  readonly listActions: UseTokenPanelActions;
}) {
  const entries = useEffectiveTokens();
  const doc = useWorkspaceDoc();
  const version = useTokenVersion();
  const sections = useMemo(
    () =>
      buildTokenSections(
        entries,
        query,
        doc.tokenStore.getFlatResolutionContext(),
      ),
    // `version` stands in for the flat context, which is read, not subscribed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, query, doc, version],
  );
  const { targets } = useSelectedScene();
  const appliedPaths = useAppliedTokenPaths();
  const applyMenuFor = useApplyMenuFor();
  const orderedSets = useOrderedSets();
  const pillActions = useTokenPillActions(editor, listActions);

  const moveTargetsFor = useCallback(
    (setId: string): readonly TokenSetOption[] =>
      orderedSets
        .filter((set) => set.id !== setId)
        .map(({ id, name }) => ({ id, name })),
    [orderedSets],
  );
  const menus = useMemo(
    () => ({ applyMenuFor, moveTargetsFor }),
    [applyMenuFor, moveTargetsFor],
  );
  const pathsInSet = useCallback(
    (setId: string): readonly string[] =>
      [
        ...(orderedSets.find((set) => set.id === setId)?.tokens.values() ?? []),
      ].map((token) => token.path),
    [orderedSets],
  );
  const { handleRenameGroup, handleDuplicateGroup, handleDeleteGroup } =
    listActions;
  const groupActions = useMemo<TokenGroupActions>(
    () => ({
      rename: handleRenameGroup,
      duplicate: (setId, prefix) => void handleDuplicateGroup(setId, prefix),
      remove: (setId, prefix) => void handleDeleteGroup(setId, prefix),
    }),
    [handleRenameGroup, handleDuplicateGroup, handleDeleteGroup],
  );

  const trimmed = query.trim();
  return (
    <TokenListMenus value={menus}>
      {entries.length === 0 && trimmed === '' ? (
        <p className={MESSAGE}>No tokens apply. Switch theme or open Manage</p>
      ) : null}
      {sections.length === 0 && trimmed !== '' ? (
        <p className={MESSAGE}>{`No tokens match “${trimmed}”`}</p>
      ) : null}
      <TokenSections
        sections={sections}
        searching={trimmed !== ''}
        editingTokenId={
          editor.target?.mode === 'edit' ? editor.target.tokenId : null
        }
        hasSelection={targets.length > 0}
        appliedPaths={appliedPaths}
        pathsInSet={pathsInSet}
        pillActions={pillActions}
        groupActions={groupActions}
        onCreate={(request) =>
          void editor.openCreate({
            type: request.type,
            prefix: request.prefix,
            anchor: request.anchor,
            trigger: request.trigger,
          })
        }
      />
    </TokenListMenus>
  );
}
