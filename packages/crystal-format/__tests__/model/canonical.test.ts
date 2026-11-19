import { afterEach, describe, expect, it } from 'vitest';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { canonicalString, sameCanonical, sameDocumentJson } from '../../src/model/canonical';
import { documentEquals } from '../../src/model/document';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

/** ~30 KB — well past the 16 384-code-unit DEFAULT per-string cap of `canonicalJsonStringify`. */
const DATA_URL = `data:image/png;base64,${'iVBORw0KGgo'.repeat(2800)}`;
const LONG_RUN = 'lorem ipsum '.repeat(1700).slice(0, 20_000);

let doc: WorkspaceDoc | undefined;
afterEach(async () => {
  await doc?.destroy();
  doc = undefined;
});

async function seed(workspaceId: string, runText: string): Promise<WorkspaceDoc> {
  const workspace = await WorkspaceTesting.open({ workspaceId });
  const graph = workspace.getPages()[0]!.sceneGraph;
  await workspace.atomic('seed', () => {
    const image = createNode('image', { transform: { x: 0, y: 0, width: 64, height: 64 }, image: { src: DATA_URL, fit: 'fill' } });
    image.id = 'img';
    graph.addNode(image, null);
    const text = createNode('text', { transform: { x: 0, y: 80, width: 400, height: 40 } });
    text.id = 'long';
    graph.addNode(text, null);
    setPlainTextOnYFragment(graph.getNode('long')!.components.text!.doc, runText);
  });
  return workspace;
}

it('compares projected records with the same semantics as their canonical fingerprints', () => {
  for (const [left, right] of [
    [{ b: 2, a: 1 }, { a: 1, b: 2 }],
    [{ optional: undefined }, {}],
    [[undefined], [null]],
    [[-0], [0]],
    [[1, 2], [2, 1]],
    [false, 0],
    [undefined, null],
  ]) {
    expect(sameDocumentJson(left, right)).toBe(sameCanonical(left, right));
  }
});

describe('canonical helper', () => {
  it('treats undefined members as absent and a top-level undefined as its own value', () => {
    expect(sameCanonical({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameCanonical([undefined], [null])).toBe(true);
    expect(sameCanonical(undefined, undefined)).toBe(true);
    expect(sameCanonical(undefined, null)).toBe(false);
    expect(canonicalString({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('accepts strings far past the 16 384 default cap', () => {
    expect(() => canonicalString({ src: DATA_URL, text: LONG_RUN })).not.toThrow();
  });

  it('fromWorkspace → print → parse round-trips a data-URL image and a 20 000-char text run', async () => {
    doc = await seed('canonical-roundtrip', LONG_RUN);
    const model = fromWorkspace(doc);
    expect(model.nodes.get('img')?.attrs.src).toBe(DATA_URL);
    const printed = print(model);
    const reparsed = parse(printed, { mode: 'strict' });
    expect(reparsed.diagnostics).toEqual([]);
    expect(documentEquals(reparsed.doc, model)).toBe(true);
  });

  it('documentEquals and diff compare two such documents', async () => {
    doc = await seed('canonical-diff', LONG_RUN);
    const a = fromWorkspace(doc);
    const again = fromWorkspace(doc);
    const long = a.nodes.get('long')!;
    const edited = parse(print(a).replace(LONG_RUN, `${LONG_RUN.slice(0, -1)}!`), { mode: 'strict' }).doc;
    expect(documentEquals(a, again)).toBe(true);
    expect(documentEquals(a, edited)).toBe(false);
    expect(diff(a, again)).toEqual([]);
    expect(diff(a, edited)).toEqual([{ op: 'text', id: long.id, doc: edited.nodes.get('long')!.text }]);
  });
});
