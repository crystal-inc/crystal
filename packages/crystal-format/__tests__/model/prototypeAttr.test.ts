import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { ownPrototype } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { diff } from '../../src/diff/diff';
import { merge3 } from '../../src/diff/merge3';
import {
  ATTR_BY_NAME,
  SUMMARY_ATTRS,
  componentsFromAttrs,
} from '../../src/model/attrs';
import {
  documentEquals,
  emptyDocument,
  withNode,
} from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';
import { readWindow } from '../../src/window/window';

const toHome = {
  id: 'a',
  trigger: { kind: 'click' },
  action: {
    kind: 'navigate',
    frameId: 'home',
    transition: {
      kind: 'slide-in',
      direction: 'left',
      durationMs: 300,
      easing: 'ease-out',
    },
  },
};
const back = { id: 'b', trigger: { kind: 'click' }, action: { kind: 'back' } };
const value = {
  interactions: [toHome, back],
  flowStart: { name: 'Sign <up>' },
};

const wrap = (body: string) =>
  `<Crystal version="1" baseFontSize={16}>\n  <Page id="p1" name="Home">\n${body}\n  </Page>\n</Crystal>\n`;
const line = (prototype: unknown, tag = 'Rect') =>
  wrap(
    `    <${tag} id="r" x={0} y={0} w={10} h={10} prototype={${JSON.stringify(prototype)}} />`,
  );

const node = (
  id: string,
  extra: Record<string, unknown> = {},
  parentId: string | null = null,
): CrystalNode => ({
  id,
  type: id.startsWith('f') ? 'frame' : 'rect',
  pageId: 'p1',
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
  text: null,
});
const doc = (...nodes: CrystalNode[]): CrystalDocument =>
  nodes.reduce(withNode, {
    ...emptyDocument(),
    pages: [{ id: 'p1', name: 'Home' }],
  });

describe('prototype attribute: text', () => {
  it('round-trips strictly, printed after behavior with every < escaped', () => {
    const { doc: parsed, diagnostics } = parse(line(value), { mode: 'strict' });
    expect(diagnostics).toEqual([]);
    expect(parsed.nodes.get('r')!.attrs.prototype).toEqual(value);
    const printed = print(parsed);
    expect(printed).toContain('prototype={');
    expect(printed).not.toContain('Sign <up>');
    expect(printed).toContain('Sign \\u003cup>');
    const withBehavior = print(
      withNode(parsed, {
        ...parsed.nodes.get('r')!,
        attrs: {
          ...parsed.nodes.get('r')!.attrs,
          behavior: [{ id: 'e', kind: 'hover', title: 'x', enabled: true }],
        },
      }),
    );
    expect(withBehavior.indexOf(' behavior=')).toBeLessThan(
      withBehavior.indexOf(' prototype='),
    );
    const again = parse(printed, { mode: 'strict' });
    expect(documentEquals(again.doc, parsed)).toBe(true);
  });

  it.each(['strict', 'lenient'] as const)(
    'normalizes an empty component to no attribute (%s)',
    (mode) => {
      const { doc: parsed, diagnostics } = parse(line({ interactions: [] }), {
        mode,
      });
      expect(diagnostics).toEqual([]);
      expect(parsed.nodes.get('r')!.attrs).not.toHaveProperty('prototype');
    },
  );

  it.each<[string, unknown]>([
    [
      'an invalid interaction',
      { interactions: [{ ...back, trigger: { kind: 'hover' } }] },
    ],
    ['a repeated id', { interactions: [back, back] }],
    [
      'a clamped duration',
      {
        interactions: [
          {
            ...toHome,
            action: {
              ...toHome.action,
              transition: { ...toHome.action.transition, durationMs: 99_999 },
            },
          },
        ],
      },
    ],
    [
      'an untrimmed flow name',
      { interactions: [], flowStart: { name: ' Main' } },
    ],
    ['an unknown key', { interactions: [back], extra: 1 }],
    ['a non-object', [back]],
  ])('strict parse rejects %s', (_label, prototype) => {
    expect(parse(line(prototype), { mode: 'strict' }).ok).toBe(false);
  });

  it('lenient parse drops a bad interaction as a lost part and keeps the rest', () => {
    const { doc: parsed, diagnostics } = parse(
      line({
        interactions: [
          back,
          { id: 'x', trigger: { kind: 'hover' }, action: { kind: 'back' } },
        ],
      }),
      { mode: 'lenient' },
    );
    expect(parsed.nodes.get('r')!.attrs.prototype).toEqual({
      interactions: [back],
    });
    expect(
      diagnostics.map((d) => [d.attr, d.detail, d.loss, d.partId]),
    ).toEqual([['prototype', 'interaction 1 "x"', 'part', 'x']]);
    expect(diagnostics[0]!.message).toContain('trigger.kind');
  });

  it('lenient parse generates a missing id and regenerates a repeated one', () => {
    const { doc: parsed, diagnostics } = parse(
      line({
        interactions: [
          back,
          back,
          { trigger: { kind: 'click' }, action: { kind: 'close-overlay' } },
        ],
      }),
      { mode: 'lenient' },
    );
    const ids = (
      parsed.nodes.get('r')!.attrs.prototype as {
        interactions: { id: string }[];
      }
    ).interactions.map((i) => i.id);
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBe('b');
    expect(new Set(ids).size).toBe(3);
    expect(diagnostics.map((d) => d.detail)).toEqual([
      'interaction 1 "b"',
      'interaction 2',
    ]);
  });

  it('lenient parse clamps and trims, reporting each change', () => {
    const { doc: parsed, diagnostics } = parse(
      line({
        interactions: [
          { ...back, trigger: { kind: 'after-delay', delayMs: -1 } },
        ],
        flowStart: { name: ' Main ' },
      }),
      { mode: 'lenient' },
    );
    expect(parsed.nodes.get('r')!.attrs.prototype).toEqual({
      interactions: [{ ...back, trigger: { kind: 'after-delay', delayMs: 0 } }],
      flowStart: { name: 'Main' },
    });
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics.every((d) => d.loss === undefined)).toBe(true);
  });

  it('lenient parse drops a non-object value whole', () => {
    const { doc: parsed, diagnostics } = parse(line([back]), {
      mode: 'lenient',
    });
    expect(parsed.nodes.get('r')!.attrs).not.toHaveProperty('prototype');
    expect(diagnostics.map((d) => [d.attr, d.loss])).toEqual([
      ['prototype', 'value'],
    ]);
  });

  it('refuses prototype on a slice', () => {
    const { diagnostics } = componentsFromAttrs(
      'slice',
      {
        name: 'S',
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        prototype: { interactions: [back] },
      } as never,
      null,
    );
    expect(diagnostics.map((d) => d.message)).toEqual([
      'prototype: not supported on Slice nodes',
    ]);
  });

  it('summarizes as interactions="<n>", a name no attribute uses', () => {
    expect(SUMMARY_ATTRS.has('interactions')).toBe(true);
    expect(ATTR_BY_NAME.has('interactions')).toBe(false);
  });
});

describe('prototype attribute: model', () => {
  it('collapsed window lines summarize the interactions and parse back without them', () => {
    let d = doc(node('f1'), node('focus', {}, 'f1'));
    d = withNode(d, {
      ...node('f2', { prototype: value }),
      attrs: { ...node('f2').attrs, x: 5000, y: 5000, prototype: value },
    });
    const { text, collapsedIds } = readWindow(d, {
      pageId: 'p1',
      focusIds: ['focus'],
      maxChars: 400,
    });
    expect(collapsedIds.has('f2')).toBe(true);
    const f2Line = text.split('\n').find((l) => l.includes('id="f2"'))!;
    expect(f2Line).toContain('interactions="2"');
    expect(f2Line).not.toContain('prototype=');
    const parsed = parse(text, { mode: 'strict' });
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.doc.nodes.get('f2')!.attrs).not.toHaveProperty(
      'interactions',
    );
  });

  it('merge3 treats prototype as one attribute', () => {
    const b = doc(node('a', { prototype: { interactions: [back] } }));
    const ours = doc(
      node('a', { prototype: { interactions: [back, toHome] } }),
    );
    const theirs = doc(
      node('a', {
        prototype: { interactions: [back], flowStart: { name: 'Main' } },
      }),
    );
    const { patch, conflicts } = merge3(b, ours, theirs, {
      sameAttr: 'theirs',
    });
    expect(conflicts).toEqual([
      { kind: 'attr', id: 'a', attr: 'prototype', resolvedWith: 'theirs' },
    ]);
    expect(documentEquals(applyPatchToModel(theirs, patch), theirs)).toBe(true);
    const identical = merge3(b, ours, ours, { sameAttr: 'theirs' });
    expect(identical.conflicts).toEqual([]);
  });
});

describe('prototype attribute: workspace', () => {
  let workspace: WorkspaceDoc;
  afterEach(async () => {
    await workspace?.destroy();
  });

  it('writes, updates and removes the component through applyPatch', async () => {
    workspace = await WorkspaceTesting.open({ workspaceId: 'ap-prototype-1' });
    const page = workspace.getPages()[0]!.id;
    const model = fromWorkspace(workspace);
    const rect = (extra: Record<string, unknown>): CrystalNode => ({
      ...node('r', extra),
      pageId: page,
    });
    expect(
      (
        await applyPatch(
          workspace,
          diff(model, withNode(model, rect({ prototype: value }))),
          { label: 't' },
        )
      ).rejected,
    ).toEqual([]);
    const graph = workspace.getPage(page)!.sceneGraph;
    expect(graph.getNode('r')?.components.prototype).toEqual(value);
    expect(fromWorkspace(workspace).nodes.get('r')!.attrs.prototype).toEqual(
      value,
    );
    const edited = withNode(
      fromWorkspace(workspace),
      rect({ prototype: { interactions: [back] } }),
    );
    expect(
      (
        await applyPatch(workspace, diff(fromWorkspace(workspace), edited), {
          label: 't',
        })
      ).rejected,
    ).toEqual([]);
    expect(graph.getNode('r')?.components.prototype).toEqual({
      interactions: [back],
    });
    const cleared = withNode(fromWorkspace(workspace), rect({}));
    expect(
      (
        await applyPatch(workspace, diff(fromWorkspace(workspace), cleared), {
          label: 't',
        })
      ).rejected,
    ).toEqual([]);
    expect(graph.getNode('r')?.components.prototype).toBeUndefined();
  });

  it('rejects an invalid component as invalid-attrs and writes nothing', async () => {
    workspace = await WorkspaceTesting.open({ workspaceId: 'ap-prototype-2' });
    const page = workspace.getPages()[0]!.id;
    const result = await applyPatch(
      workspace,
      [
        {
          op: 'add',
          node: {
            ...node('r', { prototype: { interactions: [back, back] } }),
            pageId: page,
          },
          index: 0,
        },
      ],
      { label: 't' },
    );
    expect(result.rejected.map((r) => r.reason)).toEqual(['invalid-attrs']);
  });

  describe("on an <Instance>: the instance's own prototype", () => {
    const interactionsTarget = {
      kind: 'component-field',
      component: 'prototype',
      path: ['interactions'],
    } as const;
    /** A page holding a component, one plain Frame and one Instance `i`. */
    async function open(id: string, overrides: readonly unknown[] = []) {
      workspace = await WorkspaceTesting.open({ workspaceId: id });
      const graph = workspace.getPages()[0]!.sceneGraph;
      const frame = (name: string, components: object, parent?: string) =>
        graph.addNode(
          { ...createTestNode('frame', components), id: name, name },
          parent,
        );
      frame('home', {});
      frame('set', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      frame('variant', { componentVariant: { coordinates: {} } }, 'set');
      frame('i', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        instanceOverrides: { properties: overrides },
      });
      return graph;
    }
    const editorOverride = (value: unknown) => ({
      layerPath: [],
      property: interactionsTarget,
      value: { kind: 'value', value },
    });
    const name = {
      layerPath: [],
      property: { kind: 'node-field', field: 'name' },
      value: { kind: 'value', value: 'Buy' },
    };
    const setAttrs = (attrs: object, unset: readonly string[] = []) =>
      applyPatch(workspace, [{ op: 'set', id: 'i', attrs, unset } as never], {
        label: 't',
      });
    const printed = () => fromWorkspace(workspace).nodes.get('i')!.attrs;

    it('replaces the interactions the editor wrote', async () => {
      const graph = await open('ap-prototype-instance-1', [
        name,
        editorOverride([toHome]),
      ]);
      expect(printed().prototype).toEqual({ interactions: [toHome] });
      expect(printed().overrides).toEqual([name]);

      const next = { interactions: [back], flowStart: { name: 'Main' } };
      expect((await setAttrs({ prototype: next })).rejected).toEqual([]);
      expect(ownPrototype(graph.getNode('i')!.components)).toEqual(next);
      expect(graph.getNode('i')!.components.prototype).toBeUndefined();
      expect(printed().prototype).toEqual(next);
      expect(printed().overrides).toEqual([name]);
    });

    it('keeps it through an edit of the overrides and removes it whole', async () => {
      const graph = await open('ap-prototype-instance-2', [
        editorOverride([toHome]),
      ]);
      expect((await setAttrs({ overrides: [name] })).rejected).toEqual([]);
      expect(printed().prototype).toEqual({ interactions: [toHome] });
      expect((await setAttrs({}, ['prototype'])).rejected).toEqual([]);
      expect(ownPrototype(graph.getNode('i')!.components)).toBeUndefined();
      expect(printed().overrides).toEqual([name]);
    });

    it('refuses it among the overrides, where a write would be lost', async () => {
      await open('ap-prototype-instance-5', [editorOverride([toHome])]);
      const result = await setAttrs({ overrides: [editorOverride([back])] });
      expect(result.rejected[0]?.message).toContain('prototype={…}');
      expect(printed().prototype).toEqual({ interactions: [toHome] });
    });

    it('adds an Instance with one, and prints it back the same', async () => {
      const graph = await open('ap-prototype-instance-3');
      const text = wrap(
        `    <Instance id="j" x={0} y={0} w={10} h={10} of="variant" ofSet="set" prototype={${JSON.stringify({ interactions: [back] })}} />`,
      );
      const { doc: parsed, diagnostics } = parse(text, { mode: 'strict' });
      expect(diagnostics).toEqual([]);
      const added = parsed.nodes.get('j')!;
      const result = await applyPatch(
        workspace,
        [
          {
            op: 'add',
            node: { ...added, pageId: workspace.getPages()[0]!.id },
            index: 0,
          },
        ],
        { label: 't' },
      );
      expect(result.rejected).toEqual([]);
      expect(graph.getNode('j')!.components.prototype).toBeUndefined();
      expect(
        graph.getNode('j')!.components.instanceOverrides!.properties,
      ).toEqual([editorOverride([back])]);
      expect(fromWorkspace(workspace).nodes.get('j')!.attrs.prototype).toEqual({
        interactions: [back],
      });
    });

    it('follows a frame that becomes an Instance and back', async () => {
      const graph = await open('ap-prototype-instance-4');
      const patch = (attrs: object, unset: readonly string[] = []) =>
        applyPatch(
          workspace,
          [{ op: 'set', id: 'home', attrs, unset } as never],
          { label: 't' },
        );
      const own = { interactions: [back] };
      await patch({ prototype: own });
      expect((await patch({ of: 'variant', ofSet: 'set' })).rejected).toEqual(
        [],
      );
      expect(graph.getNode('home')!.components.prototype).toBeUndefined();
      expect(ownPrototype(graph.getNode('home')!.components)).toEqual(own);
      expect((await patch({}, ['of', 'ofSet'])).rejected).toEqual([]);
      expect(graph.getNode('home')!.components.prototype).toEqual(own);
      expect(
        graph.getNode('home')!.components.instanceOverrides,
      ).toBeUndefined();
    });
  });
});
