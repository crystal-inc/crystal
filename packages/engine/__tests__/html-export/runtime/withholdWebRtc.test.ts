// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { serializeNodesToHtml } from '../../../src/html-export';
import { bootCrystalDocument } from '../../../src/html-export/runtime/boot';
import { withholdWebRtc } from '../../../src/html-export/runtime/withholdWebRtc';
import { createNode } from '../../../src/nodes/factory';
import { createBehaviorEntry } from '../../../src/nodes/behavior';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { loadDocument, pageWindow, recordingHost } from './_dom';

const NAMES = [
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'mozRTCPeerConnection',
  'RTCDataChannel',
] as const;

const win = pageWindow() as unknown as Record<string, unknown> & Window;

function stubWebRtc(): Record<string, unknown> {
  const stubs: Record<string, unknown> = {};
  for (const name of NAMES) {
    stubs[name] = function Stub() {};
    Object.defineProperty(win, name, {
      value: stubs[name],
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
  return stubs;
}

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  for (const name of NAMES) delete win[name];
  document.documentElement.innerHTML = '<head></head><body></body>';
});

describe('withholdWebRtc', () => {
  it('removes every WebRTC constructor and restores them', () => {
    const stubs = stubWebRtc();
    const restore = withholdWebRtc(win);
    for (const name of NAMES) expect(win[name]).toBeUndefined();
    restore();
    for (const name of NAMES) expect(win[name]).toBe(stubs[name]);
  });

  it('leaves a window without WebRTC untouched', () => {
    withholdWebRtc(win)();
    for (const name of NAMES) expect(name in win).toBe(false);
  });

  it('hides WebRTC from behavior code from the first entry on', () => {
    stubWebRtc();
    win.__seen = [];
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      behavior: {
        entries: [
          createBehaviorEntry({
            kind: 'load',
            js: 'window.__seen.push(typeof RTCPeerConnection, typeof window.webkitRTCPeerConnection, typeof window.mozRTCPeerConnection, typeof window.RTCDataChannel)',
          }),
        ],
      },
    });
    graph.addNode(root);
    const result = serializeNodesToHtml(graph, [root.id], {
      behavior: { host: 'standalone' },
    });
    if (!result.ok) throw new Error(result.error.kind);
    loadDocument(result.html);
    const host = recordingHost();
    const booted = bootCrystalDocument({ window: win, document, host });
    cleanup = () => booted.dispose();
    expect(host.diagnostics).toEqual([]);
    expect(win.__seen).toEqual([
      'undefined',
      'undefined',
      'undefined',
      'undefined',
    ]);
    booted.dispose();
    cleanup = null;
    expect(typeof win.RTCPeerConnection).toBe('function');
  });
});
