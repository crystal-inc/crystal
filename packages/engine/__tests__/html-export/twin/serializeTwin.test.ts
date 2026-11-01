// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { serializeTwin } from '../../../src/html-export';
import type { TwinSerializationResult } from '../../../src/html-export';
import { createBehaviorEntry } from '../../../src/nodes/behavior';
import { createNode } from '../../../src/nodes/factory';
import { createStandaloneSceneGraph } from '../../../src/testing';

function ok(result: TwinSerializationResult) {
  if (!result.ok) throw new Error(result.error.kind);
  return result;
}

function scene() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
  });
  graph.addNode(root);
  const on = createBehaviorEntry({
    kind: 'hover',
    css: 'color:red',
    html: '<i>on</i>',
    js: 'el.dataset.on = "1"',
  });
  const off = createBehaviorEntry({
    kind: 'press',
    enabled: false,
    css: 'scale:2',
    html: '<b>off</b>',
    js: 'el.remove()',
  });
  const n = createNode('rect', { behavior: { entries: [on, off] } });
  graph.addNode(n, root.id);
  return { graph, root, n, on, off };
}

describe('serializeTwin', () => {
  it('returns the document and a patch whose parts are exactly what the document carries', () => {
    const { graph, root } = scene();
    const result = ok(serializeTwin(graph, root.id, {}));
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const reparsed = document.createElement('main');
    reparsed.innerHTML = result.patch.bodyHtml;
    expect(doc.querySelector('main')!.innerHTML).toBe(reparsed.innerHTML);
    expect(doc.querySelector('style[data-crystal-look]')!.textContent).toBe(
      result.patch.lookCss,
    );
    expect(doc.querySelector('style[data-crystal-behavior]')!.textContent).toBe(
      result.patch.behaviorCss,
    );
    expect(
      JSON.parse(doc.getElementById('crystal-layout')!.textContent!),
    ).toEqual(result.patch.model);
    const manifest = JSON.parse(
      doc.getElementById('crystal-behavior')!.textContent!,
    );
    expect(manifest.host).toBe('twin');
    expect(manifest.roots).toEqual([root.id]);
    expect(manifest.pageNodes).toEqual([root.id]);
    expect(result.html).toContain(
      "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    );
  });

  it('lists disabled entries in the patch but not in the document', () => {
    const { graph, root, n, on, off } = scene();
    const result = ok(serializeTwin(graph, root.id, {}));
    expect(result.patch.entries).toEqual([
      { entryId: on.id, nodeId: n.id, js: on.js, enabled: true },
      { entryId: off.id, nodeId: n.id, js: off.js, enabled: false },
    ]);
    expect(result.html).toContain('<i>on</i>');
    expect(result.html).not.toContain('<b>off</b>');
    expect(result.html).not.toContain('scale:2');
  });

  it('forces the twin host and drops additional roots', () => {
    const { graph, root } = scene();
    const page = createNode('frame');
    graph.addNode(page);
    const result = ok(
      serializeTwin(graph, root.id, {
        layout: 'snapshot',
        behavior: { host: 'standalone', additionalRoots: [page.id] },
      }),
    );
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(result.patch.model).not.toBeNull();
    expect(
      JSON.parse(doc.getElementById('crystal-behavior')!.textContent!).host,
    ).toBe('twin');
  });

  it('keeps main width fluid and retains the viewport minimum height', () => {
    const { graph, root } = scene();
    expect(
      ok(
        serializeTwin(graph, root.id, {
          viewport: { width: 393, height: 852 },
        }),
      ).html,
    ).toContain(
      '<main data-crystal-root="' +
        root.id +
        '" style="min-height:852px;width:100%;',
    );
  });

  it('fails without a partial document like the exporter', () => {
    const { graph } = scene();
    expect(serializeTwin(graph, 'missing', {})).toMatchObject({
      ok: false,
      html: '',
    });
  });
});
