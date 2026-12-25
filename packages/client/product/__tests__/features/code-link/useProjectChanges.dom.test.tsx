import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeProjectLocalInput } from '@repo/api-contracts';
import * as sync from '@repo/code-link/sync';
import {
  applyPatch,
  childrenOf,
  diff,
  fromWorkspace,
  nodeParentKey,
  withNode,
  withoutNode,
} from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import * as notices from '@repo/ui-kit/feedback/notify';
import * as platform from '@/platform';
import * as agentTask from '@/features/agent/application/agentTask';
import * as agentSessions from '@/features/agent/context/AgentSessionContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useProjectChanges } from '@/features/code-link/core/useProjectChanges';
import { fakeProject, THEME } from './_fakeProject';

afterEach(() => {
  cleanup();
  setCurrentDoc(null);
  vi.restoreAllMocks();
});

/** A device whose helper and hidden pages run `project`. */
function installDevice(project: ReturnType<typeof fakeProject>) {
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localAi: {
      async codeProject(_workspaceId: string, input: CodeProjectLocalInput) {
        switch (input.action) {
          case 'read_sources': {
            const { sources, truncated } = await project.readSources();
            return {
              sources: [...sources].map(([path, text]) => ({ path, text })),
              truncated,
            };
          }
          case 'write_sources':
            return project.writeSources(input.files);
          case 'start_link_preview': {
            const files = new Map(input.files?.map((f) => [f.path, f.text]));
            return {
              link: { phase: 'ready', url: await project.start(files) },
            };
          }
          default:
            return {};
        }
      },
    } as never,
    browser: {
      ...host.browser,
      maxCaptureSessions: 2,
      openFrameSession: async (request: {
        url: string;
        pageScript?: string;
      }) => ({
        ok: true,
        session: {
          evaluate: () =>
            project.capture(request.url, request.pageScript ?? ''),
          close: async () => {},
        },
      }),
    } as never,
  });
}

async function openFile(): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  setCurrentDoc(doc);
  return doc;
}

const projectOf = (doc: WorkspaceDoc) =>
  renderHook(() =>
    useProjectChanges({
      workspaceId: doc.id,
      projectId: 'p1',
      name: 'Pricing',
    }),
  ).result;

/** What a designer does on the canvas: gives a token another value. */
async function setToken(doc: WorkspaceDoc, path: string, source: string) {
  const before = fromWorkspace(doc);
  const after = {
    ...before,
    tokenSets: before.tokenSets.map((set) => ({
      ...set,
      tokens: set.tokens.map((t) =>
        t.path === path
          ? { ...t, value: { ...t.value, source } as typeof t.value }
          : t,
      ),
    })),
  };
  await applyPatch(doc, diff(before, after), {
    label: 'Edit token',
    authority: { kind: 'user' },
  });
}

/** The designer and a developer give the accent, which paints two buttons, different colours. */
async function accentConflict() {
  const project = fakeProject();
  installDevice(project);
  const doc = await openFile();
  const hook = projectOf(doc);
  await act(() => hook.current.check());
  await setToken(doc, 'color.accent', '#e8590c');
  const code = () => project.files.get('src/app.js')!;
  project.files.set('src/app.js', code().replace('#5b3df5', '#1c7ed6'));
  await act(() => hook.current.check());
  const conflicts = hook.current.changes!.report.violations;
  expect(conflicts.map((c) => c.verdict)).toEqual(['conflict', 'conflict']);
  return { hook, conflicts, code, project, doc };
}

const accentOnCanvas = (doc: WorkspaceDoc) =>
  (
    fromWorkspace(doc)
      .tokenSets.flatMap((set) => set.tokens)
      .find((t) => t.path === 'color.accent')?.value as { source?: string }
  ).source;

/** What a designer does on the canvas: gives the cards' title, which their component owns, a size. */
async function setTitleSize(doc: WorkspaceDoc, value: number) {
  const before = fromWorkspace(doc);
  const title = [...before.nodes.values()].find((n) => n.text)!;
  const text = JSON.parse(
    JSON.stringify(title.text).replace(
      /("type":"fontSize","attrs":\{"value":)[\d.]+/,
      `$1${value}`,
    ),
  ) as typeof title.text;
  await applyPatch(doc, diff(before, withNode(before, { ...title, text })), {
    label: 'Edit size',
    authority: { kind: 'user' },
  });
}

/** Two titles share one size in the code, and one component on the canvas. */
async function titleConflict() {
  const project = fakeProject();
  installDevice(project);
  const doc = await openFile();
  const hook = projectOf(doc);
  await act(() => hook.current.check());
  await setTitleSize(doc, 24);
  const code = () => project.files.get('src/app.js')!;
  project.files.set(
    'src/app.js',
    code().replace('fontSize: 18', 'fontSize: 20'),
  );
  await act(() => hook.current.check());
  const conflicts = hook.current.changes!.report.violations;
  expect(conflicts.map((c) => [c.attr, c.verdict])).toEqual([
    ['fontSize', 'conflict'],
    ['fontSize', 'conflict'],
  ]);
  const designSizes = () =>
    hook.current
      .changes!.report.items.filter((i) => i.attr === 'fontSize')
      .map((i) => i.design);
  return { hook, conflicts, code, doc, designSizes };
}

describe('settling a conflict on a constant two layers share', () => {
  it('waits for the second layer and says so, then writes the constant', async () => {
    const { hook, conflicts, code } = await accentConflict();
    const notify = vi.spyOn(notices, 'notify');
    await act(() => hook.current.resolve(conflicts[0]!, 'design'));
    expect(code()).toContain('#1c7ed6');
    expect(hook.current.keptOn(conflicts[0]!)).toBe('design');
    expect(notify.mock.calls.map(([text]) => text)).toEqual([
      'The code is unchanged: the same constant decides other conflicts. Keep the design there too.',
    ]);
    // the constant is the token's: no agent changes it for one layer alone
    expect(hook.current.agentTasks).toEqual([]);

    await act(() => hook.current.resolve(conflicts[1]!, 'design'));
    expect(code()).toContain('#e8590c');
    expect(hook.current.agentTasks).toEqual([]);
    expect(hook.current.changes!.report.violations).toEqual([]);
  });

  it('forgets a decision for the design when the person then keeps the code', async () => {
    const { hook, conflicts, code } = await accentConflict();
    await act(() => hook.current.resolve(conflicts[0]!, 'design'));
    await act(() => hook.current.resolve(conflicts[0]!, 'code'));
    expect(code()).toContain('#1c7ed6');
    expect(hook.current.agentTasks).toEqual([]);
    expect(hook.current.decisions.map((d) => d.keep)).toEqual(['code']);
  });

  it('keeps the layers on their token when the code is kept for all of them', async () => {
    const { hook, conflicts, doc } = await accentConflict();
    const boundToAccent = () =>
      [...fromWorkspace(doc).nodes.values()].filter((n) =>
        JSON.stringify(n.attrs.bind ?? {}).includes('color.accent'),
      ).length;
    const bound = boundToAccent();
    expect(bound).toBeGreaterThan(0);

    await act(() => hook.current.resolve(conflicts[0]!, 'code'));
    expect(accentOnCanvas(doc)).toBe('#e8590c');
    expect(hook.current.keptOn(conflicts[0]!)).toBe('code');

    await act(() => hook.current.resolve(conflicts[1]!, 'code'));
    expect(accentOnCanvas(doc)).toBe('#1c7ed6');
    expect(boundToAccent()).toBe(bound);
    const { report } = hook.current.changes!;
    expect(report.violations).toEqual([]);
    expect(report.tokens.filter((t) => t.verdict !== 'ok')).toEqual([]);
  });

  it.each([
    ['design', '#e8590c'],
    ['code', '#1c7ed6'],
  ] as const)(
    'settles the token and every layer that shows it in one step for the %s',
    async (side, accent) => {
      const { hook, code, doc } = await accentConflict();
      const token = hook.current.changes!.report.tokens.find(
        (t) => t.verdict === 'conflict',
      )!;
      await act(() => hook.current.resolve(token, side));
      expect(code()).toContain(`accent: '${accent}'`);
      expect(accentOnCanvas(doc)).toBe(accent);
      const { report } = hook.current.changes!;
      expect(report.violations).toEqual([]);
      expect(report.tokens.filter((t) => t.verdict !== 'ok')).toEqual([]);
      expect(hook.current.decisions).toEqual([]);
    },
  );
});

describe('settling a token next to a layer that has a value of its own by now', () => {
  const GREEN = '#2f9e44';

  /** Two buttons the accent paints: one shows the token, the other one was given its own fill. */
  async function ownFill() {
    const project = fakeProject();
    // the cards differ, so the buttons are two layers and not one component
    const capture = project.capture.bind(project);
    vi.spyOn(project, 'capture').mockImplementation(async (url, script) => {
      const frame = await capture(url, script);
      const nodes = frame.nodes.filter((n) => n.key !== 'body/card1/title');
      return { ...frame, nodes };
    });
    installDevice(project);
    const doc = await openFile();
    const hook = projectOf(doc);
    await act(() => hook.current.check());
    const buttons = hook.current
      .contract!.bindings.filter((b) => b.token === 'color.accent')
      .map((b) => b.node);
    expect(buttons).toHaveLength(2);
    const [shows, own] = buttons as [string, string];

    const before = fromWorkspace(doc);
    const node = before.nodes.get(own)!;
    const { bind: _bind, ...attrs } = node.attrs as Record<string, unknown>;
    const at = childrenOf(before, nodeParentKey(node)).indexOf(own);
    const after = withNode(
      before,
      { ...node, attrs: { ...attrs, fill: GREEN } },
      at,
    );
    await applyPatch(doc, diff(before, after), {
      label: 'Own fill',
      authority: { kind: 'user' },
    });
    await setToken(doc, 'color.accent', '#e8590c');
    const code = () => project.files.get('src/app.js')!;
    project.files.set('src/app.js', code().replace('#5b3df5', '#1c7ed6'));
    await act(() => hook.current.check());

    const row = (key: string) => {
      const { items, tokens } = hook.current.changes!.report;
      return key === 'token'
        ? tokens.find((t) => t.path === 'color.accent')!
        : items.find((i) => i.node === key && i.attr === 'fill')!;
    };
    const fills = () => [row(shows).design, row(own).design];
    expect([row('token'), row(shows), row(own)].map((r) => r.verdict)).toEqual([
      'conflict',
      'conflict',
      'conflict',
    ]);
    expect(fills()).toEqual(['#e8590c', GREEN]);
    const settle = (key: string, side: 'design' | 'code') =>
      act(() => hook.current.resolve(row(key), side));
    return { hook, doc, code, row, own, fills, settle };
  }

  it.each(['design', 'code'] as const)(
    'leaves that layer as it is, with its own conflict, for the %s',
    async (side) => {
      const { hook, row, own, fills, settle, code } = await ownFill();
      await settle('token', side);
      expect(fills()).toEqual([side === 'code' ? '#1c7ed6' : '#e8590c', GREEN]);
      expect(row(own).verdict).toBe('conflict');
      expect(hook.current.keptOn(row(own))).toBeNull();
      expect(code()).toContain("accent: '#1c7ed6'");
    },
  );

  const both = ['design', 'code'] as const;
  it.each(
    both.flatMap((token) =>
      both.flatMap((layer) =>
        (['token', 'layer'] as const).map((first) => ({ token, layer, first })),
      ),
    ),
  )(
    'keeps the $token for the token and the $layer for the layer, the $first first',
    async ({ token, layer, first }) => {
      const { hook, doc, own, fills, settle, code } = await ownFill();
      if (first === 'token') await settle('token', token);
      await settle(own, layer);
      if (first === 'layer') await settle('token', token);

      const accent = token === 'code' ? '#1c7ed6' : '#e8590c';
      expect(accentOnCanvas(doc)).toBe(accent);
      expect(fills()).toEqual([accent, layer === 'code' ? '#1c7ed6' : GREEN]);
      // one constant cannot show two colours: what the design kept is for an agent
      expect(code()).toContain("accent: '#1c7ed6'");
      expect(
        hook.current.agentTasks.map((t) => [t.token ?? t.node, t.to]).sort(),
      ).toEqual(
        [
          ...(token === 'design' ? [['color.accent', '#e8590c']] : []),
          ...(layer === 'design' ? [[own, GREEN]] : []),
        ].sort(),
      );
    },
  );
});

describe('settling a conflict on a value one component holds for two layers', () => {
  it('never moves the layer kept for the design along with the one kept for the code', async () => {
    const { hook, conflicts, code, designSizes } = await titleConflict();
    await act(() => hook.current.resolve(conflicts[0]!, 'design'));
    await act(() => hook.current.resolve(conflicts[1]!, 'code'));
    expect(designSizes()).toEqual([24, 24]);
    expect(code()).toContain('fontSize: 20');
    // both decisions wait, and the agent's task still says what the canvas shows
    expect(conflicts.map((c) => hook.current.keptOn(c))).toEqual([
      'design',
      'code',
    ]);
    expect(hook.current.agentTasks.map((t) => [t.node, t.to])).toEqual([
      [conflicts[0]!.node, 24],
    ]);

    await act(() => hook.current.resolve(conflicts[0]!, 'code'));
    expect(designSizes()).toEqual([20, 20]);
    expect(hook.current.decisions).toEqual([]);
    expect(hook.current.agentTasks).toEqual([]);
  });
});

describe('work for an agent', () => {
  it('stays listed when the rest is applied, and goes with the value it was about', async () => {
    const { hook, conflicts, doc } = await titleConflict();
    await act(() => hook.current.resolve(conflicts[0]!, 'design'));
    await act(() => hook.current.applyToCode());
    expect(hook.current.agentTasks.map((t) => t.to)).toEqual([24]);
    await setTitleSize(doc, 30);
    await act(() => hook.current.check());
    expect(hook.current.agentTasks).toEqual([]);
  });

  it.each([
    ['color.accent', '#e8590c', '#2f9e44'],
    ['size.radius', '22px', '30px'],
  ])(
    'is listed for %s when its change was refused and no layer on the canvas shows it',
    async (path, wanted, other) => {
      const project = fakeProject();
      installDevice(project);
      const doc = await openFile();
      const hook = projectOf(doc);
      await act(() => hook.current.check());
      const { bindings, nodes } = hook.current.contract!;
      const before = fromWorkspace(doc);
      const without = bindings
        .filter((b) => b.token === path)
        .flatMap((b) => [b.node, nodes[b.node]!.master ?? b.node])
        .reduce(withoutNode, before);
      await applyPatch(doc, diff(before, without), {
        label: 'Delete',
        authority: { kind: 'user' },
      });
      await setToken(doc, path, wanted);
      const capture = project.capture.bind(project);
      vi.spyOn(project, 'capture').mockImplementation(async (url, script) => {
        const frame = await capture(url, script);
        const changed = frame.nodes.some(
          (n) => n.paint.fill === 'rgb(232, 89, 12)' || n.paint.radius === 22,
        );
        return changed
          ? { ...frame, nodes: frame.nodes.filter((n) => n.text !== 'Studio') }
          : frame;
      });
      const code = project.files.get('src/app.js');

      await act(() => hook.current.check());
      await act(() => hook.current.applyToCode());
      expect(project.files.get('src/app.js')).toBe(code);
      expect(hook.current.agentTasks.map((t) => t.token)).toEqual([path]);
      expect(hook.current.agentTasks[0]!.why).toContain('also removed');

      // it is about that value: another one is tried again
      await setToken(doc, path, other);
      await act(() => hook.current.check());
      expect(hook.current.agentTasks).toEqual([]);
    },
  );

  it('is handed over with the values the canvas shows then', async () => {
    const started = vi
      .spyOn(agentTask, 'startAgentTask')
      .mockResolvedValue({ kind: 'started' } as never);
    vi.spyOn(agentSessions, 'useOptionalAgentSessionService').mockReturnValue(
      {} as never,
    );
    installDevice(fakeProject());
    const doc = await openFile();
    const hook = projectOf(doc);
    await act(() => hook.current.check());
    // a width the layout gives: no constant decides it
    const layer = hook.current.changes!.report.items.find(
      (i) =>
        i.attr === 'w' &&
        !i.literals.length &&
        typeof i.design === 'number' &&
        fromWorkspace(doc).nodes.has(i.node),
    )!;
    const setWidth = async (w: number) => {
      const before = fromWorkspace(doc);
      const node = before.nodes.get(layer.node)!;
      await applyPatch(
        doc,
        diff(
          before,
          withNode(before, { ...node, attrs: { ...node.attrs, w } }),
        ),
        { label: 'Resize', authority: { kind: 'user' } },
      );
    };
    await setWidth(1111);
    await act(() => hook.current.check());
    expect(hook.current.agentTasks.map((t) => t.to)).toEqual([1111]);
    await setWidth(1222);
    await act(() => hook.current.askAgent());
    const brief = started.mock.calls[0]![1].text;
    expect(brief).toContain('1222');
    expect(brief).not.toContain('1111');
    expect(hook.current.agentTasks).toEqual([]);
  });
});

/** A linked project whose accent the designer changed, and what the person is told from here on. */
async function accentChanged(app = THEME) {
  const project = fakeProject([['src/app.js', app]]);
  installDevice(project);
  const doc = await openFile();
  const hook = projectOf(doc);
  await act(() => hook.current.check());
  const pageId = hook.current.contract!.link!.pageId;
  const variant = doc.duplicatePage(pageId, 'Orange');
  await setToken(doc, 'color.accent', '#e8590c');
  const notify = vi.spyOn(notices, 'notify');
  const told = () => notify.mock.calls.map(([text]) => String(text)).join('\n');
  const code = () => project.files.get('src/app.js')!;
  return { project, hook, doc, variant, told, code };
}

describe('a run that ends after it wrote the code', () => {
  type Changed = Awaited<ReturnType<typeof accentChanged>>;
  /** Does `next` as soon as the project's source is written. */
  const onceWritten = ({ project }: Changed, next: () => void) => {
    const write = project.writeSources.bind(project);
    vi.spyOn(project, 'writeSources').mockImplementation(async (edits) => {
      const result = await write(edits);
      if (result.written.includes('src/app.js')) next();
      return result;
    });
  };
  const endings: [
    string,
    (changed: Changed) => Promise<void>,
    (changed: Changed) => void,
  ][] = [
    [
      'Make live is cancelled',
      ({ hook, variant }: Changed) => hook.current.makeLive(variant),
      ({ hook }: Changed) => hook.current.cancel(),
    ],
    [
      'Make live fails',
      ({ hook, variant }: Changed) => hook.current.makeLive(variant),
      ({ project }: Changed) =>
        void vi
          .spyOn(project, 'start')
          .mockRejectedValue(new Error('No port.')),
    ],
    [
      'Apply is cancelled',
      ({ hook }: Changed) => hook.current.applyToCode(),
      ({ hook }: Changed) => hook.current.cancel(),
    ],
    [
      'Apply fails',
      ({ hook }: Changed) => hook.current.applyToCode(),
      ({ project }: Changed) =>
        void vi
          .spyOn(project, 'writeSources')
          .mockRejectedValue(new Error('The disk is full.')),
    ],
  ];
  it.each(endings)(
    'names the file and drops the old comparison when %s',
    async (_, start, end) => {
      const changed = await accentChanged();
      const { hook, told, code } = changed;
      onceWritten(changed, () => end(changed));
      await act(() => start(changed));
      expect(code()).toContain("accent: '#e8590c'");
      expect(told()).toContain('src/app.js');
      expect(hook.current.changes).toBeNull();
      expect(hook.current.agentTasks).toEqual([]);
      expect(hook.current.work).toBeNull();
    },
  );
});

/** The program loses a card as soon as its accent is orange. */
function loseStudio(project: ReturnType<typeof fakeProject>) {
  const capture = project.capture.bind(project);
  vi.spyOn(project, 'capture').mockImplementation(async (url, script) => {
    const frame = await capture(url, script);
    return frame.nodes.some((n) => n.paint.fill === 'rgb(232, 89, 12)')
      ? { ...frame, nodes: frame.nodes.filter((n) => n.text !== 'Studio') }
      : frame;
  });
}

describe('what Make live says it wrote', () => {
  it('is the values it wrote', async () => {
    const { hook, variant, told } = await accentChanged();
    await act(() => hook.current.makeLive(variant));
    expect(hook.current.notCarried).toEqual([]);
    expect(told()).toContain('The code now shows this page: 1 value written.');
  });

  it.each([
    [
      'its only change was refused',
      ({ project }: Awaited<ReturnType<typeof accentChanged>>) =>
        loseStudio(project),
    ],
    [
      'a developer saved the file meanwhile',
      ({ project, code }: Awaited<ReturnType<typeof accentChanged>>) => {
        const capture = project.capture.bind(project);
        let looks = 0;
        vi.spyOn(project, 'capture').mockImplementation(async (url, script) => {
          if (++looks === 2)
            project.files.set('src/app.js', `// a note\n${code()}`);
          return capture(url, script);
        });
      },
    ],
  ])('is nothing when %s', async (_, meanwhile) => {
    const changed = await accentChanged();
    const { hook, variant, told, code } = changed;
    meanwhile(changed);
    await act(() => hook.current.makeLive(variant));
    expect(code()).toContain("accent: '#5b3df5'");
    expect(told()).not.toContain('now shows this page');
    expect(told()).not.toMatch(/\d+ values? (of this page )?written/);
  });
});

it('hands a refused token of a variant without the layers that show it to an agent once', async () => {
  const { hook, project, doc, variant, code } = await accentChanged();
  const buttons = [...fromWorkspace(doc).nodes.values()].filter(
    (n) => n.pageId === variant && n.attrs.name === 'button',
  );
  expect(buttons).toHaveLength(1);
  await editLayers(doc, [buttons[0]!.id], 'delete');
  loseStudio(project);
  await act(() => hook.current.makeLive(variant));
  expect(code()).toContain("accent: '#5b3df5'");
  expect(hook.current.agentTasks.map((t) => [t.token, t.from, t.to])).toEqual([
    ['color.accent', '#5b3df5', '#e8590c'],
  ]);
  expect(hook.current.notCarried).toEqual([
    expect.objectContaining({
      name: 'button',
      what: 'it could not be matched to a layer of the linked page',
    }),
  ]);
});

/** What a designer does on the canvas: deletes or hides layers of a page. */
async function editLayers(
  doc: WorkspaceDoc,
  ids: readonly string[],
  how: 'delete' | 'hide',
) {
  const before = fromWorkspace(doc);
  const after = ids.reduce((d, id) => {
    const node = before.nodes.get(id)!;
    const at = childrenOf(before, nodeParentKey(node)).indexOf(id);
    return how === 'delete'
      ? withoutNode(d, id)
      : withNode(d, { ...node, attrs: { ...node.attrs, visible: false } }, at);
  }, before);
  await applyPatch(doc, diff(before, after), {
    label: how,
    authority: { kind: 'user' },
  });
}

/** The plan cards of a page. */
const cardsOf = (doc: WorkspaceDoc, pageId: string) =>
  [...fromWorkspace(doc).nodes.values()]
    .filter(
      (n) =>
        n.pageId === pageId &&
        ['Starter', 'Studio'].includes(
          (n.attrs.props as { name?: string } | undefined)?.name ?? '',
        ),
    )
    .map((n) => n.id);

describe('a change of the design that nothing compares', () => {
  it('is listed, no work for an agent, and still there after the rest was applied', async () => {
    const { hook, doc, code } = await accentChanged();
    const [card] = cardsOf(doc, hook.current.contract!.link!.pageId);
    await editLayers(doc, [card!], 'hide');
    await act(() => hook.current.check());
    const hidden = [expect.objectContaining({ what: 'the layer is hidden' })];
    expect(hook.current.notCarried).toEqual(hidden);
    expect(hook.current.agentTasks).toEqual([]);

    await act(() => hook.current.applyToCode());
    expect(code()).toContain("accent: '#e8590c'");
    expect(hook.current.notCarried).toEqual(hidden);
  });

  it('is nothing after the canvas followed the code', async () => {
    const { hook, project, code } = await accentChanged();
    project.files.set('src/app.js', code().replace('radius: 14', 'radius: 22'));
    await act(() => hook.current.followCode());
    expect(hook.current.notCarried).toEqual([]);
  });

  it('is said of a page made live, with what the code did get of it', async () => {
    const { hook, doc, variant, told, code } = await accentChanged();
    const [card] = cardsOf(doc, variant);
    await editLayers(doc, [card!], 'delete');
    await act(() => hook.current.makeLive(variant));
    expect(code()).toContain("accent: '#e8590c'");
    expect(code()).toContain("[{ name: 'Starter' }, { name: 'Studio' }]");
    expect(told()).not.toContain('now shows this page');
    expect(told()).toMatch(
      /The code got 1 value of this page, but does not show all of it\..*Not carried to the code: article 1 \(it could not be matched to a layer of the linked page\)\.$/,
    );
    expect(hook.current.notCarried.map((n) => n.what)).toEqual([
      'it could not be matched to a layer of the linked page',
    ]);
    // the next comparison is about the linked page again, which has the card
    await act(() => hook.current.check());
    expect(hook.current.notCarried).toEqual([]);
  });
});

it.each<
  [
    string,
    (
      hook: Awaited<ReturnType<typeof accentChanged>>['hook'],
      variant: string,
    ) => Promise<void>,
  ]
>([
  ['Compare', (hook) => hook.current.check()],
  ['Apply to code', (hook) => hook.current.applyToCode()],
  ['Follow code', (hook) => hook.current.followCode()],
  ['Make live', (hook, variant) => hook.current.makeLive(variant)],
])(
  'the comparison after %s is about the file as it is then, not as it is edited later',
  async (_, run) => {
    const { hook, doc, project, variant, code } = await accentChanged();
    project.files.set('src/app.js', code().replace('radius: 14', 'radius: 22'));
    await act(() => run(hook, variant));
    expect(hook.current.changes!.revision).toBe(doc.getRevision());
    await setToken(doc, 'color.accent', '#2f9e44');
    expect(hook.current.changes!.revision).not.toBe(doc.getRevision());
  },
);

describe('a change of the code for a card the canvas no longer has', () => {
  /** The second card is deleted, then a developer changes the code. */
  async function deletedCard(from: string, to: string) {
    const { hook, doc, project, told, code } = await accentChanged();
    await setToken(doc, 'color.accent', '#5b3df5');
    const cards = cardsOf(doc, hook.current.contract!.link!.pageId);
    await editLayers(doc, [cards[1]!], 'delete');
    project.files.set('src/app.js', code().replace(from, to));
    await act(() => hook.current.check());
    return { hook, doc, told };
  }
  const NO_PLACE = /1 change of the code has no place on the canvas/;

  it('is said to be written nowhere by Follow code', async () => {
    const { hook, doc, told } = await deletedCard("'Studio'", "'Team'");
    const before = fromWorkspace(doc);
    await act(() => hook.current.followCode());
    expect(fromWorkspace(doc)).toEqual(before);
    expect(told()).toMatch(NO_PLACE);
    expect(hook.current.notCarried.map((n) => n.what)).toEqual([
      'the layer was deleted',
    ]);
    // and it waits in the list for the card, or for a new link
    const { violations } = hook.current.changes!.report;
    expect(violations.map((v) => [v.verdict, v.code])).toEqual([
      ['code-ahead', 'Team'],
    ]);
  });

  it('is told apart from what Follow code did write', async () => {
    const { hook, doc, told } = await deletedCard('#5b3df5', '#1c7ed6');
    await act(() => hook.current.followCode());
    expect(accentOnCanvas(doc)).toBe('#1c7ed6');
    expect(told()).toMatch(NO_PLACE);
  });

  it('is not spoken of when every change has a layer', async () => {
    const { hook, project, told, code } = await accentChanged();
    project.files.set('src/app.js', code().replace("'Studio'", "'Team'"));
    await act(() => hook.current.followCode());
    expect(told()).toBe('');
  });

  it('is not what a size inside a card is called', async () => {
    const { hook, project, told, code } = await accentChanged(
      THEME.replace('radius: 14', 'radius: 14, button: 200'),
    );
    project.files.set(
      'src/app.js',
      code().replace('button: 200', 'button: 180'),
    );
    await act(() => hook.current.followCode());
    expect(told()).toMatch(
      /^2 changes of the code are values the canvas does not set/,
    );
    const { violations } = hook.current.changes!.report;
    const ahead = violations.filter((v) => v.verdict === 'code-ahead');
    expect(ahead.map((v) => [v.attr, v.code])).toEqual([
      ['w', 180],
      ['w', 180],
    ]);
  });

  it('makes Keep code on it out of date when the card went after it was listed', async () => {
    const { hook, conflicts, doc } = await accentConflict();
    const cards = cardsOf(doc, hook.current.contract!.link!.pageId);
    const ofCard = conflicts.find(
      (c) => hook.current.contract!.nodes[c.node]!.instance === cards[1],
    )!;
    await editLayers(doc, [cards[1]!], 'delete');
    const before = fromWorkspace(doc);
    const notify = vi.spyOn(notices, 'notify');
    await act(() => hook.current.resolve(ofCard, 'code'));
    expect(fromWorkspace(doc)).toEqual(before);
    expect(notify.mock.calls.map(([text]) => text)).toEqual([
      expect.stringContaining('so nothing was written'),
    ]);
    expect(hook.current.keptOn(ofCard)).toBeNull();
  });
});

describe('a written constant that is used elsewhere too', () => {
  const paths: [
    string,
    () => Promise<{
      told: () => string;
      write: () => Promise<void>;
    }>,
  ][] = [
    [
      'Apply to code',
      async () => {
        const { hook, told } = await accentChanged();
        return { told, write: () => hook.current.applyToCode() };
      },
    ],
    [
      'Keep design',
      async () => {
        const { hook } = await accentConflict();
        const notify = vi.spyOn(notices, 'notify');
        const token = hook.current.changes!.report.tokens.find(
          (t) => t.verdict === 'conflict',
        )!;
        return {
          told: () => notify.mock.calls.map(([text]) => text).join('\n'),
          write: () => hook.current.resolve(token, 'design'),
        };
      },
    ],
    [
      'Make live',
      async () => {
        const { hook, told, variant } = await accentChanged();
        return { told, write: () => hook.current.makeLive(variant) };
      },
    ],
  ];
  it.each(paths)('is named by %s', async (_, prepare) => {
    const { told, write } = await prepare();
    const plan = sync.planDesignToCode;
    vi.spyOn(sync, 'planDesignToCode').mockImplementation((...args) => {
      const planned = plan(...args);
      const alsoUsedBy = ['.mobile-bar (src/styles.css, line 3)', 'and 2 more'];
      return {
        ...planned,
        edits: planned.edits.map((e) => ({ ...e, alsoUsedBy })),
      };
    });
    await act(write);
    expect(told()).toMatch(
      /→ '?#e8590c'? \(src\/app\.js, line 1\): \.mobile-bar \(src\/styles\.css, line 3\), and 2 more\./,
    );
  });

  it('is not spoken of when it is used nowhere else', async () => {
    const { hook, told } = await accentChanged();
    await act(() => hook.current.applyToCode());
    expect(told()).toBe('');
  });
});

it('offers to connect the project here when its linked page is in another file', async () => {
  const { project } = await accentConflict();
  const other = projectOf(await openFile());
  await act(() => other.current.check());
  expect(other.current.error).toContain('not in this file');
  expect(other.current.contract).toBeNull();
  expect(project.files.has('.crystal/contract.json')).toBe(true);
});

it('offers no live app once a run that failed had replaced its copy', async () => {
  const project = fakeProject();
  installDevice(project);
  const hook = projectOf(await openFile());
  await act(() => hook.current.check());
  expect(hook.current.live).not.toBeNull();
  vi.spyOn(project, 'capture').mockRejectedValue(new Error('No page.'));
  await act(() => hook.current.check());
  expect(hook.current.error).toContain('No page.');
  expect(hook.current.live).toBeNull();
});

it('returns to rest without an error when a run is cancelled', async () => {
  const project = fakeProject();
  installDevice(project);
  let refuse = (_error: Error) => {};
  const start = vi
    .spyOn(project, 'start')
    .mockReturnValue(new Promise((_, reject) => (refuse = reject)));
  const hook = projectOf(await openFile());
  await act(async () => {
    const checking = hook.current.check();
    await vi.waitFor(() => expect(start).toHaveBeenCalled());
    hook.current.cancel();
    refuse(new Error('The helper stopped the copy.'));
    await checking;
  });
  expect(start).toHaveBeenCalledOnce();
  expect(hook.current.work).toBeNull();
  expect(hook.current.error).toBeNull();
  expect(project.files.has('.crystal/contract.json')).toBe(false);
});
