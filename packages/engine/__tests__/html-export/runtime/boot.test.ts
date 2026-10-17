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
    const second = bootCrystalDocument({
      window: win,
      document,
      host: recordingHost(),
    });
    dispose = () => first.dispose();
    expect(second).toBe(first);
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
});
