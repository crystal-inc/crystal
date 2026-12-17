import { AGENT_MAX_SELECTED_IDS } from './contract';

export interface CanvasReference {
  readonly label: string;
  readonly nodeIds: readonly string[];
  readonly source?: { readonly documentId: string; readonly pageId: string };
}

/**
 * The longest label a reference keeps, in code points. A code point is at most
 * two UTF-16 units and an escape is one pattern unit, so a written label always
 * fits the 1024-unit label the pattern below reads. The bound caps the work at
 * each `[`, so a message full of `\[` scans in linear time, not quadratic.
 */
const MAX_LABEL_CODE_POINTS = 512;
const REFERENCE =
  /\[((?:\\[\\[\]]|[^\\[\]\n]){1,1024})\]\(crystal-node:([^\s()]+)\)/g;

/** Durable inline text. Preserves the label and exact IDs in drafts and chat history. */
export function canvasReference(reference: CanvasReference): string {
  const label = Array.from(reference.label.replace(/\s+/g, ' ').trim())
    .slice(0, MAX_LABEL_CODE_POINTS)
    .join('')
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
  for (const match of text.matchAll(REFERENCE)) {
    const [, label, encodedReference] = match;
    if (!label || !encodedReference) continue;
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
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push(text.slice(end));
  return parts;
}
