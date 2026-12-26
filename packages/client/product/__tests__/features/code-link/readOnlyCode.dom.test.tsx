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
import { fakeProject, THEME } from './_fakeProject';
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
async function linked(scripts?: Parameters<typeof fakeProject>[0]) {
  const project = fakeProject(scripts);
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
        'Change "#5b3df5" to "#e8590c" in src/app.js, line 1.',
      );
    }
    await act(() => hook.current.copyWork());
    const brief = writeText.mock.calls[0]![0];
    expect(brief).toContain('Pricing');
    expect(brief.match(/Change "#5b3df5" to "#e8590c"/g)).toHaveLength(1);
  });

  it('is copied with the layers and the property it is about', async () => {
    // one line of the code has the same value twice
    const { doc, hook } = await linked([
      ['src/app.js', THEME.replace('fontSize: 18', 'fontSize: 14')],
    ]);
    await setToken(doc, 'size.radius', '20px');
    const card = Object.values(hook.current.contract!.nodes).find(
      (n) => n.instance,
    )!.instance!;
    await change(doc, (design) => {
      const node = design.nodes.get(card)!;
      const props = Object.fromEntries(
        Object.entries(node.attrs.props as Record<string, string>).map(
          ([key, value]) => [
            key,
            value === 'Starter' ? 'Go to "pricing"' : value,
          ],
        ),
      );
      return {
        ...design,
        nodes: new Map(design.nodes).set(card, {
          ...node,
          attrs: { ...node.attrs, props },
        }),
      };
    });
    await act(() => hook.current.check());
    await act(() => hook.current.copyWork());
    const brief = writeText.mock.calls[0]![0];
    expect(brief).toMatch(
      /- token size\.radius; radius of .*\(code-p1-article-2\).*: Change 14 to 20 in src\/app\.js, line 1\./,
    );
    expect(brief).toMatch(
      /- text of .*: Change "Starter" to "Go to \\"pricing\\"" in src\/app\.js, line 2\./,
    );
  });

  it('is not copied once the code changed, because its lines may be others', async () => {
    const { doc, hook, project, code } = await linked();
    const notify = vi.spyOn(notices, 'notify');
    await setToken(doc, 'color.accent', '#e8590c');
    await act(() => hook.current.check());
    project.files.set('src/app.js', `// a new first line\n${code()}`);
    await act(() => hook.current.copyWork());
    expect(writeText).not.toHaveBeenCalled();
    expect(notify.mock.calls.at(-1)![0]).toMatch(/Compare again first/);
    await act(() => hook.current.check());
    await act(() => hook.current.copyWork());
    expect(writeText.mock.calls[0]![0]).toContain('src/app.js, line 2.');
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
  it.each<[string, (doc: WorkspaceDoc, card: string) => Promise<void>]>([
    ['deleted', deleteLayer],
    ['hidden', (doc, card) => styleLayer(doc, card, { visible: false })],
  ])('is settled once it is %s on the canvas too', async (_, take) => {
    const { doc, hook, develop, rows } = await linked();
    develop(", { name: 'Studio' }", '');
    await act(() => hook.current.check());
    expect(new Set(rows().map((r) => r.verdict))).toEqual(new Set(['missing']));
    const { contract } = hook.current;
    const card =
      contract!.nodes[rows().flatMap((r) => ('node' in r ? [r.node] : []))[0]!]!
        .instance!;
    await take(doc, card);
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

describe('a size inside a component that the code changed', () => {
  it('is settled by resizing it there and connecting the page again', async () => {
    const { doc, hook, develop, rows } = await linked([
      ['src/app.js', THEME.replace('radius: 14', 'radius: 14, button: 200')],
    ]);
    const notify = vi.spyOn(notices, 'notify');
    develop('button: 200', 'button: 180');
    await act(() => hook.current.followCode());
    expect(rows().map((r) => [r.verdict, r.design])).toEqual([
      ['code-ahead', undefined],
      ['code-ahead', undefined],
    ]);
    expect(notify.mock.calls.at(-1)![0]).toMatch(
      /in the component\), then connect the page again/,
    );
    const { contract } = hook.current;
    const button = Object.entries(contract!.nodes).find(([id]) =>
      id.includes('button'),
    )![1].master!;
    await styleLayer(doc, button, { w: 180 });
    await act(() =>
      hook.current.connect(contract!.link!.pageId, async () => true),
    );
    await act(() => hook.current.check());
    expect(rows()).toEqual([]);
    expect(hook.current.notCarried).toEqual([]);
  });
});

describe('a change of the design that is not carried to the code', () => {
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

  it('says what to do with a size only the code states', async () => {
    const project = fakeProject([
      ['src/app.js', THEME.replace('radius: 14', 'radius: 14, button: 200')],
    ]);
    installDevice(project);
    const doc = await panel();
    setCurrentDoc(doc);
    const hook = projectOf(doc);
    await act(() => hook.current.check());
    project.files.set(
      'src/app.js',
      project.files.get('src/app.js')!.replace('button: 200', 'button: 180'),
    );
    await act(() => hook.current.check());
    expect(screen.getAllByText(/The canvas sets no such value/)).toHaveLength(
      2,
    );
    expect(named('Connect the page again')).toBeTruthy();
  });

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
      screen.getAllByText(
        'Change "#5b3df5" to "#e8590c" in src/app.js, line 1.',
      ).length,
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
        'To keep the design, change "#1c7ed6" to "#e8590c" in src/app.js, line 1.',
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
