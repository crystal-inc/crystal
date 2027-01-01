import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import * as platform from '@/platform';
import { createProductServices } from '@/createProductServices';
import type { ProductServices } from '@/composition';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import '../../../_setup/clientHost';
import { localLibraryFixture } from '../../workspace-runtime/_library';
import { helperProcess } from './_helperProcess';

const MODEL: AgentSessionModelOption = {
  id: 'device:claude-code:sonnet',
  displayName: 'Claude Code',
  executionLocation: 'device',
  availability: 'available',
  vision: false,
};

const cleanup: (() => unknown)[] = [];
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(async () => {
  setCurrentDoc(null);
  for (const step of cleanup.splice(0).reverse()) await step();
  vi.restoreAllMocks();
});

/** Crystal on a Mac: one account, its library and the helper beside it. */
function crystal(
  library = localLibraryFixture(),
  helper = helperProcess({ startMs: 1 }),
) {
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    localAgent: helper.host,
  } as unknown as platform.ClientHost);
  const services: ProductServices = createProductServices({
    context: {
      kind: 'local-library',
      accountId: library.ref.origin.accountId,
      libraryId: library.ref.origin.libraryId,
    },
    localLibraryHost: library.host,
  });
  let quit: Promise<void> | undefined;
  const dispose = () => (quit ??= Promise.resolve(services.dispose?.()));
  cleanup.push(dispose);
  /** The editor showing the file, until it is left. */
  const show = async () => {
    const opened = await services.documents!.open(
      library.ref,
      new AbortController().signal,
    );
    const view = new AbortController();
    localAgentDocuments.retainEditor(opened.doc, view.signal);
    setCurrentDoc(opened.doc);
    let left: Promise<void> | undefined;
    const leave = () =>
      (left ??= (() => {
        setCurrentDoc(null);
        view.abort();
        return opened.close();
      })());
    cleanup.push(leave);
    return { doc: opened.doc, leave };
  };
  const agent = services.agent!;
  const send = async (documentId: string, sessionId?: string) => {
    const chat =
      sessionId ??
      (await agent.createSession({ documentId, model: MODEL })).sessionId;
    const { turnId } = await agent.sendMessage({
      documentId,
      sessionId: chat,
      text: 'Make a pricing card',
      editorContext: { pageId: null, selectedIds: [] },
    });
    return { sessionId: chat, turnId };
  };
  return { library, helper, services, agent, show, send, dispose };
}
/** The agent's own root, so the document stays one Crystal can open. */
const drawCard = (doc: Y.Doc) =>
  void doc.getMap('designAgentCommits').set('card', true);
const fileOf = ({ ref }: ReturnType<typeof localLibraryFixture>) => ({
  documentId: ref.workspaceId,
  libraryId: ref.origin.libraryId,
});
/** From now on files close as they do while Crystal quits. */
const appCloses = (helper: ReturnType<typeof helperProcess>) => {
  helper.before = (frame) => {
    if (frame.kind === 'document-close') frame.preserveTurns = true;
  };
};
const closes = (helper: ReturnType<typeof helperProcess>) =>
  helper.frames.filter((frame) => frame.startsWith('document-close')).length;

it('a turn finishes after its file is left, and its changes are in the file', async () => {
  const { helper, agent, library, show, send } = crystal();
  const file = await show();
  const { turnId } = await send(file.doc.id);

  await file.leave();
  helper.finishTurn(turnId, drawCard);

  expect(helper.turn(turnId)).toEqual({ turnId, status: 'completed' });
  // Nobody needs the file any more: only now is it given back.
  await vi.waitFor(() => expect(closes(helper)).toBe(1), { timeout: 5_000 });
  const status = () => agent.work!.statuses.getSnapshot()(fileOf(library));
  expect(status()).toBe('done');
  const again = await show();
  await vi.waitFor(() => expect(status()).toBeUndefined());
  expect(again.doc.ydoc.getMap('designAgentCommits').get('card')).toBe(true);
});

it('a file left before the helper answered the message keeps working', async () => {
  const { helper, show, send } = crystal();
  const file = await show();
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  helper.beforeRpc = (procedure) =>
    procedure === 'sendMessage' ? answered : undefined;
  const sent = send(file.doc.id);
  await vi.waitFor(() => expect(helper.calls).toContain('sendMessage'));

  await file.leave();
  answer();
  const { turnId } = await sent;
  helper.finishTurn(turnId, drawCard);

  expect(helper.turn(turnId)).toEqual({ turnId, status: 'completed' });
});

it('a helper that restarts keeps the work of a file nobody shows', async () => {
  const { helper, show, send } = crystal();
  const file = await show();
  const { turnId } = await send(file.doc.id);
  await file.leave();
  helper.frames.length = 0;

  helper.crash();
  await vi.waitFor(
    () => expect(helper.frames.at(-1)).toMatch(/^document-open/),
    { timeout: 5_000 },
  );
  helper.finishTurn(turnId, drawCard);

  expect(helper.turn(turnId)).toEqual({ turnId, status: 'completed' });
});

it('an agent whose file goes to the trash is stopped, not cut off', async () => {
  const { helper, agent, library, show, send } = crystal();
  const file = await show();
  const { turnId } = await send(file.doc.id);
  await file.leave();

  await agent.work!.stopFile(fileOf(library));

  expect(helper.turn(turnId)).toEqual({ turnId, status: 'cancelled' });
  expect(closes(helper)).toBe(1);
  expect(agent.work!.statuses.getSnapshot()(fileOf(library))).toBeUndefined();
});

it('signing out gives the files at work back', async () => {
  const { helper, show, send, dispose } = crystal();
  const file = await show();
  const { turnId } = await send(file.doc.id);
  await file.leave();

  await dispose();

  expect(closes(helper)).toBe(1);
  expect(helper.turn(turnId)).toMatchObject({ code: 'interrupted' });
});

it('work cut by quitting Crystal reads as paused until its file is opened', async () => {
  const first = crystal();
  const file = await first.show();
  const { turnId } = await first.send(file.doc.id);
  await vi.waitFor(() =>
    expect(
      first.agent.work!.statuses.getSnapshot()(fileOf(first.library)),
    ).toBe('working'),
  );
  await file.leave();
  appCloses(first.helper);
  await first.dispose();
  expect(first.helper.turn(turnId).status).toBe('running');
  first.helper.frames.length = 0;

  sessionStorage.clear(); // A new window, not a reload.
  const next = crystal(first.library, first.helper);
  const status = () =>
    next.agent.work!.statuses.getSnapshot()(fileOf(first.library));
  expect(status()).toBe('paused');
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(first.helper.frames).toEqual([]); // Nothing runs unasked.

  const again = await next.show();
  await next.agent.listSessions(again.doc.id);
  expect(status()).toBe('working');
  await again.leave();
  first.helper.finishTurn(turnId, drawCard);
  expect(first.helper.turn(turnId).status).toBe('completed');
});

it('a reloaded window takes back the work it was following', async () => {
  const first = crystal();
  const file = await first.show();
  const { turnId } = await first.send(file.doc.id);
  await vi.waitFor(() =>
    expect(
      first.agent.work!.statuses.getSnapshot()(fileOf(first.library)),
    ).toBe('working'),
  );
  await file.leave();
  // The page goes without a word to the helper; a clean close stands in for that here.
  appCloses(first.helper);
  await first.dispose();
  first.helper.frames.length = 0;

  const next = crystal(first.library, first.helper);
  const status = () =>
    next.agent.work!.statuses.getSnapshot()(fileOf(first.library));
  expect(status()).toBe('working');
  await vi.waitFor(() =>
    expect(first.helper.frames.at(-1)).toMatch(/^document-open/),
  );
  first.helper.finishTurn(turnId, drawCard);
  await vi.waitFor(() => expect(status()).toBe('done'), { timeout: 5_000 });
  expect(first.helper.turn(turnId).status).toBe('completed');
});
