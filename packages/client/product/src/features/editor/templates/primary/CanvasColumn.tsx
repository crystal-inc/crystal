import {
  AppShell,
  PANEL_CARD_GAP,
  RIGHT_PANEL_OFFSET,
} from '@/shared/app-shell';
import { Panel, type PanelContextValue } from '@/shared/panel';
import { usePanelElementHeight } from '@/shared/panel/hooks/usePanelElementHeight';
import { CanvasCards } from './CanvasCards';
import { InspectorContent } from './Inspector';
import { InspectorColumn } from './InspectorColumn';
import { useWorkingChats } from './WorkingAgents';

/**
 * What floats down the canvas's right side: the agents at work with the
 * canvas's options, and under them the inspector while there is something to
 * inspect. One width for both, the reader's.
 */
export function CanvasColumn({
  panel,
  inspecting,
}: {
  panel: PanelContextValue;
  inspecting: boolean;
}) {
  const chats = useWorkingChats();
  const [cardHeight, cardRef] = usePanelElementHeight();
  const cardShown = !inspecting || chats.length > 0;
  return (
    <>
      {cardShown ? (
        <div
          className='pointer-events-none absolute z-40'
          style={{
            top: RIGHT_PANEL_OFFSET,
            right: RIGHT_PANEL_OFFSET,
            width: panel.state.size,
          }}
        >
          <CanvasCards
            elementRef={cardRef}
            width={panel.state.size}
            chats={chats}
            options={!inspecting}
          />
        </div>
      ) : null}
      <Panel.Provider
        {...panel}
        state={{
          ...panel.state,
          topOffset:
            RIGHT_PANEL_OFFSET +
            (cardShown && cardHeight !== null
              ? cardHeight + PANEL_CARD_GAP
              : 0),
        }}
      >
        {/* The overlay spans the column; only the cards take the pointer, so
            the canvas between them and below stays clickable. */}
        {inspecting ? (
          <AppShell.RightPanel.Overlay
            aria-label='Inspector'
            className='pointer-events-none'
          >
            <InspectorColumn>
              <InspectorContent />
            </InspectorColumn>
          </AppShell.RightPanel.Overlay>
        ) : null}
      </Panel.Provider>
    </>
  );
}
