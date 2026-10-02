import { useCallback } from 'react';
import { useKeyDown } from '@repo/shared/react';
import { matchesShortcut, type KeyCombo } from '@/shared/utils/keyboard';
import { useOpenSettings } from './useOpenSettings';

export const SETTINGS_SHORTCUT = {
  key: ',',
  modifiers: ['ctrl'],
} satisfies KeyCombo;

/** Registered once inside the signed-in product, across all its routes. */
export function useSettingsShortcut() {
  const openSettings = useOpenSettings();
  useKeyDown(
    useCallback(
      (event: KeyboardEvent) => {
        if (
          event.defaultPrevented ||
          event.repeat ||
          !matchesShortcut(event, SETTINGS_SHORTCUT)
        ) {
          return;
        }
        event.preventDefault();
        openSettings();
      },
      [openSettings],
    ),
  );
}
