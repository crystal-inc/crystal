import {
  DETACHED_RENDERER_COMMANDS as commands,
  buildSessionRequest,
  extractDetachedSessionId,
} from '../detached-renderer/detachedRendererWire';

type Invoke = (command: string, args: unknown) => Promise<unknown>;
const allowed = new Set<string>(Object.values(commands));

/** The webview owns the worker's one native session, including a creation completing after worker loss. */
export function createDetachedRenderNativeSession(invoke: Invoke) {
  let session: string | null = null;
  let creating = false;
  let retired = false;
  const destroy = async () => {
    if (!session) return;
    const id = session;
    session = null;
    return invoke(commands.destroySession, buildSessionRequest(id));
  };
  return {
    async invoke(command: string, args: unknown) {
      if (retired || !allowed.has(command))
        throw new Error('Unavailable detached render command');
      if (command === commands.createSession) {
        if (creating || session !== null)
          throw new Error('The render already owns a session');
        creating = true;
        try {
          const result = await invoke(command, {});
          session = extractDetachedSessionId(result);
          if (retired) {
            await destroy();
            throw new Error('The render was cancelled');
          }
          return result;
        } finally {
          creating = false;
        }
      }
      const id =
        args instanceof Uint8Array && args.byteLength >= 8
          ? new DataView(args.buffer, args.byteOffset, args.byteLength)
              .getBigUint64(0, true)
              .toString()
          : typeof args === 'object' && args !== null && 'sessionId' in args
            ? args.sessionId
            : undefined;
      if (!session || id !== session)
        throw new Error('The render does not own this session');
      return command === commands.destroySession
        ? destroy()
        : invoke(command, args);
    },
    async dispose() {
      retired = true;
      await destroy();
    },
  };
}
