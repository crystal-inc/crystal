import { notify } from '@repo/ui-kit/feedback/notify';
import type { NotCarried } from '@repo/code-link/check';
import type { LiteralEdit } from '@repo/code-link/sync';
import type { RefusedEdit } from '@repo/code-link/verify';
import { startAgentTask } from '@/features/agent/application/agentTask';
import type { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { applyDesignToCode } from '../application/applyDesignToCode';
import { codeBrief } from '../application/codeInstructions';
import {
  decide,
  keyOf,
  standing,
  taskKey,
  type Conflict,
} from '../application/decisions';
import { keepDesign } from '../application/keepDesign';
import { makeLive } from '../application/makeLive';
import type { CodeLinkState } from './codeLinkStore';
import {
  linkedState,
  notifyOutdated,
  savedContract,
  workNow,
} from './linkedState';
import type { ProjectRun } from './openFile';
import type { CodeProjectTarget } from './useCodeLink';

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

/** What changes the code of a project, by Crystal or by an agent it starts. */
export interface CodeWriter {
  applyToCode(): Promise<void>;
  /** settles a conflict of the list for the design, on a layer or on a token */
  keepDesign(on: Conflict): Promise<void>;
  /** turn a variant of the linked page into the code; the linked page follows */
  makeLive(pageId: string): Promise<void>;
  askAgent(): Promise<void>;
  /** hand what the project misses of the page to an agent */
  askAgentToBuild(): Promise<void>;
}

/** Made only where Crystal may change the code (`WRITES_CODE`). */
export function createCodeWriter({
  target,
  agents,
  run,
  stored,
  nameOf,
}: {
  readonly target: CodeProjectTarget;
  readonly agents: ReturnType<typeof useOptionalAgentSessionService>;
  /** one run of the project at a time, as the Code view shows it */
  readonly run: (
    work: NonNullable<CodeLinkState['work']>,
    body: (run: ProjectRun) => Promise<Partial<CodeLinkState>>,
  ) => Promise<void>;
  readonly stored: () => CodeLinkState;
  readonly nameOf: (node: string) => string;
}): CodeWriter {
  return {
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
    keepDesign: (on) =>
      run('applying', async ({ doc, link: open }) => {
        const { changes, decisions } = stored();
        if (!changes) return {};
        const link = open();
        const contract = await savedContract(link);
        const decided = decide(
          contract,
          changes.report,
          decisions,
          on,
          'design',
        );
        const isAbout = (x: Parameters<typeof keyOf>[0]) =>
          keyOf(x) === keyOf(on);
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
      }),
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
        const { contract, variantId } = stored();
        const { agent: tasks } = workNow(doc, stored());
        if (!agents) throw new Error('No agent is available here.');
        if (!tasks.length) {
          notify(
            'The canvas changed since this list was made, and nothing on it is left for an agent.',
            { severity: 'info' },
          );
          return { agentTasks: [], variantId: null };
        }
        const started = await startAgentTask(agents, {
          documentId: target.workspaceId,
          pageId: variantId ?? contract?.link?.pageId ?? '',
          selectedIds: [],
          text: codeBrief(target.name, { edits: [], agent: tasks }, nameOf),
        });
        if (started.kind === 'failed') throw new Error(started.message);
        notify(
          'An agent is changing the code. Check the project again when it is done.',
          { severity: 'info' },
        );
        return { agentTasks: [], variantId: null };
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
          text: `${missing.brief}\n\nIt is a code project of this file: reach it through the code project tool.`,
        });
        if (started.kind === 'failed') throw new Error(started.message);
        notify('An agent is writing the code. Connect again when it is done.', {
          severity: 'info',
        });
        return {};
      }),
  };
}
