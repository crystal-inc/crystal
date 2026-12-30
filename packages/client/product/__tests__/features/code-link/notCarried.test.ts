// What a design says that the code cannot take is listed whatever attribute it
// is in, so whatever Crystal itself does to a page must not look like a change:
// placing it, copying it, letting it follow the code, saving and opening it.

import { afterEach, describe, expect, it } from 'vitest';
import {
  applyPatch,
  diff,
  fromWorkspace,
  parse,
  print,
  restrictToPages,
  withPageFrom,
  type CrystalDocument,
} from '@repo/crystal-format';
import { check } from '@repo/code-link/check';
import { bindDesign } from '@repo/code-link/connect';
import type { Contract } from '@repo/code-link/contract';
import type { Derivation } from '@repo/code-link/derive';
import { designTree } from '@repo/code-link/designTree';
import { designFollowsCode } from '@repo/code-link/follow';
import type { Frame, FrameNode } from '@repo/code-link/frame';
import { reagree } from '@repo/code-link/sync';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { analyzeLiveProject } from '@/features/code-link/application/analyzeLiveProject';
import { compareProject } from '@/features/code-link/application/compareProject';
import { designClaims } from '@/features/code-link/application/designClaims';
import { followCode } from '@/features/code-link/application/followCode';
import {
  makeLive,
  variantContract,
} from '@/features/code-link/application/makeLive';
import { exportCrystalDocument } from '@/features/crystal-file/exportCrystal';
import { createWorkspaceFromCrystalFile } from '@/features/crystal-file/importCrystalFile';
import { save as hostSave } from '../../_setup/clientHost';
import { fileOf } from '../crystal-file/_crystalFixtures';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from '../workspace-catalog/_fakeCatalog';
import { fakeProject } from './_fakeProject';

const opened = new Map<string, WorkspaceDoc>();
afterEach(async () => {
  for (const [workspaceId, doc] of opened) {
    await doc.destroy();
    await new Promise<void>((done) => {
      const request = indexedDB.deleteDatabase(workspaceDbName(workspaceId));
      request.onsuccess = request.onerror = request.onblocked = () => done();
    });
  }
  opened.clear();
});

const emptyFile = () =>
  WorkspaceTesting.open({ workspaceId: `not-carried-${crypto.randomUUID()}` });

/** The file saved as a `.crystal` and opened again, as another file. */
async function savedAndOpened(doc: WorkspaceDoc): Promise<WorkspaceDoc> {
  let saved: Uint8Array | null = null;
  hostSave.mockImplementationOnce(async (data) => {
    saved = data as Uint8Array;
    return 'saved';
  });
  expect(await exportCrystalDocument(doc, 'Design')).toBe('saved');
  const imported = await createWorkspaceFromCrystalFile(
    fileOf(saved!, 'design.crystal'),
    {
      catalog: createFakeWorkspaceCatalog().catalog,
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: fakeProjectId,
      },
      generateId: () => `not-carried-${crypto.randomUUID()}`,
    },
  );
  imported.dispose();
  const again = await WorkspaceDoc.open({ workspaceId: imported.workspaceId });
  opened.set(imported.workspaceId, again);
  return again;
}

async function change(
  doc: WorkspaceDoc,
  to: (design: CrystalDocument) => CrystalDocument,
) {
  const current = fromWorkspace(doc);
  const { rejected } = await applyPatch(doc, diff(current, to(current)), {
    label: 'Change',
    authority: { kind: 'user' },
  });
  expect(rejected).toEqual([]);
}

describe('a page read from the code', () => {
  async function linked() {
    const doc = await emptyFile();
    const project = fakeProject();
    const { contract, pageId } = await analyzeLiveProject({
      doc,
      projectId: 'p1',
      name: 'Pricing',
      link: project,
    });
    return { doc, project, contract, pageId };
  }

  it('has nothing to say when it was just placed', async () => {
    const { doc, project, contract } = await linked();
    expect(Object.keys(contract.layers).length).toBeGreaterThan(5);
    const { report } = await compareProject(doc, project, contract);
    expect(report.violations).toEqual([]);
    expect(report.notCarried).toEqual([]);
  });

  it('nor when its untouched copy is made live', async () => {
    const { doc, project, contract, pageId } = await linked();
    const copy = doc.duplicatePage(pageId);
    const onCopy = variantContract(doc, contract, copy);
    expect(Object.keys(onCopy.layers)).toHaveLength(
      Object.keys(contract.layers).length,
    );
    const { notCarried } = await makeLive(doc, project, contract, copy);
    expect(notCarried).toEqual([]);
  });

  it('nor after it followed the code', async () => {
    const { doc, project, contract } = await linked();
    const app = project.files.get('src/app.js')!;
    project.files.set(
      'src/app.js',
      app
        .replace('#5b3df5', '#1c7ed6')
        .replace("'Studio'", "'Whole studio'")
        .replace('radius: 14', 'radius: 0')
        .replace('fontSize: 18', 'fontSize: 21'),
    );
    const followed = await followCode(doc, project, contract);
    expect(followed.changes.report.violations).toEqual([]);
    expect(followed.changes.report.notCarried).toEqual([]);
    const { report } = await compareProject(doc, project, followed.contract);
    expect(report.notCarried).toEqual([]);
  });

  it('nor after the file was saved and opened', async () => {
    const { doc, project, contract } = await linked();
    const again = await savedAndOpened(doc);
    const { report } = await compareProject(again, project, contract);
    expect(report.violations).toEqual([]);
    expect(report.notCarried).toEqual([]);
  });

  it('but has when a layer is styled in a way nothing compares', async () => {
    const { doc, project, contract } = await linked();
    const title = Object.values(contract.nodes).find(
      (n) => n.tag === 'Text' && n.master,
    )!.master!;
    await change(doc, (design) => {
      const node = design.nodes.get(title)!;
      const attrs = { ...node.attrs, blend: 'multiply' };
      return {
        ...design,
        nodes: new Map(design.nodes).set(title, { ...node, attrs }),
      };
    });
    const { report } = await compareProject(doc, project, contract);
    expect(report.notCarried).toEqual([
      expect.objectContaining({
        node: title,
        what: 'its blend mode changed',
      }),
    ]);
  });
});

/** Much of what the format has: tokens in places, a card changed in its instance, mixed text. */
const DRAWN = `<Crystal version="1">
<Tokens id="tk" name="Brand">
 color.accent: color = "#5b3df5"
 color.line: color = "{color.accent}"
 size.gap: dimension = "12px"
 size.part: number = "0.5"
</Tokens>
<Page id="p" name="Page">
 <ComponentSet id="btn" name="Button" x={900} y={0} w={300} h={100} axes={[]} defaultVariant="btn-1" propDefs={[{"id":"label","name":"Label","type":"text","defaultValue":"Go"},{"id":"on","name":"On","type":"boolean","defaultValue":true},{"id":"icon","name":"Icon","type":"instanceSwap","defaultValue":"mark","preferredValues":["mark"]}]}>
  <Variant id="btn-1" name="Default" x={10} y={10} w={160} h={40} fill="#ffffff" radius={8} variant={{}} layout="row" gap={8} padding={8}>
   <Rect id="dot" layer="L-dot" name="Dot" x={8} y={8} w={8} h={8} fill="#ff0000" propRefs={{"visible":"on"}} />
   <Text id="lab" layer="L-lab" name="Label" x={24} y={8} w={80} h={20} fill="#000000" propRefs={{"characters":"label"}}><span family="Inter" size={14}>Go</span></Text>
  </Variant>
 </ComponentSet>
 <ComponentSet id="mark" name="Mark" x={1300} y={0} w={60} h={60} axes={[]} defaultVariant="mark-1" propDefs={[]}>
  <Variant id="mark-1" name="Default" x={10} y={10} w={16} h={16} fill="#00ff00" variant={{}} />
 </ComponentSet>
 <Frame id="root" name="Root" x={0} y={0} w={800} h={600} fill="#eeeeee" layout="column" gap={12} padding={[10,20,30,40]} justify="center" align="end" clip>
  <Text id="head" name="Head" x={40} y={10} w={300} h={40} fill="#111111" autoResize="auto-height"><p align="center"><span family="Inter" size={20} weight={700} lineHeight={24} letterSpacing={1} decoration="underline" style="italic">Hello</span></p></Text>
  <Text id="mixed" name="Mixed" x={40} y={50} w={300} h={20} fill="#111111"><p><span family="Inter" size={20} weight={700}>Two</span><span family="Inter" size={12}> sizes</span></p></Text>
  <Instance id="i1" name="B1" x={40} y={80} w={160} h={40} of="btn-1" ofSet="btn" props={{"label":"One","icon":"mark"}} />
  <Instance id="i2" name="B2" x={40} y={140} w={160} h={40} of="btn-1" ofSet="btn" props={{"label":"Two","on":false}} overrides={[{"layerPath":["L-lab"],"property":{"kind":"component-field","component":"appearance","path":["visible"]},"value":{"kind":"value","value":false}},{"layerPath":["L-dot"],"property":{"kind":"component-field","component":"appearance","path":["opacity"]},"value":{"kind":"value","value":0.4}},{"layerPath":[],"property":{"kind":"component-field","component":"cornerRadius","path":["cornerRadius"]},"value":{"kind":"value","value":{"kind":"uniform","value":3}}}]} />
  <Frame id="box" name="Box" x={40} y={200} w={200} h={80} fill="#fafafa" radius={4} stroke="{color.line}" strokeWidth={2} opacity="{size.part}" blend="multiply" rotation={10} absolute minW={20} behavior={[{"id":"b1","kind":"hover","title":"Fade","enabled":true,"css":"& { opacity: 0.9 }","nodeRefs":{"dot":"el"}}]} effects={[{"type":"dropShadow","visible":true,"radius":4,"color":{"r":0,"g":0,"b":0,"a":0.2},"offset":{"x":0,"y":2}}]}>
   <Ellipse id="el" name="Dot" x={0} y={0} w={20} h={20} fill="#00ff00" hConstraint="center" locked />
   <Polygon id="po" name="Poly" x={30} y={0} w={20} h={20} fill="#00ff00" sides={5} />
   <Line id="li" name="Line" x={60} y={0} w={20} h={0} stroke="#ff0000" strokeWidth={3} points={[[0,0],[20,0]]} endHead="arrow" />
   <Frame id="gone" name="Hidden" x={90} y={0} w={20} h={20} fill="#00ff00" visible={false}><Rect id="in-gone" name="In it" x={0} y={0} w={5} h={5} fill="#00ff00" /></Frame>
  </Frame>
 </Frame>
 <Frame id="note" name="Hidden note" x={0} y={700} w={50} h={50} fill="#ffffff" visible={false} />
 <Section id="sec" name="Section" x={0} y={800} w={200} h={90} fill="#ffffff"><Rect id="in-sec" name="Beside" x={5} y={5} w={10} h={10} fill="#00ff00" /></Section>
</Page></Crystal>`;

describe('a drawn page', () => {
  /** What a program shows that looks just like the page. */
  const shown = (text: string): Frame => ({
    boundary: 'test',
    viewport: { w: 800, h: 600 },
    nodes: designTree(text).layers.map((l) => ({
      key: l.id,
      parent: l.parent,
      role: 'div',
      box: { x: l.x, y: l.y, w: l.w, h: l.h },
      paint: JSON.parse(
        JSON.stringify({
          [l.text === undefined ? 'fill' : 'color']: l.fill,
          radius: l.radius,
          fontSize: l.fontSize,
          fontWeight: l.fontWeight,
        }),
      ) as FrameNode['paint'],
      ...(l.text === undefined ? {} : { text: l.text }),
    })),
  });

  /** The page in a file, agreed on as it was drawn: before the file ever kept it. */
  async function drawn() {
    const parsed = parse(DRAWN, { mode: 'strict' });
    expect(parsed.diagnostics).toEqual([]);
    const doc = await emptyFile();
    await change(doc, (file) => withPageFrom(file, parsed.doc, 'p', ['tk']));
    const frame = shown(DRAWN);
    const contract: Contract = {
      ...bindDesign(
        designTree(DRAWN),
        {
          root: { id: 'x', frameKey: 'x', tag: 'Frame', children: [] },
          bindings: [],
          lines: {},
          unstable: [],
        } as unknown as Derivation,
        frame,
        frame.viewport,
        null,
      ),
      link: { pageId: 'p', projectId: 'p1' },
    };
    return { doc, contract, frame };
  }
  const held = (doc: WorkspaceDoc, contract: Contract, frame: Frame) =>
    check(
      contract,
      designClaims(fromWorkspace(doc), contract),
      frame,
      new Map(),
    );

  it('has nothing to say when it was just placed', async () => {
    const { doc, contract, frame } = await drawn();
    expect(Object.keys(contract.layers)).toHaveLength(18);
    expect(held(doc, contract, frame).notCarried).toEqual([]);
    // the file did rewrite it: the same design is not the same text
    expect(print(restrictToPages(fromWorkspace(doc), ['p']))).not.toBe(
      print(parse(DRAWN, { mode: 'strict' }).doc),
    );
  });

  it('nor does its untouched copy', async () => {
    const { doc, contract, frame } = await drawn();
    const onCopy = variantContract(doc, contract, doc.duplicatePage('p'));
    expect(Object.keys(onCopy.layers)).toHaveLength(18);
    expect(onCopy.layers).not.toHaveProperty('box');
    expect(held(doc, onCopy, frame).notCarried).toEqual([]);
  });

  it('nor after it followed the code', async () => {
    const { doc, contract, frame } = await drawn();
    const other: Record<string, Partial<FrameNode>> = {
      head: {
        text: 'Hello again',
        paint: { color: '#ff0000', fontSize: 30, fontWeight: 400 },
      },
      mixed: { text: 'Of one size', paint: { color: '#00ff00' } },
      box: { paint: { fill: '#ffee00', radius: 5 } },
    };
    const code: Frame = {
      ...frame,
      nodes: frame.nodes.map((n) => ({
        ...n,
        ...other[n.key],
        paint: { ...n.paint, ...other[n.key]?.paint },
      })),
    };
    const report = held(doc, contract, code);
    expect(report.violations.map((i) => `${i.node}.${i.attr}`).sort()).toEqual([
      'box.fill',
      'box.radius',
      'head.fill',
      'head.fontSize',
      'head.fontWeight',
      'head.text',
      'mixed.fill',
      'mixed.text',
    ]);
    await change(doc, (design) => designFollowsCode(design, contract, report));
    const after = held(doc, contract, code);
    expect(after.violations).toEqual([]);
    expect(after.notCarried).toEqual([]);
    const next = reagree(contract, after, new Map());
    expect(held(doc, next, code).notCarried).toEqual([]);
  });

  it('nor after the file was saved and opened', async () => {
    const { doc, contract, frame } = await drawn();
    const again = await savedAndOpened(doc);
    expect(held(again, contract, frame).notCarried).toEqual([]);
  });
});
