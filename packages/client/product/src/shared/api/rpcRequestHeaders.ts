import {
  FRONTIER_DRAFT_CAPABILITIES_HEADER,
  FRONTIER_DRAFT_SECTION_ANCHORED_PREVIEWS_CAPABILITY,
} from '@repo/api-contracts';

/** Additive transport metadata: older servers ignore it, newer servers fail closed without it. */
export function rpcRequestHeaders(
  path: readonly string[],
): Readonly<Record<string, string>> {
  if (path[0] !== 'frontierDraft' || path[1] !== 'generate') return {};
  return {
    [FRONTIER_DRAFT_CAPABILITIES_HEADER]:
      FRONTIER_DRAFT_SECTION_ANCHORED_PREVIEWS_CAPABILITY,
  };
}
