import { notify } from '@repo/ui-kit/feedback/notify';
import type { NotCarried } from '@repo/code-link/check';
import type { Contract } from '@repo/code-link/contract';
import type { AgentTask, LiteralEdit } from '@repo/code-link/sync';
import type { RefusedEdit } from '@repo/code-link/verify';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { startAgentTask } from '@/features/agent/application/agentTask';
import {
  analyzeLiveProject,
  linkPrefix,
} from '../application/analyzeLiveProject';
import {
  agentTasks,
  decide,
  keyOf,
  standing,
  taskKey,
  type Conflict,
  type Decision,
  type Side,
} from '../application/decisions';
import type { ProjectLink } from '../application/projectLink';
import { applyDesignToCode } from '../application/applyDesignToCode';
import {
  checkedAgain,
  compareProject,
  LinkedDesignMissingError,
} from '../application/compareProject';
import { followCode, type FollowedChanges } from '../application/followCode';
import { keepCode } from '../application/keepCode';
import { keepDesign } from '../application/keepDesign';
import type { FollowedCode } from '../application/writeCode';
import { readContract } from '../application/savedLink';
import { layerName } from '../application/layerName';
import { connectToPage } from '../application/connectToPage';
import {
  isVariantOf,
  makeLive,
  variantContract,
} from '../application/makeLive';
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
        `- ${t.token ? `token ${t.token}, shown by ${t.node} ${t.attr}` : `${t.node} ${t.attr}`}: ${t.from ?? '—'} → ${t.to ?? '—'}${t.literal ? ` (today decided by ${t.literal})` : ''}. ${t.why}`,
    ),
    '',
    'When you are done, say what you changed and where.',
  ].join('\n');
}

/** The project's own copy of the contract: another session may have moved it on. */
async function savedContract(link: ProjectLink): Promise<Contract> {
  const contract = await readContract(link);
  if (!contract) throw new Error('Analyze the running project first.');
  return contract;
}

/** What a comparison shows, with the decisions and the agent's work that still follow from it. */
function linkedState(
  { contract, changes }: FollowedCode,
  decisions: readonly Decision[],
  planned: readonly AgentTask[] = [],
): Partial<CodeLinkState> {
  return {
    contract,
    changes,
    live: changes.live,
    decisions: standing(changes.report, decisions),
    agentTasks: agentTasks(contract, changes, decisions, planned),
    notCarried: changes.report.notCarried,
    variantId: null,
  };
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
          notCarried: [],
          decisions: [],
          variantId: null,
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

function notifyRefused(refused: readonly RefusedEdit[]): void {
  if (refused.length)
    notify(
      `${refused.length} change${refused.length === 1 ? ' was' : 's were'} not written, because a private copy of the project showed something else: ${refused[0]!.why}.`,
      { severity: 'warning', durationMs: 10_000 },
    );
}

/** The run ended after it had changed the code, so nobody has compared the two since. */
function notifyWritten(files: readonly string[]): void {
  notify(
    `${files.join(', ')} had already been changed in the project when this ended. Compare with the running project to see how the canvas and the code differ now.`,
    { severity: 'warning', durationMs: 10_000 },
  );
}

/** The first three of `all`, and how many there are more. */
const listed = (all: readonly string[], separator: string): string =>
  all.length > 3
    ? `${all.slice(0, 3).join(separator)} and ${all.length - 3} more`
    : all.join(separator);

/** Where else the written constants are used, which nobody saw on the page. */
function notifyAlsoUsed(written: readonly LiteralEdit[]): void {
  const used = written.flatMap(({ file, line, from, to, alsoUsedBy }) =>
    alsoUsedBy?.length
      ? [`${from} → ${to} (${file}, line ${line}): ${alsoUsedBy.join(', ')}`]
      : [],
  );
  if (used.length)
    notify(
      `The code got values that are also used where this page does not show them. ${listed(used, '; ')}. Look at those places too.`,
      { severity: 'info', durationMs: 20_000, dismissible: true },
    );
}

/**
 * What the code got of a variant: `written` values, with something of it `left`
 * or not, and the changes of it that nothing compares.
 */
function notifyMadeLive(
  written: number,
  left: boolean,
  notCarried: readonly NotCarried[],
): void {
  const values = `${written} value${written === 1 ? '' : 's'}`;
  if (!left && !notCarried.length) {
    notify(
      written
        ? `The code now shows this page: ${values} written. The linked page follows it.`
        : 'The code already shows this page, so nothing was written.',
      { severity: 'info' },
    );
    return;
  }
  const missing = notCarried.map(({ name, what }) => `${name} (${what})`);
  notify(
    [
      written
        ? `The code got ${values} of this page, but does not show all of it. The linked page follows it.`
        : 'The code does not show this page: none of its values were written.',
      ...(missing.length
        ? [`Not carried to the code: ${listed(missing, ', ')}.`]
        : []),
    ].join(' '),
    { severity: 'warning', durationMs: 10_000 },
  );
}

function notifyUnplaced({ gone, unstated }: FollowedChanges['unplaced']): void {
  const why = [
    gone
      ? `${gone} change${gone === 1 ? ' of the code has' : 's of the code have'} no place on the canvas: a layer was deleted, detached or shows another component.`
      : null,
    unstated
      ? `${unstated} change${unstated === 1 ? ' of the code is a value' : 's of the code are values'} the canvas does not set, such as the size of a layer inside a component.`
      : null,
  ].filter((reason) => reason !== null);
  if (why.length)
    notify(
      `${why.join(' ')} Nothing was written there. The list still shows what differs.`,
      {
        severity: 'info',
        durationMs: 10_000,
      },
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
  /** settles a conflict of the list, on a layer or on a token */
  resolve(on: Conflict, keep: Side): Promise<void>;
  /** what the design calls a layer of the list */
  nameOf(node: string): string;
  /** the side kept on a conflict that still waits for others, if one was */
  keptOn(on: Conflict): Side | null;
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

  const stored = () => useCodeLinkStore.getState().links[key] ?? IDLE_LINK;

  const run = async (
    work: NonNullable<CodeLinkState['work']>,
    body: (run: ProjectRun) => Promise<Partial<CodeLinkState>>,
  ) => {
    const file = currentOpenFile(target.workspaceId);
    if (!file || stored().work) return;
    const current = file.startRun(target.projectId);
    update(key, { work, error: null });
    let outcome: Partial<CodeLinkState>;
    try {
      outcome = await body(current);
    } catch (error) {
      outcome = current.signal.aborted ? {} : failed(error);
      if (current.written.length) {
        notifyWritten(current.written);
        // what was compared is no longer what the code says
        outcome = {
          ...outcome,
          changes: null,
          agentTasks: [],
          notCarried: [],
          variantId: null,
        };
      }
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
      return linkedState({ contract, changes }, stored().decisions);
    });

  const keep = async (
    { doc, link: open }: ProjectRun,
    on: Conflict,
    side: Side,
  ): Promise<Partial<CodeLinkState>> => {
    const { changes, decisions } = stored();
    if (!changes) return {};
    const link = open();
    const contract = await savedContract(link);
    const decided = decide(contract, changes.report, decisions, on, side);
    const isAbout = (x: Parameters<typeof keyOf>[0]) => keyOf(x) === keyOf(on);
    if (side === 'code') {
      const outcome = await keepCode(doc, link, contract, decided);
      if (!outcome.settled.some((d) => isAbout(d.on))) notifyOutdated();
      else if (outcome.held.some(isAbout))
        notify(
          'The canvas is unchanged: other layers there share this value, through a component or a token, and would change too. Keep the code for them as well, or change this layer on the canvas.',
          { severity: 'warning', durationMs: 10_000 },
        );
      return linkedState(outcome, decided);
    }
    const outcome = await keepDesign(doc, link, contract, decided);
    const { plan, refused, settled, stale } = outcome;
    notifyStale(stale);
    notifyRefused(refused);
    notifyAlsoUsed(plan.edits);
    const isTask = plan.agent.some((t) => taskKey(t) === keyOf(on));
    const waits = standing(outcome.changes.report, decided).some((d) =>
      isAbout(d.on),
    );
    if (!settled.some((d) => isAbout(d.on))) notifyOutdated();
    else if (!refused.length && !stale.length && (isTask || waits))
      notify(
        plan.conflicts.length
          ? `The code is unchanged: the same constant decides other conflicts. Keep the design there too${isTask ? ', or ask an agent to make this change' : ''}.`
          : 'The code is unchanged: no single constant can make this change. Ask an agent to make it.',
        { severity: 'warning', durationMs: 10_000 },
      );
    return linkedState(outcome, decided, plan.agent);
  };

  return {
    ...state,
    check,
    cancel: () =>
      currentOpenFile(target.workspaceId)?.cancelRun(target.projectId),
    applyToCode: () =>
      run('applying', async ({ doc, link: open }) => {
        const link = open();
        const { decisions } = stored();
        const outcome = await applyDesignToCode(
          doc,
          link,
          await savedContract(link),
          decisions,
        );
        const { plan, refused, stale } = outcome;
        notifyStale(stale);
        notifyRefused(refused);
        notifyAlsoUsed(plan.edits);
        if (plan.conflicts.length)
          notify(
            `${plan.conflicts.length} conflict${plan.conflicts.length === 1 ? ' was' : 's were'} left as ${plan.conflicts.length === 1 ? 'it is' : 'they are'}. Settle each one with Keep design or Keep code.`,
            { severity: 'warning', durationMs: 10_000 },
          );
        return linkedState(outcome, decisions, plan.agent);
      }),
    followCode: () =>
      run('following', async ({ doc, link: open }) => {
        const link = open();
        const outcome = await followCode(doc, link, await savedContract(link));
        notifyUnplaced(outcome.unplaced);
        return linkedState(outcome, stored().decisions);
      }),
    resolve: (on, side) =>
      run(side === 'design' ? 'applying' : 'following', (current) =>
        keep(current, on, side),
      ),
    nameOf: (node) => {
      const doc = getCurrentDoc();
      const { contract, variantId } = state;
      if (!contract || doc?.id !== target.workspaceId) return node;
      const made = variantId ? doc.getPage(variantId)?.sceneGraph : undefined;
      return made?.getNode(node)?.name ?? layerName(doc, contract, node);
    },
    keptOn: (on) =>
      state.decisions.find((d) => keyOf(d.on) === keyOf(on))?.keep ?? null,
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
        const { missing } = stored();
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
        const { changes, contract, plan, refused, stale, notCarried } = outcome;
        if (!changes)
          throw new Error(
            'The code changed the same values meanwhile, so nothing was written. Compare with code and settle the conflicts first.',
          );
        notifyStale(stale);
        notifyRefused(refused);
        notifyAlsoUsed(plan.edits);
        notifyMadeLive(
          plan.edits.length,
          stale.length > 0 || plan.agent.length > 0,
          notCarried,
        );
        return {
          ...linkedState({ contract, changes }, stored().decisions),
          agentTasks: plan.agent,
          notCarried,
          variantId: pageId,
        };
      }),
    askAgent: () =>
      run('asking', async ({ doc }) => {
        const { contract, changes, decisions, variantId, ...state } = stored();
        if (!contract || !changes)
          throw new Error('Compare with the running project first.');
        if (!agents) throw new Error('No agent is available here.');
        // the brief says what the canvas shows now, not when the list was made
        const compared = (held: Contract) =>
          agentTasks(
            held,
            checkedAgain(doc, held, changes),
            decisions,
            state.agentTasks,
          );
        const tasks = variantId
          ? compared(variantContract(doc, contract, variantId))
          : compared(contract);
        if (!tasks.length) {
          notify(
            'The canvas changed since this list was made, and nothing on it is left for an agent.',
            { severity: 'info' },
          );
          return { agentTasks: [], variantId: null };
        }
        const started = await startAgentTask(agents, {
          documentId: target.workspaceId,
          pageId: variantId ?? contract.link?.pageId ?? '',
          selectedIds: [],
          text: agentBrief(target.name, tasks),
        });
        if (started.kind === 'failed') throw new Error(started.message);
        notify(
          'An agent is changing the code. Check the project again when it is done.',
          { severity: 'info' },
        );
        return { agentTasks: [], variantId: null };
      }),
  };
}
