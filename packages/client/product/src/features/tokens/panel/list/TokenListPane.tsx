import { useCallback, useMemo } from 'react';
import { useSelectedScene } from '@/features/editor/core/hooks';
import {
  useOrderedSets,
  useTokenSetFilter,
} from '@/features/editor/core/tokens';
import { useAppliedTokenPaths } from '../../shared/hooks';
import { buildTokenSections } from '../domain/tokenSections';
import type { TokenEditorController } from '../editor/useTokenEditor';
import { useEffectiveTokens } from '../hooks/useEffectiveTokens';
import { TokenSections } from './TokenSections';
import type { TokenGroupActions, TokenSetOption } from './types';
import { useApplyMenuFor } from './useApplyMenuFor';
import { useTokenPillActions } from './useTokenPillActions';
import type { UseTokenPanelActions } from './useTokenPanelActions';

const MESSAGE = 'px-3 py-2 text-caption text-foreground-muted';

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
  const sections = useMemo(
    () => buildTokenSections(entries, query),
    [entries, query],
  );
  const { filterSetId } = useTokenSetFilter();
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
    <>
      {entries.length === 0 && trimmed === '' ? (
        <p className={MESSAGE}>
          {filterSetId !== null
            ? 'This set is empty'
            : // Only mounted when some Set holds Tokens, so an empty effective
              // list here means none of them apply under the active Themes.
              'No tokens apply under the active themes — pick a set to see them'}
        </p>
      ) : null}
      {sections.length === 0 && trimmed !== '' ? (
        <p className={MESSAGE}>{`No tokens match “${trimmed}”`}</p>
      ) : null}
      <TokenSections
        sections={sections}
        searching={trimmed !== ''}
        hasSelection={targets.length > 0}
        appliedPaths={appliedPaths}
        applyMenuFor={applyMenuFor}
        moveTargetsFor={moveTargetsFor}
        pathsInSet={pathsInSet}
        pillActions={pillActions}
        groupActions={groupActions}
        onCreate={(request) =>
          void editor.openCreate({
            type: request.type,
            prefix: request.prefix,
            anchor: request.anchor,
          })
        }
      />
    </>
  );
}
