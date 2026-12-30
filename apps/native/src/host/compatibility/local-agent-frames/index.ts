import * as Y from 'yjs';

type Reply = { kind?: unknown; code?: unknown } | undefined;

/** How a helper answers a frame with a field it does not know. */
const refused = (reply: Reply): boolean => reply?.code === 'INVALID_PROTOCOL';

/**
 * A helper released before `unused` rejects a frame that carries it. Such a helper gets the
 * frame again without the field and treats the copy as it always has.
 */
export async function sendDocumentFrame<R extends Reply>(
  send: (frame: Record<string, unknown>) => Promise<R>,
  frame: Record<string, unknown>,
): Promise<R> {
  const reply = await send(frame);
  if (!frame.unused || !refused(reply)) return reply;
  const { unused: _unused, ...released } = frame;
  return send(released);
}

/**
 * A helper released before `updates` opens a document from one snapshot only: it gets the
 * records merged into one. One released before `unused` gets them without that mark too.
 */
export async function sendDocumentRecords<R extends Reply>(
  send: (records: readonly Uint8Array[], unused?: true) => Promise<R>,
  records: readonly Uint8Array[],
  unused?: true,
): Promise<R> {
  let reply = await send(records, unused);
  if (records.length > 1 && refused(reply)) {
    records = [Y.mergeUpdates([...records])];
    reply = await send(records, unused);
  }
  return unused && refused(reply) ? send(records) : reply;
}
