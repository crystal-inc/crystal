import { invoke } from '@tauri-apps/api/core';

type Head = {
  status: number;
  headers: Record<string, string>;
  body: boolean;
};

const CHUNK_BYTES = 256 * 1024;

/**
 * Send an already-authorized product request. Rust checks the packaged
 * window, configured endpoint, method and headers. A response stays attached
 * to the caller's signal while its body is in use, including live RPC events.
 */
export const fetchWindowsProduct: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const { signal } = request;
  signal.throwIfAborted();
  const headers = new Headers(request.headers);
  const authorization = headers.get('authorization');
  headers.delete('authorization');
  if (!authorization) throw new TypeError('Missing product authorization');
  const id = await invoke<string>('native_http_open', {
    url: request.url,
    method: request.method,
    authorization,
    headers: Object.fromEntries(headers),
  });

  let finished = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let body: ReadableStreamDefaultController<Uint8Array> | undefined;

  function finish(cancel: boolean) {
    if (finished) return;
    finished = true;
    signal.removeEventListener('abort', abort);
    if (cancel) {
      void reader?.cancel().catch(() => undefined);
      void invoke('native_http_cancel', { id }).catch(() => undefined);
    }
  }

  function abort() {
    body?.error(signal.reason);
    finish(true);
  }

  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    if (request.body) {
      reader = request.body.getReader();
      for (;;) {
        const part = await reader.read();
        signal.throwIfAborted();
        if (part.done) break;
        // Tauri's raw binary path avoids base64 and per-byte JSON numbers.
        for (let i = 0; i < part.value.byteLength; i += CHUNK_BYTES) {
          await invoke(
            'native_http_write',
            part.value.subarray(i, i + CHUNK_BYTES),
            {
              headers: { 'x-crystal-http-id': id },
            },
          );
          signal.throwIfAborted();
        }
      }
      reader.releaseLock();
      reader = undefined;
    }
    const head = await invoke<Head>('native_http_send', { id });
    signal.throwIfAborted();
    const options = { status: head.status, headers: head.headers };
    if (!head.body) {
      finish(false);
      return new Response(null, options);
    }

    // One pull corresponds to one bounded read. An unread response cannot
    // cause an unbounded queue of IPC messages or buffer a whole snapshot.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        body = controller;
      },
      async pull(controller) {
        try {
          const chunk = await invoke<ArrayBuffer>('native_http_read', { id });
          if (finished) return;
          const bytes = new Uint8Array(chunk);
          const end = bytes.at(-1);
          if (end !== 0 && end !== 1)
            throw new TypeError('Invalid native product body');
          if (bytes.length > 1) controller.enqueue(bytes.subarray(0, -1));
          if (end === 1) {
            finish(false);
            controller.close();
          }
        } catch (error) {
          if (finished) return;
          finish(true);
          controller.error(
            new TypeError('Product response failed', { cause: error }),
          );
        }
      },
      cancel() {
        finish(true);
      },
    });
    return new Response(stream, options);
  } catch (error) {
    finish(true);
    signal.throwIfAborted();
    throw new TypeError('Product request failed', { cause: error });
  }
};
