import { describe, expect, it } from 'vitest';
import { applyPatch, diff, fromWorkspace } from '@repo/crystal-format';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { analyzeLiveProject } from '@/features/code-link/application/analyzeLiveProject';
import {
  applyDesignToCode,
  compareProject,
  followCode,
  readContract,
} from '@/features/code-link/application/projectChanges';
import { fakeProject } from './_fakeProject';

async function linked() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `code-link-${crypto.randomUUID()}`,
  });
  const project = fakeProject();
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
    const outcome = await applyDesignToCode(
      doc,
      project,
      opened.contract,
      changes,
    );
    expect(outcome.plan.agent).toEqual([]);
    expect(project.files.get('src/app.js')).toContain("accent: '#e8590c'");
    const after = await compareProject(doc, project, outcome.contract);
    expect(after.report.violations).toEqual([]);
    expect(after.report.tokens.filter((t) => t.verdict !== 'ok')).toEqual([]);
  });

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
    const next = await followCode(doc, project, opened.contract, changes);
    expect(doc.undo.peekUndoLabel()).toBe('Follow code changes');
    const token = fromWorkspace(doc)
      .tokenSets.flatMap((s) => s.tokens)
      .find((t) => t.path === 'size.radius');
    expect((token?.value as { source?: string }).source).toBe('22px');
    const after = await compareProject(doc, project, next);
    expect(after.report.violations).toEqual([]);
  });
});

it('protects an unfamiliar or unreadable saved contract from fresh live analysis', async () => {
  const link = fakeProject();
  link.files.set('.crystal/contract.json', '{"version":2}');
  await expect(readContract(link)).rejects.toThrow('unsupported');
  link.files.set('.crystal/contract.json', 'bad data');
  await expect(readContract(link)).rejects.toThrow('invalid');
  await expect(
    readContract({
      ...link,
      readSources: async () => ({ truncated: true, sources: new Map() }),
    }),
  ).rejects.toThrow('incomplete');
});
