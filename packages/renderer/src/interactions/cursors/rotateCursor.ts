/** A stable rotation affordance; macOS's `alias` keyword can render as a plain arrow. */
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12a7.5 7.5 0 1 1 2.9 5.9M3.8 15l3.6 2.9 3.4-2.7" stroke="white" stroke-width="4"/><path d="M4.5 12a7.5 7.5 0 1 1 2.9 5.9M3.8 15l3.6 2.9 3.4-2.7" stroke="#131417" stroke-width="1.8"/></g></svg>';

export const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, alias`;
