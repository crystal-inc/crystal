import { invoke } from '@tauri-apps/api/core';

// The server admits at most 2 MiB per client message. Count bytes still
// waiting for the native writer so the editor can coalesce presence traffic.
const MAX_FRAME = 2 * 1024 * 1024;
const MAX_BUFFERED = 4 * MAX_FRAME;
const MAX_PENDING_FRAMES = 256;
const encoder = new TextEncoder();

type Incoming =
  | { kind: 'open'; protocol: string }
  | { kind: 'close'; code: number; reason: string; clean: boolean }
  | string
  | ArrayBuffer;

/** A socket belongs to the calling webview. A single outstanding read keeps
 * delivery ordered and applies backpressure all the way to the connection. */
class WindowsRealtimeSocket extends EventTarget implements WebSocket {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly extensions = '';
  readonly url: string;
  binaryType: BinaryType = 'blob';
  bufferedAmount = 0;
  protocol = '';
  readyState = 0;
  onclose: WebSocket['onclose'] = null;
  onopen: WebSocket['onopen'] = null;
  onmessage: WebSocket['onmessage'] = null;
  onerror: WebSocket['onerror'] = null;
  declare addEventListener: WebSocket['addEventListener'];
  declare removeEventListener: WebSocket['removeEventListener'];

  readonly #resource: Promise<number>;
  #writes = Promise.resolve();
  #pending = 0;
  #finishing = false;

  constructor(url: string, protocols: string[]) {
    super();
    this.url = url;
    this.addEventListener('open', (event) => this.onopen?.(event));
    this.addEventListener('message', (event) => this.onmessage?.(event));
    this.addEventListener('error', (event) => this.onerror?.(event));
    this.addEventListener('close', (event) => this.onclose?.(event));
    this.#resource = invoke<number>('native_realtime_open', { url, protocols });
    void this.#read().catch(() => this.#fail());
  }

  async #read(): Promise<void> {
    const rid = await this.#resource;
    while (!this.#finishing) {
      const frame = await invoke<Incoming>('native_realtime_receive', { rid });
      if (this.#finishing) return;
      if (typeof frame === 'string' || frame instanceof ArrayBuffer) {
        // Keep draining native reads during a local close. A full receive
        // channel would otherwise block the same pump that acknowledges sends.
        if (this.readyState === this.CLOSING) continue;
        const data =
          typeof frame === 'string' || this.binaryType === 'arraybuffer'
            ? frame
            : new Blob([frame]);
        this.dispatchEvent(
          new MessageEvent('message', {
            data,
            origin: new URL(this.url).origin,
          }),
        );
      } else if (frame.kind === 'open') {
        this.protocol = frame.protocol;
        this.readyState = this.OPEN;
        this.dispatchEvent(new Event('open'));
      } else {
        await this.#finish(frame.code, frame.reason, frame.clean);
        return;
      }
    }
  }

  send(data: Parameters<WebSocket['send']>[0]): void {
    if (this.readyState === this.CONNECTING)
      throw new DOMException('Socket is connecting', 'InvalidStateError');
    if (this.readyState !== this.OPEN) return;
    // Snapshot mutable buffers now, before any earlier sends settle.
    const frame =
      typeof data === 'string'
        ? encoder.encode(data)
        : data instanceof Blob
          ? data
          : ArrayBuffer.isView(data)
            ? new Uint8Array(
                data.buffer,
                data.byteOffset,
                data.byteLength,
              ).slice()
            : new Uint8Array(data).slice();
    const length = frame instanceof Blob ? frame.size : frame.byteLength;
    if (
      length > MAX_FRAME ||
      this.bufferedAmount + length > MAX_BUFFERED ||
      this.#pending >= MAX_PENDING_FRAMES
    ) {
      this.#fail();
      return;
    }
    this.bufferedAmount += length;
    this.#pending++;
    this.#writes = this.#writes
      .then(async () => {
        const rid = await this.#resource;
        const bytes =
          frame instanceof Blob
            ? new Uint8Array(await frame.arrayBuffer())
            : frame;
        if (this.#finishing) return;
        await invoke('native_realtime_send', bytes, {
          headers: {
            'x-crystal-socket': String(rid),
            'x-crystal-frame': typeof data === 'string' ? 'text' : 'binary',
          },
        });
      })
      .catch(() => this.#fail())
      .finally(() => {
        this.bufferedAmount -= length;
        this.#pending--;
      });
  }

  close(code = 1000, reason = ''): void {
    if (
      code !== 1000 &&
      !(Number.isInteger(code) && code >= 3000 && code <= 4999)
    )
      throw new DOMException('Invalid close code', 'InvalidAccessError');
    if (encoder.encode(reason).length > 123)
      throw new DOMException('Invalid close reason', 'SyntaxError');
    if (this.readyState >= this.CLOSING) return;
    this.readyState = this.CLOSING;
    // Refuse new sends immediately. Only a peer close or transport failure
    // can interrupt frames already accepted by send().
    if (this.#pending === 0) void this.#finish(code, reason, true);
    else void this.#writes.then(() => this.#finish(code, reason, true));
  }

  #fail(): void {
    void this.#finish(1006, '', false);
  }

  async #finish(code: number, reason: string, clean: boolean): Promise<void> {
    if (this.#finishing) return;
    this.#finishing = true;
    this.readyState = this.CLOSING;
    try {
      await invoke('native_realtime_close', {
        rid: await this.#resource,
        code: code === 1000 || code >= 3000 ? code : 1000,
        reason,
      });
    } catch {
      clean = false;
    }
    this.readyState = this.CLOSED;
    if (!clean) this.dispatchEvent(new Event('error'));
    this.dispatchEvent(
      new CloseEvent('close', { code, reason, wasClean: clean }),
    );
  }
}

export function openWindowsRealtimeSocket(
  url: string,
  protocols: string[],
): WebSocket {
  return new WindowsRealtimeSocket(url, protocols);
}
