/** A centered plus with a white outline, visible on either canvas theme. */
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="21" height="21" viewBox="0 0 21 21"><path d="M10 3v14M3 10h14" fill="none" stroke="white" stroke-width="3"/><path d="M10 3v14M3 10h14" fill="none" stroke="black" stroke-width="1"/></svg>';

export const CREATION_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(svg)}") 10 10, crosshair`;
