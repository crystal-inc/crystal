import { AppShell, RIGHT_PANEL_OFFSET } from '@/shared/app-shell';
import { Panel, type PanelContextValue } from '@/shared/panel';
import { CanvasCard } from './CanvasCard';
import { InspectorContent } from './Inspector';
import { InspectorColumn } from './InspectorColumn';

/**
 * What floats down the canvas's right side: the inspector while there is
 * something to inspect, the canvas's own options while there is not. One width
 * for both, the reader's.
 */
export function CanvasColumn({
  panel,
  inspecting,
}: {
  panel: PanelContextValue;
  inspecting: boolean;
}) {
  if (!inspecting)
    return (
      <div
        className='pointer-events-none absolute z-40 flex flex-col items-end'
        style={{
          top: RIGHT_PANEL_OFFSET,
          right: RIGHT_PANEL_OFFSET,
          width: panel.state.size,
        }}
      >
        <CanvasCard width={panel.state.size} />
      </div>
    );
  return (
    <Panel.Provider {...panel}>
      {/* The overlay spans the column; only the card takes the pointer, so the
          canvas below it stays clickable. */}
      <AppShell.RightPanel.Overlay
        aria-label='Inspector'
        className='pointer-events-none'
      >
        <InspectorColumn>
          <InspectorContent />
        </InspectorColumn>
      </AppShell.RightPanel.Overlay>
    </Panel.Provider>
  );
}
