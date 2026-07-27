import { TitlebarControls } from './TitlebarControls';

/**
 * Compact titlebar controls shown while the sidebar is collapsed. Floats over
 * the shell — the expanded sidebar renders the same cluster inline, so both
 * states share one implementation.
 */
export function WorkspacePill() {
  return (
    <TitlebarControls
      position='fixed'
      data-testid='collapsed-titlebar-controls'
    />
  );
}
