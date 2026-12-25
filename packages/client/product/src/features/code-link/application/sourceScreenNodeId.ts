/** Deterministic source layer identities. Ordinal zero is the screen's viewport frame. */
export function sourceScreenNodeId(pageId: string, ordinal: number) {
  return pageId + '-' + ordinal.toString(36);
}
