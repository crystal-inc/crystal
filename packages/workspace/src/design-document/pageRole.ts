/** What a page is for; an ordinary page has none. */
export type PageRole = 'library';

/** The name the document's library page is created with. */
export const LIBRARY_PAGE_NAME = 'Library components';

/** The legacy page a removed "saved samples" feature kept hidden by name. */
const LEGACY_SAMPLES_PAGE_NAME = '__samples__';

/** A stored role; an unknown value reads as an ordinary page. */
export function parsePageRole(value: unknown): PageRole | null {
  return value === 'library' ? value : null;
}

/** A page the document keeps for itself rather than one a user works on. */
export function isInternalPage(page: {
  readonly role: PageRole | null;
  readonly name: string;
}): boolean {
  return page.role !== null || page.name === LEGACY_SAMPLES_PAGE_NAME;
}

/** A page operation (rename, remove, duplicate, restyle, group) refused on the library page. */
export class LibraryPageOperationError extends Error {
  readonly operation: string;

  constructor(operation: string) {
    super(`The library page cannot be changed by "${operation}"`);
    this.name = 'LibraryPageOperationError';
    this.operation = operation;
  }
}
