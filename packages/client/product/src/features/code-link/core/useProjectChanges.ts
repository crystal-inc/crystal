import { notify } from '@repo/ui-kit/feedback/notify';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getClientHost } from '@/platform';
import { copyTextWhenReady } from '@/shared/dom/copyTextWhenReady';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { agree } from '../application/agree';
import {
  analyzeLiveProject,
  linkPrefix,
} from '../application/analyzeLiveProject';
import { codeBrief } from '../application/codeInstructions';
import { WRITES_CODE } from '../application/codeWriting';
import {
  compareProject,
  LinkedDesignMissingError,
} from '../application/compareProject';
import { connectToPage } from '../application/connectToPage';
import {
  decide,
  keyOf,
  type Conflict,
  type Side,
} from '../application/decisions';
import { followCode, type FollowedChanges } from '../application/followCode';
import { keepCode } from '../application/keepCode';
import { layerName } from '../application/layerName';
import {
  isSameProgram,
  readProjectSources,
} from '../application/projectSources';
import { isVariantOf } from '../application/makeLive';
import { readContract } from '../application/savedLink';
import {
  IDLE_LINK,
  useCodeLinkStore,
  type CodeLinkState,
} from './codeLinkStore';
import { createCodeWriter, type CodeWriter } from './codeWriter';
import {
  linkedState,
  notifyOutdated,
  savedContract,
  workNow,
} from './linkedState';
import { currentOpenFile, type ProjectRun } from './openFile';
import type { CodeProjectTarget } from './useCodeLink';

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
          instructions: new Map(),
          agentTasks: [],
          notCarried: [],
          decisions: [],
          variantId: null,
        }
      : {}),
  };
}

/** The run ended after it had changed the code, so nobody has compared the two since. */
function notifyWritten(files: readonly string[]): void {
  notify(
    `${files.join(', ')} had already been changed in the project when this ended. Compare with the running project to see how the canvas and the code differ now.`,
    { severity: 'warning', durationMs: 10_000 },
  );
}

/** The code moved on, so the lines of a comparison may be others now. */
class CodeChangedError extends Error {}

async function copyBrief(
  brief: Promise<string>,
  copied: string,
): Promise<void> {
  try {
    await copyTextWhenReady(brief);
    notify(copied);
  } catch (error) {
    if (error instanceof CodeChangedError)
      notify(
        'The code changed since this comparison, so nothing was copied. Compare again first.',
        { severity: 'warning', durationMs: 10_000 },
      );
    else notify('Could not copy the brief', { severity: 'error' });
  }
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
      `${why.join(' ')} Nothing was written there. Change the canvas where it should show them (a size inside a component: in the component), then connect the page again.`,
      {
        severity: 'info',
        durationMs: 10_000,
      },
    );
}

export interface ProjectChangesApi extends CodeLinkState {
  /** what changes the code of the project; null where Crystal only reads it */
  readonly writer: CodeWriter | null;
  check(): Promise<void>;
  followCode(): Promise<void>;
  /** settles a conflict of the list for the code, on a layer or on a token */
  keepCode(on: Conflict): Promise<void>;
  /** copies what to change in the code, for a person or an agent of their own */
  copyWork(): Promise<void>;
  /** what the design calls a layer of the list */
  nameOf(node: string): string;
  /** the side kept on a conflict that still waits for others, if one was */
  keptOn(on: Conflict): Side | null;
  /** calls off what is running for this project; what it already wrote stays */
  cancel(): void;
  /**
   * design first: connect the project to a page of this file; `confirmReplace`
   * asks before the page replaces a design the project already keeps
   */
  connect(
    pageId: string,
    confirmReplace: () => Promise<boolean>,
  ): Promise<void>;
  /** copies what the project misses of the page it connects to */
  copyMissing(): Promise<void>;
  /** whether a page of this file is a variant of the linked page */
  isVariant(pageId: string): boolean;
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
          instructions: new Map(),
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
      const { items, tokens } = changes.report;
      // what a person changed on both sides is agreed on now, or the next
      // change of either would read as made by both
      const agreed = [...items, ...tokens].some((x) => x.verdict === 'agreed');
      return linkedState(
        agreed
          ? await agree(doc, link, contract, changes, changes.sources)
          : { contract, changes },
        stored().decisions,
      );
    });

  const codeNow = async (signal: AbortSignal) => {
    const { localAi } = getClientHost();
    const { sources } = await readProjectSources(
      target,
      localAi?.codeProject?.bind(localAi),
      signal,
    );
    return sources;
  };

  const nameOf = (node: string) => {
    const doc = getCurrentDoc();
    const { contract, variantId } = state;
    if (!contract || doc?.id !== target.workspaceId) return node;
    const made = variantId ? doc.getPage(variantId)?.sceneGraph : undefined;
    return made?.getNode(node)?.name ?? layerName(doc, contract, node);
  };

  return {
    ...state,
    writer: WRITES_CODE
      ? createCodeWriter({ target, agents, run, stored, nameOf })
      : null,
    check,
    cancel: () =>
      currentOpenFile(target.workspaceId)?.cancelRun(target.projectId),
    followCode: () =>
      run('following', async ({ doc, link: open }) => {
        const link = open();
        const outcome = await followCode(doc, link, await savedContract(link));
        notifyUnplaced(outcome.unplaced);
        return linkedState(outcome, stored().decisions);
      }),
    keepCode: (on) =>
      run('following', async ({ doc, link: open }) => {
        const { changes, decisions } = stored();
        if (!changes) return {};
        const link = open();
        const contract = await savedContract(link);
        const decided = decide(contract, changes.report, decisions, on, 'code');
        const isAbout = (x: Conflict) => keyOf(x) === keyOf(on);
        const outcome = await keepCode(doc, link, contract, decided);
        if (!outcome.settled.some((d) => isAbout(d.on))) notifyOutdated();
        else if (outcome.held.some(isAbout))
          notify(
            'The canvas is unchanged: other layers there share this value, through a component or a token, and would change too. Keep the code for them as well, or change this layer on the canvas.',
            { severity: 'warning', durationMs: 10_000 },
          );
        return linkedState(outcome, decided);
      }),
    copyWork: async () => {
      const file = currentOpenFile(target.workspaceId);
      const compared = stored().changes;
      if (!file || !compared) return;
      const { edits, agent, conflicts } = workNow(file.doc, stored());
      const left = conflicts
        ? ` ${conflicts} conflict${conflicts === 1 ? ' is' : 's are'} not among them.`
        : '';
      const count = edits.length + agent.length;
      if (!count) notify(`The canvas has no change for the code now.${left}`);
      else
        await copyBrief(
          codeNow(file.signal).then((sources) => {
            if (!isSameProgram(compared.sources, sources))
              throw new CodeChangedError();
            return codeBrief(target.name, { edits, agent }, nameOf);
          }),
          `${count} change${count === 1 ? '' : 's'} for the code copied.${left}`,
        );
    },
    copyMissing: async () => {
      const { missing } = stored();
      if (missing)
        await copyBrief(Promise.resolve(missing.brief), 'Brief copied');
    },
    nameOf,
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
  };
}
