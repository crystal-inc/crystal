/**
 * The name a frame holding an import's place carries while the import runs.
 *
 * The frame is a real node every reader sees (peers, the server, an agent
 * reading the document as text), so its state rides on the one field every
 * reader already prints: its name ends with `IMPORTING_NAME_SUFFIX` until the
 * content replaces it, and the content then takes the name without it.
 */
export const IMPORTING_NAME_SUFFIX = ' (importing…)';

/** `name` marked as an import in progress. */
export function importingName(name: string): string {
  return isImportingName(name) ? name : `${name}${IMPORTING_NAME_SUFFIX}`;
}

/** Whether `name` marks a frame whose import is still in progress. */
export function isImportingName(name: string): boolean {
  return name.endsWith(IMPORTING_NAME_SUFFIX);
}

/** `name` without the in-progress mark, as the imported content keeps it. */
export function importedName(name: string): string {
  return isImportingName(name)
    ? name.slice(0, -IMPORTING_NAME_SUFFIX.length)
    : name;
}
