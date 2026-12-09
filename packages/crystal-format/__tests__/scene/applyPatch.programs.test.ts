import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { ProgramDefinition } from '@repo/paint';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { documentPrograms } from '../../src/model/document';
import type { CrystalPatchOp } from '../../src/diff/patch';
import { workspacePageFingerprint } from '../../src/fingerprint/pageFingerprint';
import { applyPatch } from '../../src/scene/applyPatch';
import { CrystalProjection } from '../../src/scene/CrystalProjection';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { parse } from '../../src/text/parse';
import { readWindow } from '../../src/window/window';

const program = (id: string, name = id): ProgramDefinition => ({
  id,
  name,
  role: 'fill',
  source:
    'uniform float speed;\nhalf4 main(float2 p) { return p.x < speed ? half4(1) : half4(0); }',
  inputs: [
    {
      name: 'speed',
      label: 'Speed',
      type: 'number',
      min: 0,
      max: 10,
      default: 1.5,
    },
  ],
});
const add = (def: ProgramDefinition): CrystalPatchOp => ({
  op: 'program',
  action: 'add',
  id: def.id,
  definition: def,
});

let doc: WorkspaceDoc | undefined;
let sequence = 0;
afterEach(async () => {
  await doc?.destroy();
  doc = undefined;
});

for (const backend of ['yjs', 'compact'] as const) {
  describe(`applyPatch programs (${backend})`, () => {
    const open = async (): Promise<WorkspaceDoc> => {
      doc = await WorkspaceTesting.open({
        workspaceId: `programs-${backend}-${sequence++}`,
        backend,
      });
      return doc;
    };

    it('upserts and removes programs in one atomic step (one undo)', async () => {
      const ws = await open();
      expect(
        (
          await applyPatch(ws, [add(program('a')), add(program('b'))], {
            label: 'Seed programs',
          })
        ).rejected,
      ).toEqual([]);
      const patch: CrystalPatchOp[] = [
        {
          op: 'program',
          action: 'update',
          id: 'a',
          definition: program('a', 'A2'),
        },
        { op: 'program', action: 'remove', id: 'b' },
        add(program('c')),
      ];
      const result = await applyPatch(ws, patch, {
        label: 'Edit programs',
        authority: { kind: 'agent' },
      });
      expect(result.rejected).toEqual([]);
      expect(result.applied).toBe(3);
      expect(ws.programs.list().map((def) => [def.id, def.name])).toEqual([
        ['a', 'A2'],
        ['c', 'c'],
      ]);
      expect(ws.undo.peekUndoLabel()).toBe('Edit programs');
      ws.undo.undo();
      expect(ws.programs.list().map((def) => [def.id, def.name])).toEqual([
        ['a', 'a'],
        ['b', 'b'],
      ]);
      ws.undo.redo();
      expect(ws.programs.list().map((def) => def.id)).toEqual(['a', 'c']);
    });

    it('rejects an invalid definition with invalid-attrs and still applies every other op', async () => {
      const ws = await open();
      const invalid = { ...program('bad'), source: '' };
      const result = await applyPatch(
        ws,
        [
          add(invalid),
          add(program('good')),
          {
            op: 'page',
            action: 'rename',
            id: ws.getPages()[0]!.id,
            name: 'Renamed',
          },
        ],
        { label: 'Mixed' },
      );
      expect(result.rejected.map((r) => [r.reason, r.id])).toEqual([
        ['invalid-attrs', 'bad'],
      ]);
      expect(ws.programs.list().map((def) => def.id)).toEqual(['good']);
      expect(ws.getPages()[0]!.name).toBe('Renamed');
    });

    it('lets a scoped agent add a NEW program but not update or remove one', async () => {
      const ws = await open();
      const page = ws.getPages()[0]!;
      const frame = parse(
        `<Crystal version="1"><Page id="${page.id}" name="${page.name}"><Frame id="mine" x={0} y={0} w={100} h={100} /></Page></Crystal>`,
        { mode: 'strict' },
      );
      await applyPatch(ws, diff(fromWorkspace(ws), frame.doc), {
        label: 'Frame',
      });
      expect(
        (await applyPatch(ws, [add(program('shared'))], { label: 'Seed' }))
          .rejected,
      ).toEqual([]);
      for (const authority of [
        { kind: 'agent' as const, scopeRootIds: ['mine'] },
        { kind: 'agent' as const, scopeTokenSets: [] },
      ]) {
        const result = await applyPatch(
          ws,
          [
            add(program(`new-${authority.scopeRootIds ? 'frame' : 'tokens'}`)),
            add(program('shared', 'Re-added over an existing one')),
            {
              op: 'program',
              action: 'update',
              id: 'shared',
              definition: program('shared', 'Changed'),
            },
            { op: 'program', action: 'remove', id: 'shared' },
          ],
          { label: 'Scoped', authority },
        );
        expect(
          result.rejected.map((r) => [
            r.op.op,
            'action' in r.op ? r.op.action : null,
            r.reason,
            r.id,
          ]),
        ).toEqual([
          ['program', 'add', 'outside-scope', 'shared'],
          ['program', 'update', 'outside-scope', 'shared'],
          ['program', 'remove', 'outside-scope', 'shared'],
        ]);
      }
      expect(ws.programs.list().map((def) => [def.id, def.name])).toEqual([
        ['new-frame', 'new-frame'],
        ['new-tokens', 'new-tokens'],
        ['shared', 'shared'],
      ]);
    });

    it('round-trips through fromWorkspace and diff, and the projection follows registry changes', async () => {
      const ws = await open();
      const projection = CrystalProjection.attach(ws);
      try {
        const parsed = parse(
          `<Crystal version="1"><Programs><Program id="p1" name="Field" role="fill" inputs={[{"default":1.5,"label":"Speed","max":10,"min":0,"name":"speed","type":"number"}]}><Source>half4 main(float2 p) { return half4(1); }</Source></Program></Programs><Page id="${ws.getPages()[0]!.id}" name="${ws.getPages()[0]!.name}" /></Crystal>`,
          { mode: 'strict' },
        );
        expect(parsed.diagnostics).toEqual([]);
        expect(
          (
            await applyPatch(ws, diff(fromWorkspace(ws), parsed.doc), {
              label: 'Import',
            })
          ).rejected,
        ).toEqual([]);
        expect(diff(fromWorkspace(ws), parsed.doc)).toEqual([]);
        expect(projection.current().programs).toEqual(
          fromWorkspace(ws).programs,
        );
        const before = projection.current();
        ws.programs.remove('p1');
        expect(documentPrograms(projection.current()).size).toBe(0);
        // Only the program map moved: the node maps are untouched.
        expect(projection.current().pages).toBe(before.pages);
      } finally {
        projection.destroy();
      }
    });

    it('rejects a scoped add over an unreadable stored program without changing its data', async () => {
      const ws = await open();
      const stored = {
        name: 'Future',
        role: 'future-role',
        source: 'future source',
        inputs: [],
        futureKey: { kept: true },
      };
      const readStored = () => {
        if (backend === 'yjs')
          return ws.ydoc
            .getMap<Y.Map<unknown>>('programs')
            .get('future')
            ?.toJSON();
        const props: Record<string, unknown> = {};
        ws.compactDocument!.forEachProp('program', 'future', (key, value) => {
          props[key] = value;
        });
        return props;
      };
      await ws.atomic('Seed future program', () => {
        if (backend === 'compact')
          ws.compactDocument!.transact('peer', () =>
            ws.compactDocument!.create('program', 'future', stored),
          );
        else {
          const record = new Y.Map<unknown>();
          for (const [key, value] of Object.entries(stored))
            record.set(key, value);
          ws.ydoc.getMap<Y.Map<unknown>>('programs').set('future', record);
        }
      });
      const before = readStored();
      expect(ws.programs.get('future')).toBeUndefined();
      const result = await applyPatch(ws, [add(program('future'))], {
        label: 'Scoped add',
        authority: { kind: 'agent', scopeTokenSets: [] },
      });
      expect(result.applied).toBe(0);
      expect(result.rejected.map(({ reason, id }) => [reason, id])).toEqual([
        ['outside-scope', 'future'],
      ]);
      expect(readStored()).toEqual(before);
    });
  });
}

describe('programs and page fingerprints', () => {
  it('a page fingerprint moves with a program its nodes use, and not with one they do not', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `programs-fp-${sequence++}`,
    });
    const page = doc.getPages()[0]!;
    const rect = parse(
      `<Crystal version="1"><Page id="${page.id}" name="${page.name}"><Rect id="r" x={0} y={0} w={10} h={10} fill={[{"paint":{"type":"program","programId":"used","inputs":{}},"opacity":1,"visible":true}]} /></Page></Crystal>`,
      { mode: 'strict' },
    );
    expect(rect.diagnostics).toEqual([]);
    await applyPatch(doc, diff(fromWorkspace(doc), rect.doc), {
      label: 'Seed',
    });
    const missing = workspacePageFingerprint(doc, page.id);
    await applyPatch(doc, [add(program('used'))], { label: 'Define' });
    const defined = workspacePageFingerprint(doc, page.id);
    expect(defined).not.toBe(missing);
    await applyPatch(doc, [add(program('unused'))], { label: 'Unused' });
    expect(workspacePageFingerprint(doc, page.id)).toBe(defined);
    await applyPatch(
      doc,
      [
        {
          op: 'program',
          action: 'update',
          id: 'used',
          definition: {
            ...program('used'),
            source: 'half4 main(float2 p) { return half4(0); }',
          },
        },
      ],
      { label: 'Edit' },
    );
    expect(workspacePageFingerprint(doc, page.id)).not.toBe(defined);
  });

  it('a workspace without a program registry still fingerprints program references, distinctly', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `programs-fp-bare-${sequence++}`,
    });
    const ws = doc;
    const page = ws.getPage(ws.getPages()[0]!.id)!;
    const seed = (fill: string) =>
      parse(
        `<Crystal version="1"><Page id="${page.id}" name="${page.name}"><Rect id="r" x={0} y={0} w={10} h={10} fill=${fill} /></Page></Crystal>`,
        { mode: 'strict' },
      ).doc;
    const bare = {
      getPage: (id: string) => ws.getPage(id),
      getPages: () => ws.getPages(),
      tokenStore: ws.tokenStore,
      getFonts: () => ws.getFonts(),
    };
    await applyPatch(ws, diff(fromWorkspace(ws), seed('"#ff0000"')), {
      label: 'Solid',
    });
    const solid = workspacePageFingerprint(bare, page.id);
    await applyPatch(
      ws,
      diff(
        fromWorkspace(ws),
        seed(
          '{[{"paint":{"type":"program","programId":"used","inputs":{}},"opacity":1,"visible":true}]}',
        ),
      ),
      { label: 'Program' },
    );
    const unavailable = workspacePageFingerprint(bare, page.id);
    // With the registry present but no definition, the reference digests as missing — another value.
    const missing = workspacePageFingerprint(ws, page.id);
    expect(unavailable).not.toBe(solid);
    expect(unavailable).not.toBe(missing);
  });

  it('readWindow prints only the programs its printed nodes use', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: `programs-window-${sequence++}`,
    });
    const page = doc.getPages()[0]!;
    const parsed = parse(
      `<Crystal version="1"><Page id="${page.id}" name="${page.name}"><Rect id="r" x={0} y={0} w={10} h={10} fill={[{"paint":{"type":"program","programId":"used","inputs":{}},"opacity":1,"visible":true}]} /></Page></Crystal>`,
      { mode: 'strict' },
    );
    await applyPatch(
      doc,
      [
        ...diff(fromWorkspace(doc), parsed.doc),
        add(program('used')),
        add(program('unused')),
      ],
      { label: 'Seed' },
    );
    const window = readWindow(fromWorkspace(doc), {
      pageId: page.id,
      focusIds: ['r'],
      maxChars: 100_000,
    });
    expect(window.text).toContain('<Program id="used"');
    expect(window.text).not.toContain('unused');
  });
});
