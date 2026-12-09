import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_PLUGIN_MESSAGE_BYTES,
  MAX_PLUGIN_MESSAGES_PER_SECOND,
  createPluginBridge,
  type PluginBridge,
} from '@/features/plugin-host/core/bridge';

class FakePort {
  readonly posted: unknown[] = [];
  started = false;
  closed = false;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;

  postMessage(message: unknown): void {
    this.posted.push(message);
  }
  start(): void {
    this.started = true;
  }
  close(): void {
    this.closed = true;
  }
  emit(message: unknown): void {
    this.onmessage?.({ data: message } as MessageEvent<unknown>);
  }
}

function harness() {
  const ports: FakePort[] = [];
  const transferred = {} as Transferable;
  const handshakes: Array<{
    message: unknown;
    origin: string;
    transfer?: Transferable[];
  }> = [];
  let time = 0;
  const bridge = createPluginBridge({
    createChannel: () => {
      const port = new FakePort();
      ports.push(port);
      return { port1: port, port2: transferred };
    },
    now: () => time,
  });
  const frame = {
    postMessage(
      message: unknown,
      origin: string,
      transfer?: Transferable[],
    ): void {
      handshakes.push({ message, origin, transfer });
    },
  } as unknown as Window;
  return {
    bridge,
    frame,
    ports,
    transferred,
    handshakes,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe('plugin UI MessagePort bridge', () => {
  let current: ReturnType<typeof harness>;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    current = harness();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    current.bridge.dispose();
    warn.mockRestore();
  });

  function connect(bridge: PluginBridge = current.bridge): FakePort {
    bridge.registerIframe(current.frame, 'nonce_1');
    const port = current.ports.at(-1)!;
    port.emit({ kind: 'crystal-plugin-ui-ready', nonce: 'nonce_1' });
    return port;
  }

  it('transfers one fresh port through a nonce-bound handshake', () => {
    const port = connect();

    expect(port.started).toBe(true);
    expect(current.handshakes).toEqual([
      {
        message: { kind: 'crystal-plugin-ui-handshake', nonce: 'nonce_1' },
        origin: '*',
        transfer: [current.transferred],
      },
    ]);
  });

  it('never accepts payloads before the exact ready handshake', () => {
    current.bridge.registerIframe(current.frame, 'nonce_1');
    const port = current.ports[0]!;
    const callback = vi.fn();
    current.bridge.onMessage(callback);

    port.emit({ kind: 'crystal-plugin-ui-ready', nonce: 'forged' });
    port.emit({ fromPlugin: true });

    expect(callback).not.toHaveBeenCalled();
    expect(port.closed).toBe(true);
  });

  it('moves raw payloads only over the dedicated port', () => {
    const port = connect();
    const callback = vi.fn();
    current.bridge.onMessage(callback);

    port.emit({ fromPlugin: 7 });
    current.bridge.postToUI({ fromHost: 9 });

    expect(callback).toHaveBeenCalledWith({ fromPlugin: 7 });
    expect(port.posted).toEqual([{ fromHost: 9 }]);
  });

  it('bounds message size and closes a flooding UI session', () => {
    const port = connect();
    const callback = vi.fn();
    current.bridge.onMessage(callback);
    port.emit('x'.repeat(MAX_PLUGIN_MESSAGE_BYTES + 1));
    expect(callback).not.toHaveBeenCalled();

    for (let count = 0; count <= MAX_PLUGIN_MESSAGES_PER_SECOND; count += 1) {
      port.emit({ count });
    }
    expect(port.closed).toBe(true);
    expect(callback).toHaveBeenCalledTimes(MAX_PLUGIN_MESSAGES_PER_SECOND);
    expect(warn).toHaveBeenCalled();
  });

  it('replacing, unregistering, and disposing always close the old port', () => {
    const first = connect();
    current.bridge.registerIframe(current.frame, 'nonce_2');
    expect(first.closed).toBe(true);
    const second = current.ports.at(-1)!;

    current.bridge.registerIframe(null);
    expect(second.closed).toBe(true);

    const callback = vi.fn();
    const off = current.bridge.onMessage(callback);
    off();
    current.bridge.dispose();
    expect(() => current.bridge.dispose()).not.toThrow();
  });
});
