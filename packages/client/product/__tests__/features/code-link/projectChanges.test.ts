import { describe, expect, it } from 'vitest';
import { CONTRACT_VERSION, type Contract } from '@repo/code-link/contract';
import { CaptureBusyError } from '@repo/code-link/probe';
import {
  applyPatch,
  diff,
  fromWorkspace,
  withNode,
  withoutNode,
} from '@repo/crystal-format';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { analyzeLiveProject } from '@/features/code-link/application/analyzeLiveProject';
import { applyDesignToCode } from '@/features/code-link/application/applyDesignToCode';
import { compareProject } from '@/features/code-link/application/compareProject';
import { followCode } from '@/features/code-link/application/followCode';
import { keepDesign } from '@/features/code-link/application/keepDesign';
import type { WrittenPlan } from '@/features/code-link/application/writePlan';
import type {
  Conflict,
  Decision,
  Side,
} from '@/features/code-link/application/decisions';
import {
  CONTRACT_PATH,
  readContract,
  saveLink,
} from '@/features/code-link/application/savedLink';
import { makeLive } from '@/features/code-link/application/makeLive';
import { fakeProject } from './_fakeProject';

async function linked(project = fakeProject()) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `code-link-${crypto.randomUUID()}`,
  });
  const opened = await analyzeLiveProject({
    doc,
    projectId: 'p1',
    name: 'Pricing',
    link: project,
  });
  return { doc, project, opened };
}

/** What a designer does on the canvas: give a token another value. */
async function setToken(
  doc: Awaited<ReturnType<typeof linked>>['doc'],
  path: string,
  source: string,
) {
  const current = fromWorkspace(doc);
  const next = {
    ...current,
    tokenSets: current.tokenSets.map((s) => ({
      ...s,
      tokens: s.tokens.map((t) =>
        t.path === path
          ? { ...t, value: { ...t.value, source } as typeof t.value }
          : t,
      ),
    })),
  };
  await applyPatch(doc, diff(current, next), {
    label: 'Edit token',
    authority: { kind: 'user' },
  });
}

/** What a developer does meanwhile: writes another value into the code. */
function edit(
  project: { files: Map<string, string> },
  from: string,
  to: string,
) {
  project.files.set(
    'src/app.js',
    project.files.get('src/app.js')!.replace(from, to),
  );
}

describe('a linked project', () => {
  it('keeps its contract next to the code, naming its page and project', async () => {
    const { project, opened } = await linked();
    const contract = await readContract(project);
    expect(contract?.link).toEqual({ pageId: opened.pageId, projectId: 'p1' });
    expect(contract?.channelTier).toBe(opened.tier);
  });

  it('reports nothing while design and code agree', async () => {
    const { doc, project, opened } = await linked();
    const { report, live } = await compareProject(
      doc,
      project,
      opened.contract,
    );
    expect(report.violations).toEqual([]);
    // the compared copy is on the live channel: a live tab can follow it
    expect(live.inst.channel.size).toBeGreaterThan(0);
  });

  it('carries a token the designer changed into the constant in the code', async () => {
    const { doc, project, opened } = await linked();
    await setToken(doc, 'color.accent', '#e8590c');
    const changes = await compareProject(doc, project, opened.contract);
    expect(
      changes.report.tokens.find((t) => t.path === 'color.accent')?.verdict,
    ).toBe('design-ahead');
    const outcome = await applyDesignToCode(doc, project, opened.contract);
    expect(outcome.plan.agent).toEqual([]);
    expect(project.files.get('src/app.js')).toContain("accent: '#e8590c'");
    const after = await compareProject(doc, project, outcome.contract);
    expect(after.report.violations).toEqual([]);
    expect(after.report.tokens.filter((t) => t.verdict !== 'ok')).toEqual([]);
  });

  it.each(['Starter', 'Studio'])(
    'leaves the code alone when the %s card is deleted, and says that it is gone',
    async (plan) => {
      const { doc, project, opened } = await linked();
      const before = fromWorkspace(doc);
      const card = [...before.nodes.values()].find(
        (n) => (n.attrs.props as { name?: string } | undefined)?.name === plan,
      )!;
      await applyPatch(doc, diff(before, withoutNode(before, card.id)), {
        label: 'Delete',
        authority: { kind: 'user' },
      });
      const code = new Map(project.files);
      const { plan: written, changes } = await applyDesignToCode(
        doc,
        project,
        opened.contract,
      );
      expect(project.files.get('src/app.js')).toBe(code.get('src/app.js'));
      expect(written).toEqual({ edits: [], agent: [], conflicts: [] });
      expect(changes.report.notCarried).toEqual([
        { node: card.id, name: card.attrs.name, what: 'the layer was deleted' },
      ]);
    },
  );

  it('lets the design follow a constant a developer changed, as one undo step', async () => {
    const { doc, project, opened } = await linked();
    project.files.set(
      'src/app.js',
      project.files.get('src/app.js')!.replace('radius: 14', 'radius: 22'),
    );
    const changes = await compareProject(doc, project, opened.contract);
    expect(
      changes.report.violations.every((v) => v.verdict === 'code-ahead'),
    ).toBe(true);
    const { contract: next } = await followCode(doc, project, opened.contract);
    expect(doc.undo.peekUndoLabel()).toBe('Follow code changes');
    const token = fromWorkspace(doc)
      .tokenSets.flatMap((s) => s.tokens)
      .find((t) => t.path === 'size.radius');
    expect((token?.value as { source?: string }).source).toBe('22px');
    const after = await compareProject(doc, project, next);
    expect(after.report.violations).toEqual([]);
  });

  it('writes what is safe while a conflict waits for a person', async () => {
    const { doc, project, opened } = await linked();
    await setToken(doc, 'color.accent', '#e8590c');
    await setToken(doc, 'size.radius', '22px');
    edit(project, "accent: '#5b3df5'", "accent: '#1c7ed6'");
    const outcome = await applyDesignToCode(doc, project, opened.contract);
    expect(project.files.get('src/app.js')).toContain('radius: 22');
    expect(project.files.get('src/app.js')).toContain("accent: '#1c7ed6'");
    expect(outcome.plan.conflicts.length).toBeGreaterThan(0);
    const after = await compareProject(doc, project, outcome.contract);
    expect(after.report.violations.map((v) => v.verdict)).toEqual(
      outcome.plan.conflicts.map(() => 'conflict'),
    );
  });

  it('never replaces a canvas edit made after the comparison on screen', async () => {
    const { doc, project, opened } = await linked();
    edit(project, 'radius: 14', 'radius: 22');
    await compareProject(doc, project, opened.contract); // what the person reads
    await setToken(doc, 'size.radius', '30px');
    await followCode(doc, project, opened.contract);
    const token = fromWorkspace(doc)
      .tokenSets.flatMap((s) => s.tokens)
      .find((t) => t.path === 'size.radius');
    expect((token?.value as { source?: string }).source).toBe('30px');
  });

  it('says so when the linked page is not in this file, instead of reporting agreement', async () => {
    const { project, opened } = await linked();
    const other = await WorkspaceTesting.open({
      workspaceId: `code-link-${crypto.randomUUID()}`,
    });
    edit(project, 'radius: 14', 'radius: 22');
    await expect(
      compareProject(other, project, opened.contract),
    ).rejects.toThrow('not in this file');
    // a contract written by the command line names no page
    const { link: _link, ...unnamed } = opened.contract;
    await expect(compareProject(other, project, unnamed)).rejects.toThrow(
      'not in this file',
    );
  });
});

async function accentConflict() {
  const { doc, project, opened } = await linked();
  await setToken(doc, 'color.accent', '#e8590c');
  edit(project, "accent: '#5b3df5'", "accent: '#1c7ed6'");
  const { report } = await compareProject(doc, project, opened.contract);
  const conflicts = report.items.filter((i) => i.verdict === 'conflict');
  expect(conflicts).toHaveLength(2);
  return { doc, project, contract: opened.contract, conflicts };
}

const keep = (side: Side, conflicts: readonly Conflict[]): Decision[] =>
  conflicts.map((on) => ({ on, keep: side }));

describe('a conflict on a constant that paints several layers', () => {
  it('is not written for the layers nobody decided on', async () => {
    const { doc, project, contract, conflicts } = await accentConflict();
    const outcome = await keepDesign(
      doc,
      project,
      contract,
      keep('design', [conflicts[0]!]),
    );
    expect(project.files.get('src/app.js')).toContain("accent: '#1c7ed6'");
    // the constant is the token's: it waits, and is no work on this layer alone
    expect(outcome.plan.agent).toEqual([]);
    expect(outcome.plan.conflicts.map((c) => c.node)).toEqual([
      conflicts[1]!.node,
    ]);
  });

  it('is not written for a layer that has a value of its own by now', async () => {
    const { doc, project, contract, conflicts } = await accentConflict();
    const before = fromWorkspace(doc);
    const master = contract.nodes[conflicts[0]!.node]!.master!;
    const own = before.nodes.get(master)!;
    const { bind: _bind, ...attrs } = own.attrs as Record<string, unknown>;
    await applyPatch(
      doc,
      diff(
        before,
        withNode(before, { ...own, attrs: { ...attrs, fill: '#2f9e44' } }),
      ),
      { label: 'Own fill', authority: { kind: 'user' } },
    );
    const { report } = await compareProject(doc, project, contract);
    const green = report.items.filter((i) => i.design === '#2f9e44');
    expect(green.map((i) => i.verdict)).toEqual(green.map(() => 'conflict'));
    const outcome = await keepDesign(
      doc,
      project,
      contract,
      keep('design', green),
    );
    expect(project.files.get('src/app.js')).toContain("accent: '#1c7ed6'");
    // the layers go to an agent; what the token became is still undecided
    expect(outcome.plan.agent.map((t) => [t.node, t.to, t.token])).toEqual(
      green.map((i) => [i.node, '#2f9e44', undefined]),
    );
  });

  it('is written once every layer it paints was settled for the design', async () => {
    const { doc, project, contract, conflicts } = await accentConflict();
    const outcome = await keepDesign(
      doc,
      project,
      contract,
      keep('design', conflicts),
    );
    expect(project.files.get('src/app.js')).toContain("accent: '#e8590c'");
    expect(outcome.plan.agent).toEqual([]);
    expect(
      (await compareProject(doc, project, outcome.contract)).report.violations,
    ).toEqual([]);
  });

  it('is written for a size as well, which a layer has as a number', async () => {
    const { doc, project, opened } = await linked();
    await setToken(doc, 'size.radius', '22px');
    edit(project, 'radius: 14', 'radius: 8');
    const { report } = await compareProject(doc, project, opened.contract);
    const conflicts = report.items.filter((i) => i.verdict === 'conflict');
    expect(conflicts.map((c) => [c.design, c.code])).toEqual([
      [22, 8],
      [22, 8],
    ]);
    await keepDesign(doc, project, opened.contract, keep('design', conflicts));
    expect(project.files.get('src/app.js')).toContain('radius: 22');
  });

  it('carries out nothing but the decision', async () => {
    const { doc, project, contract, conflicts } = await accentConflict();
    await setToken(doc, 'size.radius', '22px');
    await keepDesign(doc, project, contract, keep('design', conflicts));
    expect(project.files.get('src/app.js')).toContain('radius: 14');
  });

  it('is not settled by a decision about values that changed since', async () => {
    const { doc, project, contract, conflicts } = await accentConflict();
    edit(project, "accent: '#1c7ed6'", "accent: '#2f9e44'");
    const outcome = await keepDesign(
      doc,
      project,
      contract,
      keep('design', conflicts),
    );
    expect(outcome.settled).toEqual([]);
    expect(project.files.get('src/app.js')).toContain("accent: '#2f9e44'");
  });
});

describe('a change is tried on a private copy before it is written', () => {
  /** Every path that writes source, with the accent changed on the canvas. */
  const paths: [string, () => Promise<Tried>][] = [
    [
      'Apply to code',
      async () => {
        const { doc, project, opened } = await linked();
        await setToken(doc, 'color.accent', '#e8590c');
        return {
          doc,
          pageId: opened.pageId,
          project,
          write: () => applyDesignToCode(doc, project, opened.contract),
        };
      },
    ],
    [
      'Keep design',
      async () => {
        const { doc, project, contract, conflicts } = await accentConflict();
        return {
          doc,
          pageId: contract.link!.pageId,
          project,
          write: () =>
            keepDesign(doc, project, contract, keep('design', conflicts)),
        };
      },
    ],
    [
      'Make live',
      async () => {
        const { doc, project, opened } = await linked();
        const variant = doc.duplicatePage(opened.pageId, 'Orange');
        await setToken(doc, 'color.accent', '#e8590c');
        return {
          doc,
          pageId: variant,
          project,
          write: () => makeLive(doc, project, opened.contract, variant),
        };
      },
    ],
  ];
  interface Tried {
    readonly doc: Awaited<ReturnType<typeof linked>>['doc'];
    /** the page whose values are written */
    readonly pageId: string;
    readonly project: ReturnType<typeof fakeProject>;
    write(): Promise<Pick<WrittenPlan, 'plan' | 'refused'>>;
  }

  it.each(paths)(
    '%s writes nothing the copy shows to do something else',
    async (_, prepare) => {
      const { project, write } = await prepare();
      const before = project.files.get('src/app.js');
      const capture = project.capture.bind(project);
      project.capture = async (url, script) => {
        const frame = await capture(url, script);
        const orange = frame.nodes.some(
          (n) => n.paint.fill === 'rgb(232, 89, 12)',
        );
        return orange
          ? { ...frame, nodes: frame.nodes.filter((n) => n.text !== 'Studio') }
          : frame;
      };
      const { plan, refused } = await write();
      expect(project.files.get('src/app.js')).toBe(before);
      expect(plan.edits).toEqual([]);
      expect(refused).toHaveLength(1);
      // the work goes to an agent, with what the copy showed
      expect(new Set(plan.agent.map((t) => `${t.to}: ${t.why}`))).toEqual(
        new Set([`#e8590c: ${refused[0]!.why}`]),
      );
      expect(refused[0]!.why).toContain('also removed');
    },
  );

  it.each(paths)(
    '%s writes nothing when the copy could not be looked at',
    async (_, prepare) => {
      const { project, write } = await prepare();
      const before = new Map(project.files);
      const capture = project.capture.bind(project);
      let looks = 0;
      project.capture = async (url, script) => {
        if (++looks > 1) throw new CaptureBusyError('No page is free.');
        return capture(url, script);
      };
      await expect(write()).rejects.toThrow('No page is free.');
      expect(project.files).toEqual(before);
    },
  );

  /** Does `edit` while the change is being tried, after the project was compared. */
  function meanwhile(
    project: Tried['project'],
    edit: () => Promise<void> | void,
  ) {
    const capture = project.capture.bind(project);
    let looks = 0;
    project.capture = async (url, script) => {
      const frame = await capture(url, script);
      if (++looks === 2) await edit();
      return frame;
    };
  }

  const setAccent = (source: string) => (tried: Tried) =>
    setToken(tried.doc, 'color.accent', source);
  const changes: [string, (tried: Tried) => Promise<void> | void][] = [
    ['was undone', setAccent('#5b3df5')],
    ['became another one', setAccent('#2f9e44')],
    ['went with its page', ({ doc, pageId }) => doc.removePage(pageId)],
  ];
  it.each(
    paths.flatMap(([path, prepare]) =>
      changes.map(([what, change]) => [path, what, prepare, change] as const),
    ),
  )(
    '%s writes nothing when the value on the canvas %s meanwhile',
    async (_path, _what, prepare, change) => {
      const tried = await prepare();
      const { project, write } = tried;
      const before = new Map(project.files);
      meanwhile(project, () => change(tried));
      await expect(write()).rejects.toThrow(
        /so nothing was written|not in this file|was deleted/,
      );
      expect(project.files).toEqual(before);
    },
  );

  it('Make live writes nothing when the page that would follow was deleted meanwhile', async () => {
    const { doc, project, opened } = await linked();
    const variant = doc.duplicatePage(opened.pageId, 'Orange');
    await setToken(doc, 'color.accent', '#e8590c');
    const before = new Map(project.files);
    meanwhile(project, () => doc.removePage(opened.pageId));
    await expect(
      makeLive(doc, project, opened.contract, variant),
    ).rejects.toThrow('not in this file');
    expect(project.files).toEqual(before);
  });

  it.each(paths)(
    '%s goes on when something else on the canvas changed meanwhile',
    async (_, prepare) => {
      const { doc, project, write } = await prepare();
      meanwhile(project, () => setToken(doc, 'size.radius', '22px'));
      await write();
      expect(project.files.get('src/app.js')).toContain("accent: '#e8590c'");
      expect(project.files.get('src/app.js')).toContain('radius: 14');
    },
  );

  it('writes no file of a change when a developer saved one of them meanwhile', async () => {
    const { doc, project, opened } = await linked(
      fakeProject([
        ['src/accent.js', "const accent = '#5b3df5';"],
        [
          'src/app.js',
          `const theme = { surface: '#ffffff', accent, radius: 14, fontSize: 18 };
const plans = [{ name: 'Starter' }, { name: 'Studio' }];
return { theme, plans };`,
        ],
      ]),
    );
    await setToken(doc, 'color.accent', '#e8590c');
    await setToken(doc, 'size.radius', '22px');
    const code = project.files.get('src/app.js')!;
    meanwhile(project, () => {
      project.files.set('src/app.js', `// a note\n${code}`);
    });
    const outcome = await applyDesignToCode(doc, project, opened.contract);
    expect(outcome.stale).toEqual(['src/app.js']);
    // what was carried out: nothing
    expect(outcome.plan.edits).toEqual([]);
    expect(project.files.get('src/accent.js')).toContain('#5b3df5');
    expect(project.files.get('src/app.js')).toBe(`// a note\n${code}`);
    // and it is still there to apply
    await applyDesignToCode(doc, project, outcome.contract);
    expect(project.files.get('src/accent.js')).toContain('#e8590c');
    expect(project.files.get('src/app.js')).toContain('radius: 22');
  });
});

it.each([
  [
    'an older version',
    `{"version":${CONTRACT_VERSION - 1}}`,
    'made by an older version of Crystal',
  ],
  [
    'a newer version',
    `{"version":${CONTRACT_VERSION + 1}}`,
    'made by a newer version of Crystal',
  ],
  ['no version', '{}', 'made by an older version of Crystal'],
  ['a damaged file', 'bad data', 'is damaged'],
])(
  'protects a saved contract of %s from fresh live analysis',
  async (_, saved, why) => {
    const link = fakeProject();
    link.files.set('.crystal/contract.json', saved);
    await expect(readContract(link)).rejects.toThrow(why);
  },
);

it('links a project that has a source too large to read', async () => {
  const link = {
    ...fakeProject(),
    readSources: async () => ({ truncated: true, sources: new Map() }),
  };
  await expect(readContract(link)).resolves.toBeNull();
});

it('never writes over a contract that was left out of the read', async () => {
  const link = fakeProject();
  link.files.set(CONTRACT_PATH, 'theirs');
  await expect(
    saveLink(link, 'design', {} as Contract, new Map()),
  ).rejects.toThrow(`${CONTRACT_PATH} changed in the project meanwhile`);
  expect(link.files.get(CONTRACT_PATH)).toBe('theirs');
});
