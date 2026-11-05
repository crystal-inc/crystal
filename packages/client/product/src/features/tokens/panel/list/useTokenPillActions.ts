import { useMemo } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useApplyToken, useUnbindToken } from '../../shared/hooks';
import type { EffectiveTokenEntry } from '../domain/effectiveTokens';
import type { TokenEditorController } from '../editor/useTokenEditor';
import type { TokenPillActions } from './types';
import type { UseTokenPanelActions } from './useTokenPanelActions';

async function copyTokenName(path: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(path);
    notify('Token name copied');
  } catch {
    notify('Could not copy the Token name', { severity: 'error' });
  }
}

/** The view's answer to every pill action (apply logic lives here, not in the pill). */
export function useTokenPillActions(
  editor: TokenEditorController,
  listActions: UseTokenPanelActions,
): TokenPillActions {
  const applyToken = useApplyToken();
  const unbindToken = useUnbindToken();
  const { openEdit } = editor;
  const { handleDuplicateToken, handleMoveToken, handleDeleteToken } =
    listActions;
  return useMemo(() => {
    const ref = (entry: EffectiveTokenEntry) => ({
      name: entry.token.path,
      type: entry.token.type,
    });
    return {
      apply: (entry) => void applyToken(ref(entry)),
      applyTo: (entry, item) => {
        if (item.fanout) {
          void applyToken(ref(entry), { targets: item.fanout });
        } else if (item.target) {
          const target = item.target;
          void applyToken(ref(entry), { target: () => target });
        }
      },
      unbind: (entry) => void unbindToken(ref(entry)),
      edit: (entry, anchor, trigger) =>
        void openEdit({
          setId: entry.setId,
          tokenId: entry.token.id,
          path: entry.token.path,
          anchor,
          trigger,
        }),
      duplicate: (entry) =>
        void handleDuplicateToken(entry.setId, entry.token.path),
      moveTo: (entry, setId) =>
        void handleMoveToken(entry.setId, entry.token.path, setId),
      remove: (entry) => void handleDeleteToken(entry.setId, entry.token.path),
      copyName: (entry) => void copyTokenName(entry.token.path),
    };
  }, [
    applyToken,
    unbindToken,
    openEdit,
    handleDuplicateToken,
    handleMoveToken,
    handleDeleteToken,
  ]);
}
