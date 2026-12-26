import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyPatch,
  diff,
  fromWorkspace,
  withoutNode,
  type CrystalDocument,
} from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';
import * as notices from '@repo/ui-kit/feedback/notify';
import * as tabActions from '@/features/editor/core/hooks/useEditorTabActions';
import * as fileProjects from '@/features/code-link/core/useFileProjects';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createProjectLink } from '@/features/code-link/application/projectLink';
import { editText } from '@/features/code-link/application/codeInstructions';
import { keyOf } from '@/features/code-link/application/decisions';
import { CONTRACT_PATH } from '@/features/code-link/application/savedLink';
import { CodeView } from '@/features/code-link/ui/CodeView';
import { getClientHost } from '@/platform';
import { renderWithProductData } from '../../_test-utils';
import { fakeProject } from './_fakeProject';
import { installDevice, openFile, projectOf, setToken } from './_linkedFile';

// the released app: Crystal reads the code of a project and never changes it
vi.mock('@/features/code-link/application/codeWriting', () => ({
  WRITES_CODE: false,
}));

const writeText = vi.fn(async (_text: string) => undefined);
beforeEach(() => {
  writeText.mockClear();
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
});
afterEach(() => {
  cleanup();
  setCurrentDoc(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A linked project, with every path something wrote in it since. */
async function linked() {
  const project = fakeProject();
  const write = vi.spyOn(project, 'writeSources');
  installDevice(project);
  const doc = await openFile();
  const hook = projectOf(doc);
  await act(() => hook.current.check());
  const code = () => project.files.get('src/app.js')!;
  const develop = (from: string, to: string) =>
    void project.files.set('src/app.js', code().replace(from, to));
  const written = () => [
    ...new Set(write.mock.calls.flatMap(([edits]) => edits.map((e) => e.path))),
  ];
  const rows = () => {
    const { items, tokens } = hook.current.changes!.report;
    return [...items, ...tokens].filter((r) => r.verdict !== 'ok');
  };
  return { project, doc, hook, code, develop, written, rows };
}

const ofLink = ['.crystal/design.crystal', '.crystal/contract.json'];

describe('a project Crystal only reads', () => {
  it('has nothing that changes its code, whatever is done with it', async () => {
    const { doc, hook, code, develop, written } = await linked();
    expect(hook.current.writer).toBeNull();
    await setToken(doc, 'color.accent', '#e8590c');
    develop('#5b3df5', '#1c7ed6');
    develop('radius: 14', 'radius: 22');
    const before = code();
    await act(() => hook.current.check());
    const conflict = hook.current.changes!.report.tokens.find(
      (t) => t.verdict === 'conflict',
    )!;
    await act(() => hook.current.copyWork());
    await act(() => hook.current.keepCode(conflict));
    await act(() => hook.current.followCode());
    await act(() =>
      hook.current.connect(
        hook.current.contract!.link!.pageId,
        async () => true,
      ),
    );
    expect(hook.current.error).toBeNull();
    expect(code()).toBe(before);
    expect(written().filter((path) => !ofLink.includes(path))).toEqual([]);
  });

  it('refuses to write a file of its program, and keeps the link of it', async () => {
    const { project, doc } = await linked();
    const { localAi, browser } = getClientHost();
    const link = createProjectLink(
      { workspaceId: doc.id, projectId: 'p1' },
      localAi!.codeProject!.bind(localAi),
      browser,
    );
    const edit = (path: string) => ({
      path,
      text: 'changed',
      expected: project.files.get(path) ?? null,
    });
    await expect(
      link.writeSources([edit(CONTRACT_PATH), edit('src/app.js')]),
    ).rejects.toThrow('does not change the code');
    expect(project.files.get(CONTRACT_PATH)).not.toBe('changed');
    await link.writeSources([edit(CONTRACT_PATH)]);
    expect(project.files.get(CONTRACT_PATH)).toBe('changed');
  });
});

describe('a change of the design', () => {
  it('says which constant to change, to what and where', async () => {
    const { doc, hook, rows } = await linked();
    await setToken(doc, 'color.accent', '#e8590c');
    await act(() => hook.current.check());
    expect(rows().length).toBeGreaterThan(1);
    for (const row of rows()) {
      const how = hook.current.instructions.get(keyOf(row))!;
      expect('edit' in how && editText(how.edit)).toBe(
        'Change #5b3df5 to #e8590c in src/app.js, line 1.',
      );
    }
    await act(() => hook.current.copyWork());
    const brief = writeText.mock.calls[0]![0];
    expect(brief).toContain('Pricing');
    expect(brief.match(/Change #5b3df5 to #e8590c/g)).toHaveLength(1);
  });

  it('is copied as the canvas shows it then, without the conflicts', async () => {
    const { doc, hook, develop } = await linked();
    const notify = vi.spyOn(notices, 'notify');
    await setToken(doc, 'size.radius', '20px');
    await setToken(doc, 'color.accent', '#e8590c');
    develop('#5b3df5', '#1c7ed6');
    await act(() => hook.current.check());
    await setToken(doc, 'size.radius', '30px');
    await act(() => hook.current.copyWork());
    const brief = writeText.mock.calls[0]![0];
    expect(brief).toContain('Change 14 to 30 in src/app.js');
    expect(brief).not.toContain('#e8590c');
    expect(notify.mock.calls.at(-1)![0]).toMatch(/3 conflicts are not among/);
  });

  it('is agreed on once the code shows it, so the next one is no conflict', async () => {
    const { doc, hook, develop, rows } = await linked();
    await setToken(doc, 'color.accent', '#e8590c');
    await act(() => hook.current.check());
    develop('#5b3df5', '#e8590c');
    await act(() => hook.current.check());
    expect(rows()).toEqual([]);
    await setToken(doc, 'color.accent', '#2f9e44');
    await act(() => hook.current.check());
    expect(new Set(rows().map((r) => r.verdict))).toEqual(
      new Set(['design-ahead']),
    );
  });
});

describe('a layer the code no longer renders', () => {
  it('is settled by deleting it on the canvas and connecting the page again', async () => {
    const { doc, hook, develop, rows } = await linked();
    develop(", { name: 'Studio' }", '');
    await act(() => hook.current.check());
    expect(new Set(rows().map((r) => r.verdict))).toEqual(new Set(['missing']));
    const { contract } = hook.current;
    const card =
      contract!.nodes[rows().flatMap((r) => ('node' in r ? [r.node] : []))[0]!]!
        .instance!;
    await deleteLayer(doc, card);
    await act(() =>
      hook.current.connect(contract!.link!.pageId, () =>
        Promise.reject(new Error('Nothing is replaced.')),
      ),
    );
    await act(() => hook.current.check());
    expect(rows()).toEqual([]);
    expect(hook.current.notCarried).toEqual([]);
  });
});

async function change(
  doc: WorkspaceDoc,
  to: (design: CrystalDocument) => CrystalDocument,
) {
  const before = fromWorkspace(doc);
  await applyPatch(doc, diff(before, to(before)), {
    label: 'Change',
    authority: { kind: 'user' },
  });
}
const deleteLayer = (doc: WorkspaceDoc, id: string) =>
  change(doc, (design) => withoutNode(design, id));
const styleLayer = (doc: WorkspaceDoc, id: string, attrs: object) =>
  change(doc, (design) => {
    const node = design.nodes.get(id)!;
    return {
      ...design,
      nodes: new Map(design.nodes).set(id, {
        ...node,
        attrs: { ...node.attrs, ...attrs },
      }),
    };
  });

describe('a change of the design that nothing compares', () => {
  it.each<[string, (doc: WorkspaceDoc, card: string) => Promise<void>]>([
    [
      'a blend mode',
      (doc, card) => styleLayer(doc, card, { blend: 'multiply' }),
    ],
    [
      'a hidden layer',
      (doc, card) => styleLayer(doc, card, { visible: false }),
    ],
    ['a deleted layer', deleteLayer],
  ])(
    'leaves the list when the page is connected again: %s',
    async (_, edit) => {
      const { doc, hook, code } = await linked();
      const { contract } = hook.current;
      const card = Object.values(contract!.nodes).find(
        (n) => n.instance,
      )!.instance!;
      await edit(doc, card);
      await act(() => hook.current.check());
      expect(hook.current.notCarried).not.toEqual([]);
      const before = code();
      await act(() =>
        hook.current.connect(contract!.link!.pageId, async () => true),
      );
      expect(hook.current.error).toBeNull();
      expect(hook.current.missing).toBeNull();
      await act(() => hook.current.check());
      expect(hook.current.notCarried).toEqual([]);
      expect(hook.current.changes!.report.violations).toEqual([]);
      expect(code()).toBe(before);
    },
  );
});

describe('the Code panel', () => {
  /** The panel of the file of `linked`, which was compared after `change`. */
  async function panel() {
    vi.spyOn(tabActions, 'useEditorTabActions').mockReturnValue({} as never);
    vi.spyOn(fileProjects, 'useFileProjects').mockReturnValue({
      projects: [
        {
          project: { projectId: 'p1', name: 'Pricing' },
          attached: true,
          screens: [],
        },
      ],
      attach: null,
      error: null,
    } as never);
    const { doc } = await renderWithProductData(<CodeView />, { routed: true });
    return doc;
  }
  const named = (name: string) => screen.queryByRole('button', { name });

  it('offers nothing that changes the code, and says what to change', async () => {
    const project = fakeProject();
    installDevice(project);
    const doc = await panel();
    setCurrentDoc(doc);
    const hook = projectOf(doc);
    await act(() => hook.current.check());
    await setToken(doc, 'color.accent', '#e8590c');
    await act(() => hook.current.check());
    expect(
      screen.getAllByText('Change #5b3df5 to #e8590c in src/app.js, line 1.')
        .length,
    ).toBeGreaterThan(1);
    expect(named('Copy changes for the code')).toBeTruthy();
    expect(named('Apply to code')).toBeNull();

    project.files.set(
      'src/app.js',
      project.files.get('src/app.js')!.replace('#5b3df5', '#1c7ed6'),
    );
    await act(() => hook.current.check());
    expect(
      screen.getAllByText(
        'To keep the design, change #1c7ed6 to #e8590c in src/app.js, line 1.',
      ).length,
    ).toBeGreaterThan(1);
    expect(screen.getAllByRole('button', { name: 'Keep code' })).not.toEqual(
      [],
    );
    for (const name of [
      'Keep design',
      'Apply to code',
      'Ask an agent',
      'Make this page live',
    ])
      expect(named(name)).toBeNull();
  });
});
