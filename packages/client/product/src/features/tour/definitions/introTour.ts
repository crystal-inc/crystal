import { findTourAnchor } from '../anchors/useTourAnchor';
import { useDocumentQuery } from '../core/useDocumentQuery';
import type { TourDefinition } from '../core/tour.types';

const AGENTS_BUTTON = '[data-tour-anchor="agents"]';
// Only an enabled button: with no model to chat with, the step waits rather than dead-ends.
const NEW_CHAT_BUTTON = '[data-tour-anchor="new-chat"]:not(:disabled)';
const CHAT_PROMPT = '[aria-label="Chat"] section[aria-label="AI prompt"]';

const agentsOpen = (): boolean =>
  findTourAnchor(`${AGENTS_BUTTON}[aria-pressed="true"]`) !== null;
const chatShown = (): boolean => findTourAnchor(CHAT_PROMPT) !== null;

/** Done once the Agents panel is open; an open one skips the step. */
function useAgentsOpen(): boolean {
  return useDocumentQuery(agentsOpen);
}

/** Done once a chat is on screen, new or picked from the list. */
function useChatShown(): boolean {
  return useDocumentQuery(chatShown);
}

/** The whole tour, for an account that has seen none of it. */
export const INTRO_TOUR: TourDefinition = {
  track: 'main',
  release: 1,
  steps: [
    {
      id: 'live-mode',
      anchor: '[aria-label="Editor tools"] [aria-label="Live mode"]',
      title: 'Live mode',
      body: 'Plays animated fills on the canvas. Turn it off to pause them.',
      placement: 'top-start',
    },
    {
      id: 'agent-open',
      anchor: AGENTS_BUTTON,
      title: 'Your design agent',
      body: 'Open it to design with AI.',
      placement: 'bottom-end',
      useDone: useAgentsOpen,
      appliesTo: (account) => account.deviceAgent,
    },
    {
      id: 'agent-chat',
      anchor: NEW_CHAT_BUTTON,
      title: 'Start a chat',
      body: 'Say what you want. It builds it right here.',
      placement: 'left-start',
      useDone: useChatShown,
      appliesTo: (account) => account.deviceAgent,
    },
  ],
};
