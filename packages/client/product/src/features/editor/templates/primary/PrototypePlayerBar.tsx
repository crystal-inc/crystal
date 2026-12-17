import { useCallback } from 'react';
import { isInputOwnedEvent } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import {
  usePrototypeHotspotDisplay,
  usePrototypePlay,
  usePrototypePlayFlows,
  usePrototypePlayView,
} from '@/features/editor/core/hooks';
import { PrototypePlayerHud } from '@/features/editor/ui/prototype/PrototypePlayerHud';

type PlayerControls = ReturnType<typeof usePrototypePlay>;

/** The player's keys: Esc exits, ← / Backspace go back, R restarts, H outlines hotspots. */
function playerKeyAction(
  event: KeyboardEvent,
  controls: PlayerControls,
): (() => void) | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  switch (event.key) {
    case 'Escape':
      return controls.exit;
    case 'ArrowLeft':
    case 'Backspace':
      return controls.back;
    case 'r':
    case 'R':
      return event.repeat ? null : controls.restart;
    case 'h':
    case 'H':
      return event.repeat ? null : controls.toggleHotspots;
    default:
      return null;
  }
}

/** An open menu (the flow switcher's list) owns its keys, Esc included. */
function insideOpenMenu(event: KeyboardEvent): boolean {
  const target =
    event.target instanceof Element ? event.target : document.activeElement;
  return (
    target?.closest(
      '[role="listbox"], [role="menu"], [aria-expanded="true"]',
    ) != null
  );
}

/** The player HUD bound to the running play, and its keys. */
export function PrototypePlayerBar() {
  const controls = usePrototypePlay();
  const view = usePrototypePlayView();
  const flows = usePrototypePlayFlows();
  const { shown } = usePrototypeHotspotDisplay();
  useKeyDown(
    useCallback(
      (event: KeyboardEvent) => {
        if (isInputOwnedEvent(event) || insideOpenMenu(event)) return;
        const action = playerKeyAction(event, controls);
        if (!action) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        action();
      },
      [controls],
    ),
    true,
    true,
  );
  if (view === null) return null;
  return (
    <PrototypePlayerHud
      flow={{ frameId: view.flowStartId, name: view.flowName }}
      flows={flows}
      screenName={view.screenName}
      step={view.step}
      canGoBack={view.canGoBack}
      hotspotsShown={shown}
      onSwitchFlow={(frameId) => void controls.play(frameId)}
      onBack={controls.back}
      onRestart={controls.restart}
      onToggleHotspots={controls.toggleHotspots}
      onShowInEditor={controls.showInEditor}
      onExit={controls.exit}
    />
  );
}
