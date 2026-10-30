// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { serializeTwin } from '../../../src/html-export';
import {
  bootCrystalDocument,
  type CrystalDocumentRuntime,
} from '../../../src/html-export/runtime/boot';
import { parseHostToTwinMessage } from '../../../src/html-export/twin/bridgeMessages';
import { createBehaviorEntry } from '../../../src/nodes/behavior';
import { createNode } from '../../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../../src/testing';
import {
  loadDocument,
  manifestEntries,
  pageWindow,
  recordingHost,
} from './_dom';

const win = pageWindow();
let runtime: CrystalDocumentRuntime | null = null;
afterEach(() => {
  runtime?.dispose();
  runtime = null;
  document.documentElement.innerHTML = '<head></head><body></body>';
});

function fixture() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame');
  const init = {
    kind: 'load' as const,
    nodeRefs: { target: 'first' },
    js: 'window.__log.push([crystal.refs.target,Object.isFrozen(crystal.refs)]); return () => window.__log.push("cleanup:"+crystal.refs.target)',
  };
  const entry = createBehaviorEntry(init);
  const owner = createNode('rect', { behavior: { entries: [entry] } });
  const other = createNode('rect', {
    behavior: {
      entries: [
        createBehaviorEntry({
          kind: 'load',
          js: 'window.__log.push(Object.keys(crystal.refs).length)',
        }),
      ],
    },
  });
  graph.addNode(root);
  graph.addNode(owner, root.id);
  graph.addNode(other, root.id);
  const twin = () => {
    const out = serializeTwin(graph, root.id, {});
    if (!out.ok) throw new Error(out.error.kind);
    return out;
  };
  return { graph, owner, entry, twin };
}

describe('bound crystal.refs', () => {
  it('serializes declared refs and exposes an isolated frozen record to each entry', () => {
    win.__log = [];
    const { entry, twin } = fixture();
    loadDocument(twin().html);
    const host = recordingHost();
    runtime = bootCrystalDocument({ window: win, document, host });
    expect(
      manifestEntries().find((e) => e.entryId === entry.id)?.nodeRefs,
    ).toEqual({ target: 'first' });
    expect(win.__log).toEqual(expect.arrayContaining([['first', true], 0]));
    expect(runtime.behavior!.crystal.refs).toEqual({});
    expect(Object.isFrozen(runtime.behavior!.crystal.refs)).toBe(true);
    expect(host.diagnostics).toEqual([]);
  });

  it('cleans up and reruns only the entry whose refs change on a twin patch', () => {
    win.__log = [];
    const { graph, owner, entry, twin } = fixture();
    loadDocument(twin().html);
    runtime = bootCrystalDocument({
      window: win,
      document,
      host: recordingHost(),
    });
    win.__log = [];
    graph.updateComponent(owner.id, 'behavior', {
      entries: [{ ...entry, nodeRefs: { target: 'second' } }],
    });
    const { patch } = twin();
    expect(
      parseHostToTwinMessage({ type: 'crystal:patch', patch }),
    ).not.toBeNull();
    runtime.twin!.applyPatch(patch);
    expect(win.__log).toEqual(['cleanup:first', ['second', true]]);
  });

  it('rejects malformed refs at the twin bridge and document manifest boundaries', () => {
    const { twin, owner } = fixture();
    const { patch, html } = twin();
    const malformed = {
      ...patch,
      entries: [
        {
          entryId: 'e',
          nodeId: owner.id,
          js: 'window.__log.push("invalid")',
          enabled: true,
          nodeRefs: { target: 1 },
        },
      ],
    };
    expect(
      parseHostToTwinMessage({ type: 'crystal:patch', patch: malformed }),
    ).toBeNull();
    loadDocument(html);
    const manifest = document.getElementById('crystal-behavior')!;
    manifest.textContent = JSON.stringify({
      ...JSON.parse(manifest.textContent!),
      entries: malformed.entries,
    });
    win.__log = [];
    const host = recordingHost();
    runtime = bootCrystalDocument({ window: win, document, host });
    expect(runtime.twin).not.toBeNull();
    expect(win.__log).toEqual([]);
    expect(host.diagnostics).toEqual([]);
  });
});
