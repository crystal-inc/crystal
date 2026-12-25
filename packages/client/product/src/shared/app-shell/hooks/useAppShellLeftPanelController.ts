import { usePanelController, type PanelPersistence } from '@/shared/panel';
import {
  LEFT_CARD_MAX_WIDTH,
  LEFT_CARD_MIN_WIDTH,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
} from '../metrics';

/** The width of a card at the canvas's left, as wide as the inspector until it is dragged. */
export function useAppShellLeftPanelController({
  persistence,
}: {
  persistence?: PanelPersistence;
} = {}) {
  return usePanelController({
    side: 'left',
    defaultSize: PROPERTIES_PANEL_DEFAULT_WIDTH,
    minSize: LEFT_CARD_MIN_WIDTH,
    maxSize: LEFT_CARD_MAX_WIDTH,
    offset: 0,
    persistence,
  });
}
