import { notify } from '@repo/ui-kit/feedback/notify';
import type { Item } from '@repo/code-link/check';
import type { Contract } from '@repo/code-link/contract';
import type { AgentTask } from '@repo/code-link/sync';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { startAgentTask } from '@/features/agent/application/agentTask';
import {
  analyzeLiveProject,
  linkPrefix,
} from '../application/analyzeLiveProject';
import type { ProjectLink } from '../application/projectLink';
import {
  applyDesignToCode,
  compareProject,
  followCode,
  keepCode,
  keepDesign,
  LinkedDesignMissingError,
  type FollowedCode,
} from '../application/projectChanges';
import { readContract } from '../application/savedLink';
import { connectToPage } from '../application/connectToPage';
import { isVariantOf, makeLive } from '../application/makeLive';
import {
  IDLE_LINK,
  useCodeLinkStore,
  type CodeLinkState,
} from './codeLinkStore';
import { currentOpenFile, type ProjectRun } from './openFile';
import type { CodeProjectTarget } from './useCodeLink';

/** The brief an agent gets for design changes no constant expresses. */
export function agentBrief(name: string, tasks: readonly AgentTask[]): string {
  return [
    `Change the code of the project "${name}" so the running app shows these design values. The design is the spec;`,
    'change only what is listed, keep every other value as it is, and keep values that the design binds to tokens on their tokens.',
    '',
    ...tasks.map(
      (t) =>
        `- ${t.node} ${t.attr}: ${t.from ?? '—'} → ${t.to ?? '—'}${t.literal ? ` (today decided by ${t.literal})` : ''}. ${t.why}`,
    ),
    '',
    'When you are done, say what you changed and where.',
  ].join('\n');
}

const sameAttribute = (
  a: { node: string; attr: string },
  b: { node: string; attr: string },
) => a.node === b.node && a.attr === b.attr;

/** The project's own copy of the contract: another session may have moved it on. */
async function savedContract(link: ProjectLink): Promise<Contract> {
  const contract = await readContract(link);
  if (!contract) throw new Error('Analyze the running project first.');
  return contract;
}

function linkedState({
  contract,
  changes,
}: FollowedCode): Partial<CodeLinkState> {
  return { contract, changes, live: changes.live };
}

function failed(error: unknown): Partial<CodeLinkState> {
  const message = error instanceof Error ? error.message : String(error);
  notify(message, { severity: 'error', durationMs: 10_000 });
  return {
    error: message,
    // nothing of a link to another file is offered here, so this one can connect
    ...(error instanceof LinkedDesignMissingError
      ? {
          contract: null,
          changes: null,
          live: null,
          agentTasks: [],
          keptDesign: [],
        }
      : {}),
  };
}

function notifyStale(stale: readonly string[]): void {
  if (stale.length)
    notify(
      `${stale.join(', ')} changed in the project meanwhile and was left as it is.`,
      { severity: 'warning' },
    );
}

function notifyOutdated(): void {
  notify(
    'The canvas or the code changed since this comparison, so nothing was written. The list shows how they compare now.',
    { severity: 'warning', durationMs: 10_000 },
  );
}

export interface ProjectChangesApi extends CodeLinkState {
  check(): Promise<void>;
  applyToCode(): Promise<void>;
  followCode(): Promise<void>;
  resolve(item: Item, keep: 'design' | 'code'): Promise<void>;
  /** calls off what is running for this project; what it already wrote stays */
  cancel(): void;
  askAgent(): Promise<void>;
  /**
   * design first: connect the project to a page of this file; `confirmReplace`
   * asks before the page replaces a design the project already keeps
   */
  connect(
    pageId: string,
    confirmReplace: () => Promise<boolean>,
  ): Promise<void>;
  /** hand what the project misses of the page to an agent */
  askAgentToBuild(): Promise<void>;
  /** whether a page of this file is a variant of the linked page */
  isVariant(pageId: string): boolean;
  /** turn a variant of the linked page into the code; the linked page follows */
  makeLive(pageId: string): Promise<void>;
}

/** The contract of one linked project, kept from the Code view. */
export function useProjectChanges(
  target: CodeProjectTarget,
): ProjectChangesApi {
  const key = `${target.workspaceId}/${target.projectId}`;
  const state = useCodeLinkStore((s) => s.links[key] ?? IDLE_LINK);
  const update = useCodeLinkStore((s) => s.update);
  const agents = useOptionalAgentSessionService();

  const run = async (
    work: NonNullable<CodeLinkState['work']>,
    body: (run: ProjectRun) => Promise<Partial<CodeLinkState>>,
  ) => {
    const file = currentOpenFile(target.workspaceId);
    if (!file || useCodeLinkStore.getState().links[key]?.work) return;
    const current = file.startRun(target.projectId);
    update(key, { work, error: null });
    let outcome: Partial<CodeLinkState>;
    try {
      outcome = await body(current);
    } catch (error) {
      outcome = current.signal.aborted ? {} : failed(error);
    }
    if (!file.signal.aborted) update(key, { ...outcome, work: null });
  };

  const check = () =>
    run('checking', async ({ doc, link: open }) => {
      const link = open();
      const saved = await readContract(link);
      if (!saved && doc.getPage(`${linkPrefix(target.projectId)}live`))
        throw new Error(
          'This file already contains a live page for this project. Connect that page to restore its live contract.',
        );
      const contract =
        saved ??
        (
          await analyzeLiveProject({
            doc,
            link,
            projectId: target.projectId,
            name: target.name,
          })
        ).contract;
      const changes = await compareProject(doc, link, contract);
      return { contract, changes, live: changes.live };
    });

  const keep = async (
    { doc, link: open }: ProjectRun,
    item: Item,
    side: 'design' | 'code',
  ): Promise<Partial<CodeLinkState>> => {
    const { keptDesign, agentTasks } =
      useCodeLinkStore.getState().links[key] ?? IDLE_LINK;
    const others = keptDesign.filter((i) => !sameAttribute(i, item));
    const link = open();
    const contract = await savedContract(link);
    if (side === 'code') {
      const followed = await keepCode(doc, link, contract, item);
      if (!followed.settled.length) notifyOutdated();
      return {
        ...linkedState(followed),
        keptDesign: others,
        agentTasks: agentTasks.filter((t) => !sameAttribute(t, item)),
      };
    }
    const decided = [...others, item];
    const outcome = await keepDesign(doc, link, contract, decided);
    const { plan, settled, stale } = outcome;
    notifyStale(stale);
    if (!settled.some((i) => sameAttribute(i, item))) notifyOutdated();
    else if (plan.agent.some((t) => sameAttribute(t, item)))
      notify(
        plan.conflicts.length
          ? 'The code is unchanged: the same constant decides other conflicts. Keep the design there too, or ask an agent to make this change.'
          : 'The code is unchanged: no single constant can make this change. Ask an agent to make it.',
        { severity: 'warning', durationMs: 10_000 },
      );
    return {
      ...linkedState(outcome),
      keptDesign: settled.filter((i) =>
        plan.agent.some((t) => sameAttribute(t, i)),
      ),
      agentTasks: [
        ...agentTasks.filter((t) => !decided.some((i) => sameAttribute(i, t))),
        ...plan.agent,
      ],
    };
  };

  return {
    ...state,
    check,
    cancel: () =>
      currentOpenFile(target.workspaceId)?.cancelRun(target.projectId),
    applyToCode: () =>
      run('applying', async ({ doc, link: open }) => {
        const link = open();
        const outcome = await applyDesignToCode(
          doc,
          link,
          await savedContract(link),
        );
        const { plan, stale } = outcome;
        notifyStale(stale);
        if (plan.conflicts.length)
          notify(
            `${plan.conflicts.length} conflict${plan.conflicts.length === 1 ? ' was' : 's were'} left as ${plan.conflicts.length === 1 ? 'it is' : 'they are'}. Settle each one with Keep design or Keep code.`,
            { severity: 'warning', durationMs: 10_000 },
          );
        return { ...linkedState(outcome), agentTasks: plan.agent };
      }),
    followCode: () =>
      run('following', async ({ doc, link: open }) => {
        const link = open();
        return linkedState(
          await followCode(doc, link, await savedContract(link)),
        );
      }),
    resolve: (item, side) =>
      run(side === 'design' ? 'applying' : 'following', (current) =>
        keep(current, item, side),
      ),
    connect: (pageId, confirmReplace) =>
      run('connecting', async ({ doc, link }) => {
        const outcome = await connectToPage({
          doc,
          pageId,
          projectId: target.projectId,
          projectName: target.name,
          link: link(),
          confirmReplace,
        });
        if (outcome.kind === 'declined') {
          notify(
            `${target.name} keeps its own design and was not connected to this page.`,
            { severity: 'info' },
          );
          return {};
        }
        if (outcome.kind === 'missing')
          return {
            missing: { pageId, match: outcome.match, brief: outcome.brief },
          };
        notify(
          `${target.name} is connected to this page: ${outcome.match.matched} layers, ${outcome.contract.bindings.length} values tied to the code.`,
          { severity: 'info' },
        );
        return {
          missing: null,
          contract: outcome.contract,
          live: outcome.live,
          changes: null,
          phase: 'linked',
        };
      }),
    askAgentToBuild: () =>
      run('asking', async () => {
        const missing = useCodeLinkStore.getState().links[key]?.missing;
        if (!missing) throw new Error('Connect the project to a page first.');
        if (!agents) throw new Error('No agent is available here.');
        const started = await startAgentTask(agents, {
          documentId: target.workspaceId,
          pageId: missing.pageId,
          selectedIds: [],
          text: missing.brief,
        });
        if (started.kind === 'failed') throw new Error(started.message);
        notify('An agent is writing the code. Connect again when it is done.', {
          severity: 'info',
        });
        return {};
      }),
    isVariant: (pageId) => {
      const doc = getCurrentDoc();
      const linked = state.contract?.link?.pageId;
      return (
        !!doc &&
        !!linked &&
        doc.id === target.workspaceId &&
        isVariantOf(doc, linked, pageId)
      );
    },
    makeLive: (pageId) =>
      run('making-live', async ({ doc, link: open }) => {
        const link = open();
        const outcome = await makeLive(
          doc,
          link,
          await savedContract(link),
          pageId,
        );
        const { changes, contract, plan, stale } = outcome;
        if (!changes)
          throw new Error(
            'The code changed the same values meanwhile, so nothing was written. Compare with code and settle the conflicts first.',
          );
        notifyStale(stale);
        notify(
          `The code now shows this page: ${plan.edits.length} value${plan.edits.length === 1 ? '' : 's'} written. The linked page follows it.`,
          { severity: 'info' },
        );
        return {
          ...linkedState({ contract, changes }),
          agentTasks: plan.agent,
        };
      }),
    askAgent: () =>
      run('asking', async () => {
        const tasks = useCodeLinkStore.getState().links[key]?.agentTasks ?? [];
        if (!agents) throw new Error('No agent is available here.');
        const pageId =
          useCodeLinkStore.getState().links[key]?.contract?.link?.pageId ?? '';
        const started = await startAgentTask(agents, {
          documentId: target.workspaceId,
          pageId,
          selectedIds: [],
          text: agentBrief(target.name, tasks),
        });
        if (started.kind === 'failed') throw new Error(started.message);
        notify(
          'An agent is changing the code. Check the project again when it is done.',
          { severity: 'info' },
        );
        return { agentTasks: [] };
      }),
  };
}
