import { afterEach, describe, expect, it } from 'vitest';
import { solidFill, type Fill } from '@repo/paint';
import {
  buildTextDocFragment,
  captureTextRange,
  readTextFillRuns,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import {
  bindingTargetKey,
  parseTokenId,
  readTextFillSource,
  type BindingTarget,
} from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';
import { setPropertySource } from '../../src/operations/values/setPropertySource';

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(documents.splice(0).map((doc) => doc.destroy()));
});
const red: Fill = {
  ...solidFill({ r: 1, g: 0, b: 0, a: 1 }),
  referenceId: 'paint',
};
const snapshot = {
  values: new Map([['green', { type: 'color', source: '#00ff00' } as const]]),
  enabledPaths: new Set(['green']),
};

async function fixture(fills: readonly Fill[] = [red], distinct = true) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `text-fill-scope-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const node = createTestNode('text');
  node.id = 'text';
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        { text: 'red', marks: [{ type: 'fills', attrs: { value: fills } }] },
        {
          text: 'same',
          marks: [
            {
              type: 'fills',
              attrs: {
                value: distinct
                  ? fills.map((fill) => ({
                      ...fill,
                      referenceId: `${fill.referenceId}-local`,
                    }))
                  : fills,
              },
            },
          ],
        },
      ],
    },
  ]);
  page.sceneGraph.addNode(node);
  doc.undo.clear();
  const read = () => page.sceneGraph.getNode('text')!;
  const bind = (
    bindingTarget: BindingTarget,
    authoredSource: string | null = '{green}',
  ) =>
    new WorkspaceActionRunner(doc).run('Bind text scope', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: 'text' },
        bindingTarget,
        authoredSource,
        tokenSnapshot: snapshot,
        textFillScope: true,
      }),
    );
  return { doc, page, read, bind };
}
const paintTarget = {
  kind: 'fill',
  fillKey: 'paint',
  field: 'paint',
  itemIndex: 0,
} as const;

describe('explicit text Fill scope source execution', () => {
  it('normalizes equal marked lists with different identities and binds all text in one undo', async () => {
    const { doc, read, bind } = await fixture();
    const before = textFragmentToPmJson(read().components.text!.doc);
    const result = await bind(paintTarget);
    expect(result.ok && result.value.ok).toBe(true);
    const node = read();
    expect(
      readTextFillRuns(node.components.text!.doc, node.components.fills!.fills),
    ).toMatchObject([
      {
        inherited: true,
        fills: [{ referenceId: 'paint', paint: { color: { g: 1 } } }],
      },
    ]);
    expect(node.components.valueSources!.sources['fill:paint:paint']).toEqual({
      source: '{green}',
    });
    expect(doc.undo.undoStackLength).toBe(1);
    doc.undo.undo();
    expect(textFragmentToPmJson(read().components.text!.doc)).toEqual(before);
  });

  it('normalizes only the selected scope and preserves the default and outside paint', async () => {
    const { read, bind } = await fixture();
    const defaults = read().components.fills!.fills;
    const range = captureTextRange(read().components.text!.doc, {
      from: 2,
      to: 7,
    });
    const result = await bind({ ...paintTarget, range });
    expect(result.ok && result.value.ok).toBe(true);
    const node = read();
    const runs = readTextFillRuns(
      node.components.text!.doc,
      node.components.fills!.fills,
    );
    expect(runs.map((run) => run.fills[0]!.paint)).toEqual([
      red.paint,
      { type: 'solid', color: { r: 0, g: 1, b: 0, a: 1 } },
      red.paint,
    ]);
    expect(node.components.fills!.fills).toEqual(defaults);
  });

  it('rejects invalid explicit bindings without changing marks, sources, or history', async () => {
    const { doc, read, bind } = await fixture();
    const before = textFragmentToPmJson(read().components.text!.doc);
    const defaults = read().components.fills!.fills;
    const result = await bind(paintTarget, '{missing}');
    expect(result.ok && result.value.ok).toBe(false);
    expect(textFragmentToPmJson(read().components.text!.doc)).toEqual(before);
    expect(read().components.fills!.fills).toEqual(defaults);
    expect(read().components.valueSources).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
  });

  it('retains distinct second-layer range Tokens while normalizing first-layer binding identities', async () => {
    const second = { ...red, referenceId: 'second' };
    const { doc, read, page, bind } = await fixture([red, second]);
    const leftId = parseTokenId('second-left');
    const rightId = parseTokenId('second-right');
    const greenId = parseTokenId('green');
    doc.tokenStore.addSet({
      id: 'colors',
      name: 'Colors',
      tokens: {
        [leftId]: {
          id: leftId,
          setId: 'colors',
          path: 'second.left',
          name: 'second.left',
          type: 'color',
          value: { type: 'color', source: '#ff0000' },
        },
        [rightId]: {
          id: rightId,
          setId: 'colors',
          path: 'second.right',
          name: 'second.right',
          type: 'color',
          value: { type: 'color', source: '#ff0000' },
        },
        [greenId]: {
          id: greenId,
          setId: 'colors',
          path: 'green',
          name: 'green',
          type: 'color',
          value: { type: 'color', source: '#00ff00' },
        },
      },
    });
    const source = read().components.text!.doc;
    const left = captureTextRange(source, { from: 1, to: 4 });
    const right = captureTextRange(source, { from: 4, to: 8 });
    page.sceneGraph.updateComponent('text', 'valueSources', {
      sources: {
        [bindingTargetKey({
          ...paintTarget,
          fillKey: 'second',
          itemIndex: 1,
          range: left,
        })]: { source: '{second.left}' },
        [bindingTargetKey({
          ...paintTarget,
          fillKey: 'second-local',
          itemIndex: 1,
          range: right,
        })]: { source: '{second.right}' },
      },
    });
    const result = await bind(paintTarget);
    expect(result.ok && result.value.ok).toBe(true);
    const node = read();
    const sources = Object.values(node.components.valueSources!.sources);
    expect(sources).toContainEqual({ source: '{second.left}' });
    expect(sources).toContainEqual({ source: '{second.right}' });
    expect(
      readTextFillSource(
        node,
        { ...paintTarget, fillKey: 'second', itemIndex: 1, range: left },
        source,
      ),
    ).toEqual({ source: '{second.left}' });
    expect(
      readTextFillSource(
        node,
        { ...paintTarget, fillKey: 'second', itemIndex: 1, range: right },
        source,
      ),
    ).toEqual({ source: '{second.right}' });
    await new WorkspaceActionRunner(doc).run(
      'Refresh remapped sources',
      (mutation) => {
        const tokens = doc.tokenStore.getSets().get('colors')!.tokens;
        doc.tokenStore.setToken('colors', rightId, {
          ...tokens.get(rightId)!,
          value: { type: 'color', source: '#0000ff' },
        });
        doc.tokenStore.setToken('colors', greenId, {
          ...tokens.get(greenId)!,
          value: { type: 'color', source: '#ffff00' },
        });
        return propagateValueSources(
          doc,
          mutation,
          new Set(['second.right', 'green']),
        );
      },
    );
    const updated = read();
    const runs = readTextFillRuns(
      updated.components.text!.doc,
      updated.components.fills!.fills,
    );
    expect(runs.map((run) => run.fills[0]!.paint)).toEqual([
      { type: 'solid', color: { r: 1, g: 1, b: 0, a: 1 } },
      { type: 'solid', color: { r: 1, g: 1, b: 0, a: 1 } },
    ]);
    expect(runs.map((run) => run.fills[1]!.paint)).toEqual([
      red.paint,
      { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
    ]);
  });

  it('detaches common ranged ownership across local Fill identities without dropping the second Fill source', async () => {
    const second = { ...red, referenceId: 'second' };
    const { read, page, bind } = await fixture([red, second]);
    const source = read().components.text!.doc;
    const left = captureTextRange(source, { from: 1, to: 4 });
    const right = captureTextRange(source, { from: 4, to: 8 });
    page.sceneGraph.updateComponent('text', 'valueSources', {
      sources: {
        [bindingTargetKey({ ...paintTarget, range: left })]: {
          source: '{green}',
        },
        [bindingTargetKey({
          ...paintTarget,
          fillKey: 'paint-local',
          range: right,
        })]: { source: '{green}' },
        [bindingTargetKey({
          ...paintTarget,
          fillKey: 'second-local',
          itemIndex: 1,
          range: right,
        })]: { source: '{second}' },
      },
    });
    const before = readTextFillRuns(source, read().components.fills!.fills).map(
      (run) => run.fills,
    );
    const result = await bind(paintTarget, null);
    expect(result.ok && result.value.ok).toBe(true);
    expect(readTextFillSource(read(), paintTarget, source)).toBeUndefined();
    expect(Object.values(read().components.valueSources!.sources)).toEqual([
      { source: '{second}' },
    ]);
    expect(
      readTextFillRuns(
        read().components.text!.doc,
        read().components.fills!.fills,
      ).map((run) => run.fills),
    ).toEqual(before);
  });

  it('splits a detached range owner around a partial scope while retaining independent opacity', async () => {
    const { read, page, bind } = await fixture([red], false);
    const source = read().components.text!.doc;
    const full = captureTextRange(source, { from: 1, to: 8 });
    page.sceneGraph.updateComponent('text', 'valueSources', {
      sources: {
        [bindingTargetKey({ ...paintTarget, range: full })]: {
          source: '{green}',
        },
        [bindingTargetKey({ ...paintTarget, field: 'opacity', range: full })]: {
          source: '{opacity}',
        },
      },
    });
    const middle = captureTextRange(source, { from: 2, to: 7 });
    const result = await bind({ ...paintTarget, range: middle }, null);
    expect(result.ok && result.value.ok).toBe(true);
    expect(
      readTextFillSource(read(), { ...paintTarget, range: middle }, source),
    ).toBeUndefined();
    expect(
      readTextFillSource(
        read(),
        { ...paintTarget, range: { from: 1, to: 2 } },
        source,
      ),
    ).toEqual({ source: '{green}' });
    expect(
      readTextFillSource(
        read(),
        { ...paintTarget, range: { from: 7, to: 8 } },
        source,
      ),
    ).toEqual({ source: '{green}' });
    expect(
      readTextFillSource(
        read(),
        { ...paintTarget, field: 'opacity', range: full },
        source,
      ),
    ).toEqual({ source: '{opacity}' });
  });

  it('detaches a range inherited from default paint while preserving outside paint and opacity sources', async () => {
    const { read, page, bind } = await fixture();
    page.sceneGraph.replaceCollectionItems('text', 'fills', [red]);
    page.sceneGraph.updateComponent('text', 'text', {
      doc: buildTextDocFragment([{ runs: [{ text: 'redsame', marks: [] }] }]),
    });
    page.sceneGraph.updateComponent('text', 'valueSources', {
      sources: {
        'fill:paint:paint': { source: '{green}' },
        'fill:paint:opacity': { source: '{opacity}' },
      },
    });
    const source = read().components.text!.doc;
    const range = captureTextRange(source, { from: 2, to: 7 });
    const result = await bind({ ...paintTarget, range }, null);
    expect(result.ok && result.value.ok).toBe(true);
    expect(
      readTextFillSource(read(), { ...paintTarget, range }, source),
    ).toBeUndefined();
    expect(
      readTextFillSource(
        read(),
        { ...paintTarget, range: { from: 1, to: 2 } },
        source,
      ),
    ).toEqual({ source: '{green}' });
    expect(
      readTextFillSource(
        read(),
        { ...paintTarget, field: 'opacity', range },
        source,
      ),
    ).toEqual({ source: '{opacity}' });
  });

  it('binds one gradient stop while preserving other Fill sources and independent opacity', async () => {
    const gradient: Fill = {
      ...red,
      opacity: 0.4,
      paint: {
        type: 'linear-gradient',
        angle: 45,
        stops: [
          { id: 'start', position: 0, color: { r: 1, g: 0, b: 0, a: 0.5 } },
          { id: 'end', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
    };
    const second = { ...red, referenceId: 'second' };
    const { page, read, bind } = await fixture([gradient, second], false);
    const range = captureTextRange(read().components.text!.doc, {
      from: 1,
      to: 8,
    });
    const opacityKey = bindingTargetKey({
      ...paintTarget,
      field: 'opacity',
      range,
    });
    const secondKey = bindingTargetKey({
      ...paintTarget,
      fillKey: 'second',
      itemIndex: 1,
      range,
    });
    page.sceneGraph.updateComponent('text', 'valueSources', {
      sources: {
        [opacityKey]: { source: '{opacity}' },
        [secondKey]: { source: '{second}' },
      },
    });
    const result = await bind({ ...paintTarget, stopId: 'start', range });
    expect(result.ok && result.value.ok).toBe(true);
    const node = read();
    const fill = readTextFillRuns(
      node.components.text!.doc,
      node.components.fills!.fills,
    )[0]!.fills[0]!;
    expect(fill.opacity).toBe(0.4);
    expect(fill.paint).toMatchObject({
      type: 'linear-gradient',
      angle: 45,
      stops: [
        { id: 'start', color: { g: 1 } },
        gradient.paint.type === 'linear-gradient'
          ? gradient.paint.stops[1]
          : {},
      ],
    });
    expect(node.components.valueSources!.sources[opacityKey]).toEqual({
      source: '{opacity}',
    });
    expect(node.components.valueSources!.sources[secondKey]).toEqual({
      source: '{second}',
    });
    const detached = await bind(
      { ...paintTarget, stopId: 'start', range },
      null,
    );
    expect(detached.ok && detached.value.ok).toBe(true);
    expect(
      readTextFillSource(read(), { ...paintTarget, stopId: 'start', range }),
    ).toBeUndefined();
    expect(read().components.valueSources!.sources[opacityKey]).toEqual({
      source: '{opacity}',
    });
    expect(read().components.valueSources!.sources[secondKey]).toEqual({
      source: '{second}',
    });
  });
});
