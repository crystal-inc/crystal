import { expect, it, vi } from 'vitest';
import {
  installDistributionTransportRecorder,
  readDistributionTransport,
  resetDistributionTransport,
} from '@/features/e2e-fixtures/distributionTransport';
it('observes fetch, XHR, beacon and WebSocket intent without retaining credentials or bodies', async () => {
  const beacon = Object.getOwnPropertyDescriptor(navigator, 'sendBeacon');
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    writable: true,
    value: vi.fn(() => true),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('ok')),
  );
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor(_url: string) {}
      close() {}
    },
  );
  try {
    installDistributionTransportRecorder();
    resetDistributionTransport();
    await fetch('https://api.example.test/rpc/project?secret=value', {
      method: 'POST',
      headers: { authorization: 'Bearer secret' },
      body: 'private body',
    });
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', 'https://api.example.test/rpc/document?secret=value');
    navigator.sendBeacon(
      'https://api.example.test/rpc/usage?secret=value',
      'private body',
    );
    new WebSocket('wss://api.example.test/realtime/workspace?secret=value');
    const proof = readDistributionTransport();
    expect(proof.overflow).toBe(false);
    expect(proof.requests.map((entry) => entry.method)).toEqual([
      'POST',
      'PUT',
      'BEACON',
      'WEBSOCKET',
    ]);
    expect(JSON.stringify(proof)).not.toMatch(/secret|private body/);
  } finally {
    vi.unstubAllGlobals();
    if (beacon) Object.defineProperty(navigator, 'sendBeacon', beacon);
    else Reflect.deleteProperty(navigator, 'sendBeacon');
  }
});
