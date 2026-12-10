import { findTourAnchor } from '../anchors/useTourAnchor';
import { useDocumentQuery } from '../core/useDocumentQuery';
import type { TourDefinition } from '../core/tour.types';

const AGENTS_BUTTON = '[data-tour-anchor="agents"]';
const NEW_CHAT_BUTTON = '[data-tour-anchor="new-chat"]';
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
      title: 'Your canvas is live',
      body: 'Backgrounds and effects written as code play right on the canvas. Switch this off to hold them still.',
      placement: 'top-start',
    },
    {
      id: 'agent-open',
      anchor: AGENTS_BUTTON,
      title: 'Meet your design agent',
      body: 'It reads and edits this canvas with you. Open it here.',
      placement: 'bottom-end',
      useDone: useAgentsOpen,
      appliesTo: (account) => account.deviceAgent,
    },
    {
      id: 'agent-chat',
      anchor: NEW_CHAT_BUTTON,
      title: 'Start a chat',
      body: 'Describe what you want. It builds it on this canvas while you watch.',
      placement: 'left-start',
      useDone: useChatShown,
      appliesTo: (account) => account.deviceAgent,
    },
  ],
};
