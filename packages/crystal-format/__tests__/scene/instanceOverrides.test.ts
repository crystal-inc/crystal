import { afterEach, describe, expect, it } from 'vitest';
import { resolveInstanceTree } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

// The override an agent wrote live: entry 1 names visibility as a `layer-field`,
// which no engine property schema resolves, so the renderer refused the instance.
const CONTENT = {
  layerPath: ['label-layer'],
  property: { field: 'content', kind: 'text-field' },
  value: { kind: 'value', value: '2000' },
};
const LAYER_FIELD_VISIBLE = {
  layerPath: ['badge-layer'],
  property: { field: 'visible', kind: 'layer-field' },
  value: { kind: 'value', value: false },
};
const CANONICAL_VISIBLE = {
  layerPath: ['badge-layer'],
  property: {
    kind: 'component-field',
    component: 'appearance',
    path: ['visible'],
  },
  value: { kind: 'value', value: false },
};

const SET =
  '<ComponentSet id="card" axes={[]} defaultVariant="card-v"><Variant id="card-v" variant={{}} w={200} h={80}>' +
  '<Text id="label" layer="label-layer" w={100} h={20}>Total</Text>' +
  '<Rect id="badge" layer="badge-layer" w={16} h={16}/>' +
  '</Variant></ComponentSet>';

const docText = (overrides: readonly unknown[]) =>
  `<Crystal version="1"><Page id="p" name="Page">${SET}<Instance id="pv3-w-fin" of="card-v" ofSet="card" overrides={${JSON.stringify(overrides)}}/></Page></Crystal>`;

describe('instance overrides are validated by the engine on write', () => {
  for (const dialect of ['v1', 'agent'] as const) {
    const options = dialect === 'agent' ? ({ dialect: 'agent' } as const) : {};

    it(`strict ${dialect} parse refuses a non-canonical property target and teaches the canonical one`, () => {
      const parsed = parse(docText([CONTENT, LAYER_FIELD_VISIBLE]), {
        mode: 'strict',
        ...options,
      });
      expect(parsed.ok).toBe(false);
      const refused = parsed.diagnostics.find((d) => d.attr === 'overrides');
      expect(refused).toMatchObject({
        code: 'invalid-attr',
        nodeId: 'pv3-w-fin',
      });
      expect(refused?.message).toContain(
        'overrides[1].property is not a canonical property target',
      );
      expect(refused?.message).toContain(
        '{"kind":"component-field","component":"appearance","path":["visible"]}',
      );
      expect(refused?.expected).toContain(
        '{"kind":"component-field","component":"appearance","path":["visible"]}',
      );
      expect(refused?.got).toContain('badge-layer');
    });

    it(`lenient ${dialect} parse drops only the refused entry`, () => {
      const parsed = parse(docText([CONTENT, LAYER_FIELD_VISIBLE]), {
        mode: 'lenient',
        ...options,
      });
      expect(parsed.doc.nodes.get('pv3-w-fin')?.attrs.overrides).toEqual([
        CONTENT,
      ]);
      expect(parsed.diagnostics.filter((d) => d.attr === 'overrides')).toEqual([
        expect.objectContaining({
          code: 'invalid-attr',
          nodeId: 'pv3-w-fin',
          loss: 'part',
          detail: 'entry 1 (layer "badge-layer")',
        }),
      ]);
    });

    it(`strict ${dialect} parse accepts the canonical visibility override`, () => {
      const parsed = parse(docText([CONTENT, CANONICAL_VISIBLE]), {
        mode: 'strict',
        ...options,
      });
      expect(parsed.diagnostics).toEqual([]);
    });
  }

  describe('applyPatch', () => {
    let doc: WorkspaceDoc | undefined;
    afterEach(async () => {
      await doc?.destroy();
      doc = undefined;
    });

    async function seedWith(
      overrides: readonly unknown[],
      backend: 'yjs' | 'compact' = 'yjs',
    ) {
      doc = await WorkspaceTesting.open({
        workspaceId: `instance-overrides-${Math.random()}`,
        backend,
      });
      const parsed = parse(docText(overrides), { mode: 'strict' });
      expect(parsed.diagnostics).toEqual([]);
      const result = await applyPatch(
        doc,
        diff(fromWorkspace(doc), parsed.doc),
        { label: 'Seed' },
      );
      expect(result.rejected).toEqual([]);
      return doc;
    }

    it('rejects a set that writes a non-canonical override as invalid-attrs', async () => {
      const workspace = await seedWith([CONTENT]);
      const result = await applyPatch(
        workspace,
        [
          {
            op: 'set',
            id: 'pv3-w-fin',
            attrs: { overrides: [CONTENT, LAYER_FIELD_VISIBLE] },
            unset: [],
          },
        ],
        { label: 'Agent edit', authority: { kind: 'agent' } },
      );
      expect(result.rejected).toEqual([
        expect.objectContaining({ reason: 'invalid-attrs' }),
      ]);
      expect(result.rejected[0]!.message).toContain(
        '{"kind":"component-field","component":"appearance","path":["visible"]}',
      );
      expect(
        fromWorkspace(workspace).nodes.get('pv3-w-fin')?.attrs.overrides,
      ).toEqual([CONTENT]);
    });

    it('applies the canonical visibility override: the layer resolves hidden in the instance', async () => {
      const workspace = await seedWith([CONTENT]);
      const result = await applyPatch(
        workspace,
        [
          {
            op: 'set',
            id: 'pv3-w-fin',
            attrs: { overrides: [CONTENT, CANONICAL_VISIBLE] },
            unset: [],
          },
        ],
        { label: 'Agent edit', authority: { kind: 'agent' } },
      );
      expect(result.rejected).toEqual([]);
      const tree = resolveInstanceTree({
        pageId: 'p',
        graph: workspace.getPage('p')!.sceneGraph,
        components: workspace.componentIndex,
        instanceId: 'pv3-w-fin',
      });
      const badge = tree?.layers.find((layer) =>
        (layer.layerPath as readonly string[]).includes('badge-layer'),
      );
      expect(badge?.node.components.appearance.visible).toBe(false);
      const label = tree?.layers.find((layer) =>
        (layer.layerPath as readonly string[]).includes('label-layer'),
      );
      expect(label?.node.components.appearance.visible).toBe(true);
    });

    it('still reads and prints a stored non-canonical override', async () => {
      const workspace = await seedWith([CONTENT], 'compact');
      // Stored before this check existed: written straight into the graph.
      const graph = workspace.getPage('p')!.sceneGraph;
      await workspace.atomic('Legacy', () => {
        graph.updateComponent('pv3-w-fin', 'instanceOverrides', {
          properties: [CONTENT, LAYER_FIELD_VISIBLE],
        } as never);
      });
      const read = fromWorkspace(workspace);
      const stored = read.nodes.get('pv3-w-fin')?.attrs.overrides;
      expect(stored).toHaveLength(2);
      expect(stored).toEqual(
        expect.arrayContaining([CONTENT, LAYER_FIELD_VISIBLE]),
      );
      expect(print(read)).toContain('layer-field');
    });
  });
});
