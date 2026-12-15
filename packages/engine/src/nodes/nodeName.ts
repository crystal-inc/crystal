import { DOCUMENT_OPS_LIMITS } from '@repo/document-ops';

/**
 * The longest layer name, in UTF-16 code units. The compact document model
 * (and so the server) refuses a longer one, so every writer holds to it: the
 * name fields cap typing at it, agent and plugin writes are refused past it,
 * and importers cut a longer name down to it.
 */
export const MAX_NODE_NAME_LENGTH = DOCUMENT_OPS_LIMITS.maxNameLength;

/**
 * A name cut to {@link MAX_NODE_NAME_LENGTH}, for importers that keep going.
 * A cut never splits a surrogate pair.
 */
export function boundNodeName(name: string): string {
  if (name.length <= MAX_NODE_NAME_LENGTH) return name;
  const last = name.charCodeAt(MAX_NODE_NAME_LENGTH - 1);
  const splitsPair = last >= 0xd800 && last <= 0xdbff;
  return name.slice(0, MAX_NODE_NAME_LENGTH - (splitsPair ? 1 : 0));
}

/** Why a writer must refuse `name`, or `null` when it fits. */
export function nodeNameProblem(name: string): string | null {
  return name.length > MAX_NODE_NAME_LENGTH
    ? `name: at most ${MAX_NODE_NAME_LENGTH} characters`
    : null;
}
