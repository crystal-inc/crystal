// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { serializeNodesToHtml } from '../../../src/html-export';
import { bootCrystalDocument } from '../../../src/html-export/runtime/boot';
import { createNode } from '../../../src/nodes/factory';
import { createBehaviorEntry } from '../../../src/nodes/behavior';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { loadDocument, pageWindow, recordingHost } from './_dom';

const win = pageWindow();
let dispose: (() => void) | null = null;

afterEach(() => {
  dispose?.();
  dispose = null;
  document.documentElement.innerHTML = '<head></head><body></body>';
});

function exportDocument(js: string | null) {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    behavior: {
      entries: js === null ? [] : [createBehaviorEntry({ kind: 'load', js })],
    },
  });
  graph.addNode(root);
  graph.addNode(createNode('rect'), root.id);
  const result = serializeNodesToHtml(graph, [root.id], {
    behavior: { host: 'standalone' },
  });
  if (!result.ok) throw new Error(result.error.kind);
  return result.html;
}

describe('bootCrystalDocument', () => {
  it('runs every manifest entry without a layout model, exposes window.crystal and signals ready once', () => {
    win.__log = [];
    const html = exportDocument(
      'window.__log.push(crystal.els(el.parentElement.dataset.crystalId).length)',
    );
    loadDocument(html);
    expect(document.getElementById('crystal-layout')).toBeNull();
    expect(document.getElementById('crystal-behavior')).not.toBeNull();
    const host = recordingHost();
    const booted = bootCrystalDocument({ window: win, document, host });
    dispose = () => booted.dispose();
    expect(booted.behavior).not.toBeNull();
    expect(win.__log).toEqual([1]);
    expect(win.crystal).toBe(booted.behavior!.crystal);
    expect(host.readies).toBe(1);
    expect(host.diagnostics).toEqual([]);
    booted.dispose();
    dispose = null;
    expect(win.crystal).toBeUndefined();
  });

  it('returns no behavior and leaves the DOM alone without a manifest', () => {
    loadDocument(exportDocument(null));
    expect(document.getElementById('crystal-behavior')).toBeNull();
    const before = document.documentElement.outerHTML;
    const host = recordingHost();
    const booted = bootCrystalDocument({ window: win, document, host });
    dispose = () => booted.dispose();
    expect(booted.behavior).toBeNull();
    expect(win.crystal).toBeUndefined();
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it('treats a malformed manifest as no behavior', () => {
    loadDocument(exportDocument('window.__log.push(1)'));
    document.getElementById('crystal-behavior')!.textContent = '{not json';
    const booted = bootCrystalDocument({
      window: win,
      document,
      host: recordingHost(),
    });
    dispose = () => booted.dispose();
    expect(booted.behavior).toBeNull();
  });

  it('boots a window once: a second boot returns the running runtime without re-running entries', () => {
    win.__log = [];
    loadDocument(exportDocument('window.__log.push("run")'));
    const originalSetTimeout = win.setTimeout;
    const host = recordingHost();
    const first = bootCrystalDocument({ window: win, document, host });
    const patched = win.setTimeout;
    const otherHost = recordingHost();
    const second = bootCrystalDocument({
      window: win,
      document,
      host: otherHost,
    });
    dispose = () => first.dispose();
    expect(second).toBe(first);
    // A different host is refused, loudly, rather than silently dropped.
    expect(otherHost.diagnostics).toEqual([
      expect.objectContaining({ entryId: '', nodeId: '' }),
    ]);
    expect(otherHost.diagnostics[0]!.message).toContain('another host');
    expect(otherHost.readies).toBe(0);
    // The same host, or none (the bundle evaluated twice), is answered silently.
    expect(bootCrystalDocument({ window: win, document, host })).toBe(first);
    expect(bootCrystalDocument({ window: win, document })).toBe(first);
    expect(host.diagnostics).toEqual([]);
    expect(win.__log).toEqual(['run']);
    expect(win.setTimeout).toBe(patched);
    first.dispose();
    dispose = null;
    expect(win.setTimeout).toBe(originalSetTimeout);
    // Disposed: a later boot starts afresh.
    const third = bootCrystalDocument({ window: win, document, host });
    dispose = () => third.dispose();
    expect(third).not.toBe(first);
    expect(win.__log).toEqual(['run', 'run']);
  });

  it('takes its host from the manifest: a standalone document navigates between its pages', () => {
    const graph = createStandaloneSceneGraph();
    const A = createNode('frame');
    const B = createNode('frame');
    graph.addNode(A);
    graph.addNode(B);
    const go = (frameId: string) =>
      createNode('rect', {
        behavior: {
          entries: [
            createBehaviorEntry({
              kind: 'navigate',
              navigate: { frameId },
              js: `el.addEventListener('click', () => crystal.navigate(${JSON.stringify(frameId)}))`,
            }),
          ],
        },
      });
    const toB = go(B.id);
    const toA = go(A.id);
    graph.addNode(toB, A.id);
    graph.addNode(toA, B.id);
    const result = serializeNodesToHtml(graph, [A.id], {
      behavior: { host: 'standalone', additionalRoots: [B.id] },
    });
    if (!result.ok) throw new Error(result.error.kind);
    loadDocument(result.html);
    const scrollTo = win.scrollTo;
    win.scrollTo = () => {};
    try {
      const booted = bootCrystalDocument({ window: win, document });
      dispose = () => booted.dispose();
      const pageOf = (id: string) =>
        document.querySelector<HTMLElement>(`main[data-crystal-root="${id}"]`)!;
      expect([pageOf(A.id).hidden, pageOf(B.id).hidden]).toEqual([false, true]);
      document
        .querySelector<HTMLElement>(
          `[data-crystal-id="${toB.id}"] > .crystal-body`,
        )!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect([pageOf(A.id).hidden, pageOf(B.id).hidden]).toEqual([true, false]);
      win.crystal!.back();
      expect([pageOf(A.id).hidden, pageOf(B.id).hidden]).toEqual([false, true]);
    } finally {
      win.scrollTo = scrollTo;
    }
  });

  it('resolves standalone navigation through the manifest page node ids', () => {
    const graph = createStandaloneSceneGraph();
    const A = createNode('frame', {
      behavior: { entries: [createBehaviorEntry({ kind: 'load', js: '' })] },
    });
    const B = createNode('frame');
    graph.addNode(A);
    graph.addNode(B);
    const result = serializeNodesToHtml(graph, [A.id], {
      behavior: { host: 'standalone', additionalRoots: [B.id] },
    });
    if (!result.ok) throw new Error(result.error.kind);
    loadDocument(result.html);
    // Stand in for an instance page, whose root key is not its node id.
    const script = document.getElementById('crystal-behavior')!;
    const manifest = JSON.parse(script.textContent!);
    manifest.pageNodes[1] = 'instance-node';
    script.textContent = JSON.stringify(manifest);
    const scrollTo = win.scrollTo;
    win.scrollTo = () => {};
    try {
      const booted = bootCrystalDocument({ window: win, document });
      dispose = () => booted.dispose();
      win.crystal!.navigate('instance-node');
      expect(
        document.querySelector<HTMLElement>(
          `main[data-crystal-root="${B.id}"]`,
        )!.hidden,
      ).toBe(false);
    } finally {
      win.scrollTo = scrollTo;
    }
  });

  it('takes its host from the manifest: a twin document posts to its parent', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      behavior: {
        entries: [
          createBehaviorEntry({ kind: 'load', js: 'crystal.navigate("next")' }),
        ],
      },
    });
    graph.addNode(root);
    const result = serializeNodesToHtml(graph, [root.id], {
      behavior: { host: 'twin' },
    });
    if (!result.ok) throw new Error(result.error.kind);
    loadDocument(result.html);
    const posted: unknown[] = [];
    const postMessage = win.parent.postMessage;
    win.parent.postMessage = ((message: unknown) =>
      posted.push(message)) as typeof postMessage;
    try {
      const booted = bootCrystalDocument({ window: win, document });
      dispose = () => booted.dispose();
      expect(posted).toEqual([
        expect.objectContaining({ type: 'crystal:navigate', frameId: 'next' }),
        { type: 'crystal:ready' },
      ]);
    } finally {
      win.parent.postMessage = postMessage;
    }
  });
});
