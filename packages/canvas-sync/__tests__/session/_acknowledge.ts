/**
 * A fake client carrying out the last write it was asked for, and saying so.
 *
 * Every suite here drives the session with hand-written frames, and until now
 * none of them answered a write at all: a case would push a change into the
 * document, watch a `file.write` go out, and move on. That was survivable only
 * while the session forgot what it had asked for on every document change — the
 * defect CRY-177 is about. Now that a creation in flight is remembered until the
 * frame that asked for it is answered, a suite that never answers is a suite
 * where nothing crosses twice, which is not the situation most of them mean.
 *
 * So this is what a client actually does, in the three ways that decide what the
 * session does next:
 *
 * - everything the write asked to be CREATED comes back bound to the `ref` it
 *   was asked for, built as the operation described it — including onto a PAGE
 *   the same frame created, which travels as a `ref` because the client cannot
 *   have a key for it yet;
 * - the report carries the client's whole file, because that is what a report
 *   is, and it is what lets anything that did not land be derived again;
 * - it NAMES the write it answers, which is the fact that discharges the
 *   session's wait. A report that left the name out would exercise the fallback
 *   for a client too old to say, rather than the rule.
 *
 * It is deliberately not a general fake client. It answers one frame, faithfully.
 */

import { clientMessage, encodeFrame, type HostMessage, type ObservedNode, type ObservedPage } from '../../src/protocol';

/** The only two things this needs of a session, so a harness satisfies it structurally. */
export interface FrameReceiver {
  receive(connectionId: string, frame: string): Promise<readonly HostMessage[]>;
}

/** What a client would call a page or node it built for one of our `ref`s. */
export const builtKey = (ref: string): string => `built-${ref}`;

/**
 * The most recent `file.write` a client would have received, whole.
 *
 * WHOLE rather than its body, because the envelope `id` is the correlation the
 * answer has to name — and over a list of everything RECEIVED rather than
 * everything pushed, because the first write of a pairing rides back with the
 * `file.paired` that answers the pair request instead of being pushed ahead of it.
 */
export function lastWrite(
  received: readonly HostMessage[],
): Extract<HostMessage, { kind: 'file.write' }> | undefined {
  for (let at = received.length - 1; at >= 0; at -= 1) {
    const message = received[at];
    if (message?.kind === 'file.write') return message;
  }
  return undefined;
}

/** What the client is holding BESIDES whatever the write it is answering built. */
export interface HeldFile {
  readonly pages?: readonly ObservedPage[];
  readonly nodes?: readonly ObservedNode[];
  readonly observedAt?: number;
  readonly fileKey?: string;
  readonly connectionId?: string;
}

export async function acknowledgeLastWrite(
  sync: FrameReceiver,
  received: readonly HostMessage[],
  held: HeldFile = {},
): Promise<readonly HostMessage[]> {
  const write = lastWrite(received);
  const pageOperations = write?.body.pages ?? [];
  const nodeOperations = write?.body.operations ?? [];
  const heldPages = held.pages ?? [];
  const madePages = pageOperations.flatMap((operation) =>
    operation.kind === 'create-page' ? [{ ref: operation.ref, name: operation.name }] : [],
  );
  const madePageRefs = new Set(madePages.map((page) => page.ref));
  const madeNodeRefs = new Set(
    nodeOperations.flatMap((operation) => (operation.kind === 'create' ? [operation.ref] : [])),
  );
  /** A key the same frame minted resolves to what the client called it. */
  const settledPage = (key: string): string => (madePageRefs.has(key) ? builtKey(key) : key);
  const settledParent = (key: string | null): string | null =>
    key === null ? null : madeNodeRefs.has(key) ? builtKey(key) : key;
  // A page this write DELETED is one the client no longer holds, so it must not
  // come back in the report — a rebuild replaces the client's pages, and a fake
  // that kept reporting the old one would put the two sides on different pages
  // and every element on them would be cut for disagreeing.
  const removedPages = new Set(
    pageOperations.flatMap((operation) => (operation.kind === 'delete-page' ? [operation.pageKey] : [])),
  );
  const removedNodes = new Set(
    nodeOperations.flatMap((operation) => (operation.kind === 'delete' ? [operation.nodeKey] : [])),
  );
  const survivingPages = heldPages.filter((page) => !removedPages.has(page.pageKey));

  return sync.receive(
    held.connectionId ?? 'c1',
    encodeFrame(
      clientMessage('file.written', 'w', {
        fileKey: held.fileKey ?? 'client-file',
        ...(write === undefined ? {} : { writeId: write.id }),
        observedAt: held.observedAt ?? 200,
        applied: nodeOperations.length + pageOperations.length,
        created: [...madeNodeRefs].map((ref) => ({ ref, nodeKey: builtKey(ref) })),
        createdPages: madePages.map(({ ref }) => ({ ref, pageKey: builtKey(ref) })),
        rejected: [],
        rejectedPages: [],
        pages: [
          ...survivingPages,
          ...madePages.map(({ ref, name }, at) => ({
            pageKey: builtKey(ref),
            name,
            index: survivingPages.length + at,
          })),
        ],
        nodes: [
          ...(held.nodes ?? []).filter((node) => !removedNodes.has(node.nodeKey) && !removedPages.has(node.pageKey)),
          ...nodeOperations.flatMap((operation, at) =>
            operation.kind === 'create'
              ? [
                  {
                    nodeKey: builtKey(operation.ref),
                    pageKey: settledPage(operation.pageKey),
                    kind: operation.nodeKind,
                    parentKey: settledParent(operation.parentKey),
                    index: at,
                    properties: operation.properties,
                  },
                ]
              : [],
          ),
        ],
        dropped: [],
      }),
    ),
  );
}
