import { lstatSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, isAbsolute } from 'node:path';

/** Private single-API capture protocol. A lost connection invalidates the entire export. */
export async function acquireCaptureLease(
  path,
  { signal, timeout = 30000 } = {},
) {
  if (!isAbsolute(path)) throw Error('Backup control socket must be absolute');
  const parent = lstatSync(dirname(path));
  const file = lstatSync(path);
  if (
    !parent.isDirectory() ||
    (parent.mode & 0o077) !== 0 ||
    !file.isSocket() ||
    file.uid !== parent.uid ||
    (file.mode & 0o077) !== 0
  )
    throw Error(
      'Backup requires an owner-only API control socket and directory',
    );
  signal?.throwIfAborted();
  const cancellation = new AbortController();
  const socket = connect(path);
  let state = 'waiting';
  let buffer = '';
  let resolveReady, rejectReady, resolveRelease, rejectRelease;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const fail = () => {
    if (state === 'released') return;
    const error = Error('API capture lease lost; backup export is not valid');
    state = 'failed';
    cancellation.abort(error);
    rejectReady(error);
    rejectRelease?.(error);
    socket.destroy();
  };
  const deadline = setTimeout(fail, timeout);
  deadline.unref();
  const cleanup = () => {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', fail);
  };
  signal?.addEventListener('abort', fail, { once: true });
  socket.setEncoding('utf8');
  socket.once('connect', () =>
    socket.write('{"version":1,"action":"freeze"}\n'),
  );
  socket.on('error', fail);
  socket.once('close', () => {
    cleanup();
    if (state !== 'released') fail();
  });
  socket.on('data', (chunk) => {
    buffer += chunk;
    if (buffer.length > 1024) {
      fail();
      return;
    }
    for (;;) {
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        fail();
        return;
      }
      if (message?.version !== 1) {
        fail();
        return;
      }
      if (message.state === 'frozen' && state === 'waiting') {
        state = 'held';
        resolveReady();
      } else if (message.state === 'released' && state === 'releasing') {
        state = 'released';
        cleanup();
        resolveRelease();
        socket.end();
      } else {
        fail();
        return;
      }
    }
  });
  try {
    await ready;
  } catch (error) {
    cleanup();
    socket.destroy();
    throw error;
  }
  return {
    signal: cancellation.signal,
    async release() {
      if (state !== 'held')
        throw Error('Cannot confirm a lost API capture lease');
      state = 'releasing';
      const released = new Promise((resolve, reject) => {
        resolveRelease = resolve;
        rejectRelease = reject;
      });
      socket.write('{"version":1,"action":"release"}\n');
      await released;
    },
    close() {
      cleanup();
      if (state !== 'released') fail();
      socket.destroy();
    },
  };
}
