/** How tall a list of agents grows before it scrolls. */
export const AGENT_LIST_MAX_HEIGHT = 'max-h-[min(320px,40dvh)]';

/** Cap the list, but let the surrounding view take over at either edge. */
export const AGENT_LIST_SCROLL = `${AGENT_LIST_MAX_HEIGHT} overflow-y-auto`;
