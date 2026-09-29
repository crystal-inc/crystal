import type { ReactNode } from 'react';
import type { TokenSetStatus } from '@repo/engine/tokens';
import {
  useActiveTokenThemes,
  useSetStatuses,
  useTokenActions,
  useTokenThemes,
} from '@/features/editor/core/tokens';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { runNotifiedAction } from '@/shared/runNotifiedAction';

export interface SetStatusChange {
  /** Resolves `true` when the status was written. */
  readonly change: (setId: string, next: TokenSetStatus) => Promise<boolean>;
  readonly confirmDialog: ReactNode;
}

/**
 * Change a Set's status BY HAND. Asserting a manual status is what tells the
 * document to stop deriving statuses from Themes, so it clears every active
 * Theme — and a click that silently switched Light / Acme off would be a
 * surprise. While Themes are active this asks first (spec §6).
 *
 * The status the Set already SHOWS is not a change: nothing is written and
 * nothing is asked.
 */
export function useSetStatusChange(): SetStatusChange {
  const { setTokenSetStatus } = useTokenActions();
  const statuses = useSetStatuses();
  const active = useActiveTokenThemes();
  const themes = useTokenThemes();
  const { confirm, element } = useConfirmDialog();

  const change = async (setId: string, next: TokenSetStatus) => {
    if (statuses.get(setId) === next) return false;
    const activeNames = [...active.values()].flatMap((themeId) => {
      const theme = themes.get(themeId);
      return theme ? [theme.name] : [];
    });
    if (activeNames.length > 0) {
      const ok = await confirm({
        title: 'Change set status',
        message: `Themes are active (${activeNames.join(', ')}). Changing a set's status by hand turns them off.`,
        confirmLabel: 'Change status',
        cancelLabel: 'Cancel',
      });
      if (!ok) return false;
    }
    return runNotifiedAction('change Token Set status', () =>
      setTokenSetStatus(setId, next),
    );
  };

  return { change, confirmDialog: element };
}
