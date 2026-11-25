/**
 * The viewport a whole page is captured at, whatever the pane's size: the dashboard's Import
 * from web (server or device) and the built-in browser's Insert page all load it here, so one
 * page imports the same whichever way it was captured.
 */
export const INSERT_PAGE_VIEWPORT = { width: 1440, height: 900 } as const;
