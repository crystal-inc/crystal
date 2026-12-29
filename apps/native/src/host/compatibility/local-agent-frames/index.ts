type Reply = { kind?: unknown; code?: unknown } | undefined;

/**
 * A helper released before `unused` rejects a frame that carries it. Such a helper gets the
 * frame again without the field and treats the copy as it always has.
 */
export async function sendDocumentFrame<R extends Reply>(
  send: (frame: Record<string, unknown>) => Promise<R>,
  frame: Record<string, unknown>,
): Promise<R> {
  const reply = await send(frame);
  if (!frame.unused || reply?.code !== 'INVALID_PROTOCOL') return reply;
  const { unused: _unused, ...released } = frame;
  return send(released);
}
