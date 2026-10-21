import { hasMod } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { requestTabPalette } from '../editor-tabs/tabPalette';

export function useTabPaletteShortcut() {
  useKeyDown(
    (event) => {
      if (
        hasMod(event) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 't'
      ) {
        event.preventDefault();
        event.stopPropagation();
        requestTabPalette();
      }
    },
    true,
    true,
  );
}
