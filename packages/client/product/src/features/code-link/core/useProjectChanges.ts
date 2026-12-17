import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { Item, Report } from '@repo/code-link/check';
import type { AgentTask } from '@repo/code-link/sync';
import { getClientHost } from '@/platform';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { startAgentTask } from '@/features/agent/application/agentTask';
import {
  analyzeLiveProject,
  linkPrefix,
} from '../application/analyzeLiveProject';
import { createProjectLink } from '../application/projectLink';
import {
  applyDesignToCode,
  compareProject,
  followCode,
  readContract,
} from '../application/projectChanges';
import { connectToPage } from '../application/connectToPage';
import { isVariantOf, makeLive } from '../application/makeLive';
import {
  IDLE_LINK,
  useCodeLinkStore,
  type CodeLinkState,
} from './codeLinkStore';
import type { CodeProjectTarget } from './useCodeLink';

/** A conflict settled for one side: the other side's move is dropped. */
function settled(report: Report, item: Item, keep: 'design' | 'code'): Report {
  const only: Item = {
    ...item,
    verdict: keep === 'design' ? 'design-ahead' : 'code-ahead',
  };
  return { ...report, items: [only], tokens: [], violations: [only] };
}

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

export interface ProjectChangesApi extends CodeLinkState {
  check(): Promise<void>;
  applyToCode(): Promise<void>;
  followCode(): Promise<void>;
  resolve(item: Item, keep: 'design' | 'code'): Promise<void>;
  askAgent(): Promise<void>;
  /** design first: connect the project to a page of this file */
  connect(pageId: string): Promise<void>;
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

  const context = useCallback(async () => {
    const doc = getCurrentDoc();
    if (!doc || doc.id !== target.workspaceId)
      throw new Error('Open the project’s file first.');
    const host = getClientHost();
    const link = createProjectLink(
      { workspaceId: target.workspaceId, projectId: target.projectId },
      host.localAi?.codeProject?.bind(host.localAi),
      host.browser,
    );
    const contract =
      useCodeLinkStore.getState().links[key]?.contract ??
      (await readContract(link));
    return { doc, link, contract };
  }, [key, target.projectId, target.workspaceId]);

  const linkedContext = useCallback(async () => {
    const { doc, link, contract } = await context();
    if (!contract) throw new Error('Analyze the running project first.');
    return { doc, link, contract };
  }, [context]);

  const run = useCallback(
    async (
      work: NonNullable<CodeLinkState['work']>,
      body: () => Promise<Partial<CodeLinkState>>,
    ) => {
      if (useCodeLinkStore.getState().links[key]?.work) return;
      update(key, { work, error: null });
      try {
        update(key, { ...(await body()), work: null });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        update(key, { work: null, error: message });
        notify(message, { severity: 'error', durationMs: 10_000 });
      }
    },
    [key, update],
  );

  const check = useCallback(
    () =>
      run('checking', async () => {
        const current = await context();
        const { doc, link } = current;
        if (
          !current.contract &&
          doc.getPage(`${linkPrefix(target.projectId)}live`)
        ) {
          throw new Error(
            'This file already contains a live page for this project. Connect that page to restore its live contract.',
          );
        }
        const contract =
          current.contract ??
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
      }),
    [context, run, target.name, target.projectId],
  );

  const applyWith = useCallback(
    async (report: Report) => {
      const { doc, link, contract } = await linkedContext();
      const changes = useCodeLinkStore.getState().links[key]?.changes;
      if (!changes) throw new Error('Check the project first.');
      const outcome = await applyDesignToCode(doc, link, contract, {
        ...changes,
        report,
      });
      if (outcome.stale.length)
        notify(
          `${outcome.stale.join(', ')} changed in the project meanwhile and was left as it is.`,
          { severity: 'warning' },
        );
      const after = await compareProject(doc, link, outcome.contract);
      return {
        contract: outcome.contract,
        changes: after,
        agentTasks: outcome.plan.agent,
        live: after.live,
      };
    },
    [linkedContext, key],
  );

  const followWith = useCallback(
    async (report: Report) => {
      const { doc, link, contract } = await linkedContext();
      const changes = useCodeLinkStore.getState().links[key]?.changes;
      if (!changes) throw new Error('Check the project first.');
      const next = await followCode(doc, link, contract, {
        ...changes,
        report,
      });
      const after = await compareProject(doc, link, next);
      return { contract: next, changes: after, live: after.live };
    },
    [linkedContext, key],
  );

  return {
    ...state,
    check,
    applyToCode: () =>
      run('applying', async () =>
        applyWith(useCodeLinkStore.getState().links[key]!.changes!.report),
      ),
    followCode: () =>
      run('following', async () =>
        followWith(useCodeLinkStore.getState().links[key]!.changes!.report),
      ),
    resolve: (item, keep) =>
      run(keep === 'design' ? 'applying' : 'following', async () => {
        const report = useCodeLinkStore.getState().links[key]!.changes!.report;
        return keep === 'design'
          ? applyWith(settled(report, item, 'design'))
          : followWith(settled(report, item, 'code'));
      }),
    connect: (pageId) =>
      run('connecting', async () => {
        const doc = getCurrentDoc();
        if (!doc || doc.id !== target.workspaceId)
          throw new Error('Open the project’s file first.');
        const host = getClientHost();
        const link = createProjectLink(
          { workspaceId: target.workspaceId, projectId: target.projectId },
          host.localAi?.codeProject?.bind(host.localAi),
          host.browser,
        );
        const outcome = await connectToPage({
          doc,
          pageId,
          projectId: target.projectId,
          projectName: target.name,
          link,
        });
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
      run('making-live', async () => {
        const { doc, link, contract } = await linkedContext();
        const outcome = await makeLive(doc, link, contract, pageId);
        if (outcome.plan.conflicts.length)
          throw new Error(
            'The code changed the same values meanwhile. Compare with code and settle the conflicts first.',
          );
        if (outcome.stale.length)
          notify(
            `${outcome.stale.join(', ')} changed in the project meanwhile and was left as it is.`,
            { severity: 'warning' },
          );
        notify(
          `The code now shows this page: ${outcome.plan.edits.length} value${outcome.plan.edits.length === 1 ? '' : 's'} written. The linked page follows it.`,
          { severity: 'info' },
        );
        const after = await compareProject(doc, link, outcome.contract);
        return {
          contract: outcome.contract,
          changes: after,
          live: after.live,
          agentTasks: outcome.plan.agent,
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
