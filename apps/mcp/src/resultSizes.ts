import type { Tool } from '@modelcontextprotocol/sdk/types.js';

/**
 * The most characters of one tool result Claude Code keeps in context before it writes the result
 * to a file instead (its default is 25,000 tokens). Declared on the tools whose results are pages
 * of a document, so a page the server sends arrives whole: the server's default page (40 kB)
 * fits any client, and an agent asking for a larger one (`maxChars`, up to 200,000) still gets it
 * in context. The relay never widens a call itself: on `read`, `maxChars` also widens how many
 * siblings a window expands.
 */
export const MAX_RESULT_SIZE_CHARS = 200_000;
const RESULT_SIZE_META = 'anthropic/maxResultSizeChars';
/** The tools whose results are pages of the document. */
const PAGED_TOOLS = new Set(['read', 'grep', 'inspect']);

/** `tools` with the result size declared on the paged ones. */
export function withResultSizes(tools: readonly Tool[]): Tool[] {
  return tools.map((tool) =>
    PAGED_TOOLS.has(tool.name)
      ? {
          ...tool,
          _meta: { ...tool._meta, [RESULT_SIZE_META]: MAX_RESULT_SIZE_CHARS },
        }
      : tool,
  );
}
