import { useMountEffect } from '@repo/shared/react';
import { requestTabPalette } from '../editor-tabs/tabPalette';
export function useTabPaletteShortcut() {
  useMountEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 't'
      ) {
        event.preventDefault();
        event.stopPropagation();
        requestTabPalette();
      }
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  });
}
