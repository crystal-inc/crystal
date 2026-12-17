import { AGENT_MAX_SELECTED_IDS } from './contract';

export interface CanvasReference {
  readonly label: string;
  readonly nodeIds: readonly string[];
  readonly source?: { readonly documentId: string; readonly pageId: string };
}

/** Durable inline text. Preserves the label and exact IDs in drafts and chat history. */
export function canvasReference(reference: CanvasReference): string {
  const label = reference.label
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\[\]]/g, '\\$&');
  const ids = reference.nodeIds.map((id) =>
    encodeURIComponent(id).replace(/[()]/g, (char) =>
      char === '(' ? '%28' : '%29',
    ),
  );
  const source = reference.source;
  const query = source
    ? '?' +
      new URLSearchParams({
        documentId: source.documentId,
        pageId: source.pageId,
      })
        .toString()
        .replace(/[()]/g, (char) => (char === '(' ? '%28' : '%29'))
    : '';
  return `[${label}](crystal-node:${ids.join(',')}${query})`;
}

export function splitCanvasReferences(
  text: string,
): readonly (string | CanvasReference)[] {
  const parts: (string | CanvasReference)[] = [];
  let end = 0;
  for (const match of referenceMatches(text)) {
    const { label, encodedReference } = match;
    const [encodedIds, query] = encodedReference.split('?');
    if (!encodedIds) continue;
    let source: CanvasReference['source'];
    if (query !== undefined) {
      const parameters = new URLSearchParams(query);
      const documentId = parameters.get('documentId');
      const pageId = parameters.get('pageId');
      if (
        !documentId ||
        !pageId ||
        documentId.length > 512 ||
        pageId.length > 512
      )
        continue;
      source = { documentId, pageId };
    }
    let nodeIds: string[];
    try {
      nodeIds = encodedIds.split(',').map(decodeURIComponent);
    } catch {
      continue;
    }
    if (
      nodeIds.length > AGENT_MAX_SELECTED_IDS ||
      nodeIds.some((id) => !id || id.length > 512)
    )
      continue;
    if (match.index > end) parts.push(text.slice(end, match.index));
    parts.push({
      label: label.replace(/\\([\\[\]])/g, '$1'),
      nodeIds,
      ...(source ? { source } : {}),
    });
    end = match.end;
  }
  if (end < text.length) parts.push(text.slice(end));
  return parts;
}

const PREFIX = '](crystal-node:';

interface ReferenceMatch {
  readonly index: number;
  readonly end: number;
  readonly label: string;
  readonly encodedReference: string;
}

/**
 * Every `[label](crystal-node:reference)` in `text`, leftmost first, in one
 * pass. The label is one or more of `\\`, `\[`, `\]` or any character but a
 * backslash, bracket or newline; the reference is one or more characters but
 * whitespace and parentheses. A regular expression tried each `[` again from
 * the start, so a message full of `\[` took quadratic time. Here a label that
 * fails stops the scan where it failed: every `[` it passed was escaped and
 * would have read the same rest of the label to the same failure.
 */
export function* referenceMatches(text: string): Generator<ReferenceMatch> {
  let open = text.indexOf('[');
  while (open >= 0) {
    let at = open + 1;
    let closed = false;
    while (at < text.length) {
      const char = text[at]!;
      if (char === '\\') {
        const next = text[at + 1];
        if (next !== '\\' && next !== '[' && next !== ']') break;
        at += 2;
      } else if (char === ']') {
        closed = at > open + 1;
        break;
      } else if (char === '[' || char === '\n') break;
      else at += 1;
    }
    if (!closed) {
      // A `[` that ended the label opens the next candidate.
      open = text[at] === '[' ? at : text.indexOf('[', at + 1);
      continue;
    }
    const close = at;
    let referenceEnd = close + PREFIX.length;
    if (text.startsWith(PREFIX, close)) {
      while (referenceEnd < text.length && !/[\s()]/.test(text[referenceEnd]!))
        referenceEnd += 1;
      if (referenceEnd > close + PREFIX.length && text[referenceEnd] === ')') {
        yield {
          index: open,
          end: referenceEnd + 1,
          label: text.slice(open + 1, close),
          encodedReference: text.slice(close + PREFIX.length, referenceEnd),
        };
        open = text.indexOf('[', referenceEnd + 1);
        continue;
      }
    }
    // The label closed but no reference follows it: a reference may still
    // start inside what came after the `]`.
    open = text.indexOf('[', close + 1);
  }
}
