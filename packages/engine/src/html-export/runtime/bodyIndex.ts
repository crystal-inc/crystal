/** Where every occurrence of a node lives in the document. */
export interface BodyIndex {
  /** Occurrence bodies (`.crystal-node > .crystal-body`) of a node, in document order. */
  bodies(nodeId: string): readonly HTMLElement[];
  /** The occurrence key (`data-crystal-key`) of a body, '' when it has none. */
  keyOf(body: HTMLElement): string;
}

const NONE: readonly HTMLElement[] = [];

export function buildBodyIndex(root: ParentNode): BodyIndex {
  // Call-local snapshot of the DOM; rebuilt whenever the document changes.
  const byNode = new Map<string, HTMLElement[]>();
  for (const node of root.querySelectorAll<HTMLElement>('.crystal-node')) {
    const id = node.getAttribute('data-crystal-id');
    if (id === null) continue;
    let body: HTMLElement | undefined;
    for (const child of node.children)
      if (child.classList.contains('crystal-body')) {
        body = child as HTMLElement;
        break;
      }
    if (!body) continue;
    const list = byNode.get(id);
    if (list) list.push(body);
    else byNode.set(id, [body]);
  }
  return {
    bodies: (nodeId) => byNode.get(nodeId) ?? NONE,
    keyOf: (body) => body.parentElement?.getAttribute('data-crystal-key') ?? '',
  };
}

/**
 * The instance an occurrence key belongs to: virtual keys are
 * `JSON.stringify([instanceId, layerKey])`, physical keys are plain node ids.
 */
export function instanceScopeOf(key: string): string | null {
  if (!key.startsWith('[')) return null;
  try {
    const parsed: unknown = JSON.parse(key);
    return Array.isArray(parsed) && typeof parsed[0] === 'string'
      ? parsed[0]
      : null;
  } catch {
    return null;
  }
}
