import { Glass } from '@repo/ui-kit/containers/Glass';
import { usePanelContext } from '@/features/editor/ui/panel/context/PanelContext';
import { EDGE_INSET, RAIL_WIDTH, RAIL_GAP } from './metrics';

/**
 * ONE shared glass surface behind the left rail + main panel (the white-inner
 * look). Spans from the rail's left edge (left:8) to the main panel's right
 * edge; the white rail + white panel float on top (z-40), so the single glass
 * shows in their margins + the gap between them. Reads the live panel width from
 * its enclosing left `Panel.Provider`, so it tracks the panel as it's resized.
 */
export function LeftGlassTray() {
  const { state } = usePanelContext();
  // The rail (rendered outside this provider) draws its glass from THIS tray —
  // so if left-panel collapse is ever wired up, the rail's glass needs its own
  // source here, not just `return null`.
  if (state.collapsed) return null;
  // rail (left:8, RAIL_WIDTH) + gap + panel(width) → spans left:8 to panel right.
  return (
    <Glass>
      <div
        className='fixed z-30 rounded-2xl'
        style={{
          left: EDGE_INSET,
          top: `calc(${EDGE_INSET}px + var(--safe-top))`,
          bottom: `calc(${EDGE_INSET}px + var(--safe-bottom))`,
          width: RAIL_WIDTH + RAIL_GAP + state.width,
        }}
      />
    </Glass>
  );
}
