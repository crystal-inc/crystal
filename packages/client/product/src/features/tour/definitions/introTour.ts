import { findTourAnchor } from '../anchors/useTourAnchor';
import { useDocumentQuery } from '../core/useDocumentQuery';
import type { TourDefinition } from '../core/tour.types';

/** The card is there whether the page's header is shown or hidden. */
const CANVAS_CARD = 'section[aria-label="Canvas"]';
// Only an enabled row: with no model to chat with, the step waits rather than dead-ends.
const NEW_CHAT = '[data-tour-anchor="agents"]:not(:disabled)';
const CHAT = '[data-agents-chat]';

const chatOpen = (): boolean => findTourAnchor(CHAT) !== null;
/** Done once a chat is open; an open one skips the step. */
function useChatOpen(): boolean {
  return useDocumentQuery(chatOpen);
}

/** The whole tour, for an account that has seen none of it. */
export const INTRO_TOUR: TourDefinition = {
  track: 'main',
  release: 1,
  steps: [
    {
      id: 'canvas-options',
      anchor: CANVAS_CARD,
      title: 'Canvas',
      body: 'Zoom, the canvas color and live mode, which plays animated fills.',
      placement: 'bottom-end',
    },
    {
      id: 'agent-open',
      anchor: NEW_CHAT,
      title: 'Your design agent',
      body: 'Start a chat and say what you want. It builds it right here.',
      placement: 'right-start',
      useDone: useChatOpen,
      appliesTo: (account) => account.deviceAgent,
    },
  ],
};
