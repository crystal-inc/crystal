/**
 * The pairing surface on a shell that CAN listen.
 *
 * Three things only this level can show:
 *
 * 1. CRY-163's headline criterion, walked against the SHIPPED `CanvasSyncPanel`
 *    — a designer pairs, sees status, pauses, resumes and unpairs. Every other
 *    canvas-sync suite drives the bridge directly; this one presses the buttons.
 * 2. A cut computed ten minutes into a session has to reach the panel by
 *    itself. Refreshing on button presses is the same as not reporting it —
 *    nothing prompts a designer to press Refresh.
 * 3. A failed `start()` must not leave a live writer behind. Building the
 *    bridge restores every stored pairing and subscribes each one to its page,
 *    so dropping the reference on failure leaves a session writing into the
 *    document that nobody holds — and each retry adds another.
 *
 * Only the socket and the far-side document are faked; the panel, the hook, the
 * bridge, the session, the reconciler and the `WorkspaceDoc` are all real.
 */

import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canvasSyncRecordsFor, type WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { pairingRecordKey, STORED_PAIRING_VERSION } from '@repo/canvas-sync/record';
import type { LocalBridgeHostV1 } from '@/platform';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { CanvasSyncPanel } from '@/features/canvas-sync';
import { renderWithDoc } from '@test/_test-utils';
import { fakeLocalBridge, type FakeLocalBridge } from './_fakeLocalBridge';
import { fakeCanvasClient, type FakeCanvasClient } from './_fakeCanvasClient';

/** The shell capability under test, swapped per case. */
const shell = vi.hoisted(() => ({ localBridge: undefined as LocalBridgeHostV1 | undefined }));

vi.mock('@/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/platform')>();
  return {
    ...actual,
    getClientHost: () => ({ ...actual.getClientHost(), localBridge: shell.localBridge }),
  };
});

/** The pairing a stored record describes, before any client has come back. */
const storedPairing = (pageId: string) => ({
  version: STORED_PAIRING_VERSION,
  documentPageId: pageId,
  target: 'figma',
  pageKey: 'client-page',
  pageName: 'Cover',
  paused: false,
  documentChangedAt: 1,
  clientOfSync: {},
  documentOfSync: {},
  nodes: {},
});

describe('canvas sync on a shell that can listen', () => {
  let bridge: FakeLocalBridge;

  beforeEach(() => {
    bridge = fakeLocalBridge();
  });

  afterEach(() => {
    cleanup();
    shell.localBridge = undefined;
    useActivePageStore.setState({ activePageId: null });
  });

  /**
   * Bind this document's page as the one a pairing would use.
   *
   * The `setup` seam runs before the first render, which is when the hook reads
   * the active page — a pairing arriving with none is refused as `NoDocumentPage`.
   */
  const bindActivePage = (doc: WorkspaceDoc): void => {
    useActivePageStore.setState({ activePageId: doc.getPages()[0]!.id });
  };

  const client = (
    nodes: Parameters<typeof fakeCanvasClient>[0]['nodes'],
    fileUrl?: string,
  ): FakeCanvasClient =>
    fakeCanvasClient({
      bridge,
      connectionId: 'c1',
      fileKey: 'client-file',
      fileName: 'Cover',
      ...(fileUrl === undefined ? {} : { fileUrl }),
      pageKey: 'client-page',
      pageName: 'Cover',
      nodes,
    });

  /**
   * A Crystal document that already holds work, so a rebuild has something to
   * take away.
   *
   * The whole gate turns on the consequence rather than on the mode, so the
   * only way to reach the question is to give this document something to lose.
   */
  const bindActivePageWithWork = (doc: WorkspaceDoc): void => {
    bindActivePage(doc);
    doc.getPages()[0]!.sceneGraph.addNode(
      createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }),
    );
  };

  it('asks before it rebuilds this document, and does nothing until somebody answers', async () => {
    // The defect this whole ticket is about, walked through the SHIPPED panel:
    // the direction of a first pairing used to be chosen entirely in the other
    // tool while this surface said nothing and asked nothing.
    //
    // Only the socket and the far side are faked. The panel, the hook, the
    // bridge, the session, the planner, the reconciler and the `WorkspaceDoc`
    // are all real, so what is asserted here is what a person would see.
    shell.localBridge = bridge.host;
    const { user, doc } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePageWithWork });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));

    const other = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await other.pair('client');
    await bridge.settle();

    // Asked, not done. The question names the file, says what it would cost,
    // and offers the alternative — and nothing has been written.
    expect(await screen.findByText(/would remove content from this document/)).toBeTruthy();
    // Said for the mode that was ASKED for and again beside each alternative,
    // because a person choosing between them needs both costed.
    expect(screen.getAllByText(/this document holds 1 element on 1 page/).length).toBeGreaterThan(1);
    expect(screen.getAllByText(/1 element and 1 page are REMOVED/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /^Merge — keep both/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Do not pair' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unpair' })).toBeNull();
    expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(1);

    // Merging instead: nothing here is deleted, and the other file's element
    // arrives on a page of its own.
    await user.click(screen.getByRole('button', { name: /^Merge — keep both/ }));
    await bridge.settle();

    await screen.findByRole('button', { name: 'Unpair' });
    expect(screen.queryByText(/would remove content from this document/)).toBeNull();
    expect(doc.getPages()).toHaveLength(2);
    const names = doc
      .getPages()
      .flatMap((page) => [...page.sceneGraph.getAllNodes().values()].map((node) => node.name));
    expect(names.sort()).toEqual(['Hero', 'Rectangle']);
  });

  it('leaves both files alone when the person here says no', async () => {
    shell.localBridge = bridge.host;
    const { user, doc } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePageWithWork });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));

    const other = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await other.pair('client');
    await bridge.settle();
    await screen.findByRole('button', { name: 'Do not pair' });

    await user.click(screen.getByRole('button', { name: 'Do not pair' }));
    await bridge.settle();

    // Nothing was created when the question was asked, so refusing is not an
    // undo: both documents are exactly as they were, and unpaired.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Do not pair' })).toBeNull());
    expect(screen.getByText('Nothing paired yet.')).toBeTruthy();
    expect(doc.getPages()).toHaveLength(1);
    expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(1);
  });

  it('cannot rebuild the paired file on a press here alone, and says so', async () => {
    // The mirror of the case above, and the one that was missing. The person in
    // the other tool asked for THEIR file to win; this panel offers every mode,
    // so pressing the opposite would rebuild a file this person cannot see,
    // belonging to somebody who asked for the other direction and was never
    // asked about this one.
    shell.localBridge = bridge.host;
    const { user, doc } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePageWithWork });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));

    const other = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await other.pair('client');
    await bridge.settle();
    await screen.findByRole('button', { name: 'Do not pair' });

    // The button says what it will do. A press whose effect is nothing must not
    // look like the press that destroys a file.
    const ask = screen.getByRole('button', { name: 'Ask — Rebuild the paired file from this document' });
    await user.click(ask);
    await bridge.settle();

    // Nothing happened, and the person is told rather than left guessing.
    const said = await screen.findByRole('alert');
    expect(said.textContent).toContain('Not applied');
    expect(said.textContent).toContain('only somebody there can agree to it');
    expect(other.lastRefusal()).toBe('AdoptionNeedsClientConsent');

    // The question is still standing, so every other answer still works — which
    // is what makes refusing this one bearable rather than a dead end.
    expect(screen.getByRole('button', { name: 'Do not pair' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unpair' })).toBeNull();
    expect(doc.getPages()).toHaveLength(1);
    expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(1);

    // And it is still an ordinary question: merging from here pairs as usual.
    await user.click(screen.getByRole('button', { name: /^Merge — keep both/ }));
    await bridge.settle();
    await screen.findByRole('button', { name: 'Unpair' });
  });

  it('does not ask when the mode takes nothing away, and says what the merge did', async () => {
    // A merge removes nothing by construction, so it never asks — and it is
    // still REPORTED, because a pairing that moved a file's worth of content
    // and said only "paired" is the never-silent rule failing at its loudest
    // moment.
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePageWithWork });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));

    const other = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await other.pair('merge');
    await bridge.settle();

    await screen.findByRole('button', { name: 'Unpair' });
    expect(screen.queryByText(/would remove content from this document/)).toBeNull();
    expect(screen.getByText(/this document holds 1 element on 1 page; 1 element and 1 page arrive; nothing is removed\./)).toBeTruthy();
    expect(screen.getByText(/Nothing arriving in this document lands on top of what is already there/)).toBeTruthy();
  });

  it('offers a way back to the paired file, and SAYS WHY when it knows none', async () => {
    // Opening the paired file is a press. The button is offered only when the
    // pairing actually knows where that file is — a client says so only when its
    // host will tell it — because a button that opens nothing is worse than
    // none.
    //
    // But the absence has to be spoken. On the build this plugin will actually
    // ship as, Figma will not tell it which file it is in, so the control was
    // simply not there and a designer had no way to tell that from Crystal
    // having lost the address.
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));

    const silent = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await silent.pair();
    await bridge.settle();
    await screen.findByRole('button', { name: 'Unpair' });
    expect(screen.queryByRole('button', { name: /^Open/ })).toBeNull();
    expect(screen.getByText(/the plugin never told Crystal where it lives/)).toBeTruthy();
    expect(screen.getByText(/published to the Figma Community cannot say/)).toBeTruthy();

    // The same client, now able to say where its file lives.
    const located = client(
      { 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } },
      'https://www.figma.com/design/aBcD1234efGH/Cover',
    );
    await located.pair();
    await bridge.settle();

    expect(await screen.findByRole('button', { name: 'Open Cover in Figma' })).toBeTruthy();
  });

  it('lets a file that has been paired before back in, on one press and no code', async () => {
    // THE ticket, through the shipped panel. The client carries no file address
    // — which is the public Figma Community build, the only one this will ship
    // as — so nothing it says could ever prove which file it is. What decides is
    // a person here pressing a button, and the question names the file first.
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));

    const other = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await other.pair();
    await bridge.settle();
    await screen.findByRole('button', { name: 'Unpair' });

    // The plugin is closed and reopened: it still holds its token, so it asks
    // rather than pairing again.
    bridge.disconnect('c1');
    expect(await other.askIfReconnectable()).toBe(true);
    await other.reconnect();
    await bridge.settle();

    // Crystal names what it would bind, and has bound nothing. The SOCKET is
    // back — a client returning on a stored token is reconnected by the
    // transport before it says a word — so the status has to say what is
    // actually true of the pairing rather than reporting the socket.
    expect(await screen.findByText(/has been paired with .* before and wants to reconnect/)).toBeTruthy();
    expect(screen.getByText(/waiting to be let back in — nothing is crossing in either direction/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Let Cover back in' }));
    await bridge.settle();

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Let Cover back in' })).toBeNull());
    expect(screen.getByText(/Cover — 1 element across 1 page in sync, (connected|in sync as of)/)).toBeTruthy();
    // It RETURNED rather than pairing again, so nothing could have been rebuilt.
    expect(other.sentKinds.filter((kind) => kind === 'file.pair')).toHaveLength(1);
  });

  it('turns a returning file away when somebody here says not now', async () => {
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));

    const other = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await other.pair();
    await bridge.settle();
    await screen.findByRole('button', { name: 'Unpair' });

    bridge.disconnect('c1');
    await other.reconnect();
    await bridge.settle();
    await screen.findByRole('button', { name: 'Not now' });

    await user.click(screen.getByRole('button', { name: 'Not now' }));
    await bridge.settle();

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull());
    // Nothing was bound, and the client was told why rather than left waiting.
    expect(other.lastRefusal()).toBe('ReturnDeclined');
    // And the client cannot take the other door instead: a `file.pair` on a
    // connection that presented a stored token is refused, so a decline is
    // worth something.
    await other.pair();
    await bridge.settle();
    expect(other.lastRefusal()).toBe('NotReconnectable');
  });

  it('lets a designer pair, see status, pause, resume and unpair', async () => {
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });

    // START — the panel offers the one control, and swaps to the paired ones.
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));
    await screen.findByRole('button', { name: 'Stop' });
    expect(screen.getByText('Nothing paired yet.')).toBeTruthy();

    // THE CODE a designer reads out of Crystal and types into the other tool.
    await user.click(screen.getByRole('button', { name: 'Show pairing code' }));
    expect(await screen.findByText('CODE1')).toBeTruthy();

    // PAIR from the other side. Nothing here presses Refresh.
    const other = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await other.pair();
    await bridge.settle();
    expect(await screen.findByText(/Cover — 1 element across 1 page in sync/)).toBeTruthy();

    // PAUSE — and the status says what a pause means, not just that it happened.
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(await screen.findByText(/nothing is crossing in either direction/)).toBeTruthy();

    // RESUME — back to a live pairing.
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() =>
      expect(screen.queryByText(/nothing is crossing in either direction/)).toBeNull(),
    );
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();

    // UNPAIR — the two pages are deliberately independent again.
    await user.click(screen.getByRole('button', { name: 'Unpair' }));
    expect(await screen.findByText('Nothing paired yet.')).toBeTruthy();
  });

  it('shows an element cut mid-session without anyone pressing Refresh', async () => {
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });

    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));
    const other = client({ 'fig-1': { kind: 'rect', index: 0, properties: { name: 'Hero' } } });
    await other.pair();
    await bridge.settle();
    expect(screen.queryByText(/Not carried:/)).toBeNull();

    // Ten minutes later: something the registry has no way to create appears on
    // the paired page. Nothing here presses Refresh, and nothing asks the hook
    // for anything — the panel has to be told.
    await other.create('fig-2', { kind: 'polygon', index: 1, properties: { name: 'Star' } });
    await bridge.settle();

    // Named with the ELEMENT and the REASON, which is what the fidelity rule
    // asks for; a count would say nothing a designer could act on.
    //
    // The reason is a sentence rather than a registry capability id. This used
    // to assert `node.create.polygon`, which is what the panel really did put on
    // screen — and that was the leak CRY-184 is about: the same wording reaches
    // the Figma plugin's panel, which ships to a public listing where the reader
    // has never heard of this project and review is explicit that a plugin must
    // not talk to end users through developer error messages. `describeVerdict`
    // now says the fact without the identifier; the identifier stays on the
    // verdict, which is where a developer reads it.
    const cut = await screen.findByText(/Not carried: Star/);
    expect(cut.textContent).toContain('this pairing has no way to carry it');
    expect(cut.textContent).not.toContain('node.create.polygon');
  });

  it('carries a frame whose blend mode it cannot read, its child with it, and says what it left out', async () => {
    // The reported failure, end to end: refusing ONE value used to drop the frame,
    // and the frame took its child. A page of one frame and one rectangle synced
    // NOTHING and the panel said so twice.
    //
    // The value in the original report was `PASS_THROUGH`, figma's DEFAULT blend
    // on every frame and group, which is why the failure hit every real document.
    // CRY-168 stopped refusing that one — it reads as `normal` on both the sync
    // path and the `.fig` importer — so this drives a value that IS still refused,
    // rather than asserting on a message nothing produces any more.
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });

    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));
    const other = client({
      'fig-1': { kind: 'frame', index: 0, properties: { name: 'Frame 1' } },
      'fig-2': { kind: 'rect', parentKey: 'fig-1', index: 0, properties: { name: 'Rectangle 1' } },
    });
    other.refuseValue('fig-1', 'blendMode', 'figma blend mode "LINEAR_BURN" has no neutral reading');
    await other.pair();
    await bridge.settle();

    // BOTH elements crossed.
    expect(await screen.findByText(/Cover — 2 elements across 1 page in sync/)).toBeTruthy();
    expect(screen.queryByText(/Not carried:/)).toBeNull();

    // And the one value that did not is named, against the element it was on.
    const carried = await screen.findByText(/Carried without blendMode: Frame 1/);
    expect(carried.textContent).toContain('LINEAR_BURN');
  });

  it('says one loss once, however many frames have it, and stops when the element goes', async () => {
    // One refused value on a real page is not an exception — a document built from
    // one styled component refuses the same value on every instance of it. A line
    // each would bury the pairing's own status and hide a genuinely unusual loss
    // among the noise.
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });

    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));
    const other = client(
      Object.fromEntries(
        Array.from({ length: 5 }, (_, at) => [
          `fig-${at}`,
          { kind: 'frame', index: at, properties: { name: `Frame ${at}` } },
        ]),
      ),
    );
    const detail = 'figma blend mode "LINEAR_BURN" has no neutral reading';
    for (let at = 0; at < 5; at += 1) other.refuseValue(`fig-${at}`, 'blendMode', detail);
    await other.pair();
    await bridge.settle();

    const line = await screen.findByText(/Carried without blendMode/);
    expect(line.textContent).toContain('Frame 0, Frame 1, Frame 2 and 2 more');
    expect(screen.getAllByText(/Carried without blendMode/)).toHaveLength(1);

    // Delete one. Its refusal must go with it, all the way to the panel, or a
    // designer is told about an element they removed. This half is Crystal's:
    // that the shipped Figma client stops reporting it — a deletion costs no
    // read, so nothing else would take the entry away — is pinned against the
    // client's source in `@repo/canvas-sync`'s artifact test.
    await other.destroy('fig-4');
    await bridge.settle();

    await waitFor(() =>
      expect(screen.getByText(/Carried without blendMode/).textContent).toContain(
        'Frame 0, Frame 1, Frame 2 and 1 more',
      ),
    );
  });

  it('says the pairing window was attacked, instead of leaving a dead code on screen', async () => {
    // The gate caps how many times the pairing code may be guessed and cancels
    // it at the cap. The shell has announced every one of those cancellations
    // since the cap was built — and nothing listened, all the way to here.
    //
    // What that cost is exactly what this test walks: a designer holding a code
    // that had silently stopped working, with the panel still promising it was
    // good for two minutes.
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));

    await user.click(screen.getByRole('button', { name: 'Show pairing code' }));
    expect(await screen.findByText('CODE1')).toBeTruthy();
    expect(screen.getByText(/Valid for 120 seconds/)).toBeTruthy();

    // Something on this machine spends the window's guesses. Nobody paired,
    // nothing connected, and the designer did nothing — which is precisely why
    // the panel is the only place this can be said.
    bridge.burnPairing({ codesBurned: 1, guesses: 5 });

    // TOLD. Named as an attack rather than as a failure, and unprompted.
    const alarm = await screen.findByRole('alert');
    expect(alarm.textContent).toContain('Pairing code cancelled');
    expect(alarm.textContent).toContain('something on this machine was guessing at it');
    // The counts, so "cancelled" is a thing that happened rather than an
    // abstraction.
    expect(alarm.textContent).toContain('5 wrong guesses');
    // The sentence the ticket turns on: a code that quietly expires and a code
    // cancelled under attack both end as a code that does not work, and only one
    // of them is worth being alarmed by.
    expect(alarm.textContent).toContain('not your code running out of time');
    // And somewhere to go, which is what stops an alarm being one more thing
    // that cannot be acted on.
    expect(alarm.textContent).toContain('Show a new pairing code');

    // The dead code is GONE, with the promise that went under it. Leaving it up
    // would have the panel still making the claim this whole ticket is about.
    expect(screen.queryByText('CODE1')).toBeNull();
    expect(screen.queryByText(/Valid for 120 seconds/)).toBeNull();

    // Pairing still works: a new code replaces the alarm, so the person is not
    // left in a state they have to restart the bridge to escape.
    await user.click(screen.getByRole('button', { name: 'Show pairing code' }));
    expect(await screen.findByText('CODE2')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());

    // And a second burn says so again. The recurrence is the signal the notice
    // itself tells them to watch for, so it must not be a one-shot.
    bridge.burnPairing({ codesBurned: 1, guesses: 5 });
    expect((await screen.findByRole('alert')).textContent).toContain('Pairing code cancelled');
    expect(screen.queryByText('CODE2')).toBeNull();
  });

  it('tells nobody once the bridge has been stopped', async () => {
    // Stopping is how a person under this attack ends it — the notice's own last
    // sentence says so. An alarm that arrived after the bridge was stopped would
    // be reporting on a gate that no longer exists, and would tell them the one
    // action they were offered had not worked.
    shell.localBridge = bridge.host;
    const { user } = await renderWithDoc(<CanvasSyncPanel />, { setup: bindActivePage });
    await user.click(screen.getByRole('button', { name: 'Start canvas sync' }));
    await user.click(screen.getByRole('button', { name: 'Show pairing code' }));
    await screen.findByText('CODE1');

    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await screen.findByRole('button', { name: 'Start canvas sync' });

    bridge.burnPairing({ codesBurned: 1, guesses: 5 });

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('leaves no writer behind when start fails, however many times it is retried', async () => {
    shell.localBridge = {
      start: async () => {
        throw new Error('port 8787 is already in use');
      },
      stop: async () => undefined,
      issuePairingCode: async () => ({ code: 'X', expiresInMs: 1 }),
      send: async () => undefined,
      onOpen: () => () => undefined,
      onFrame: () => () => undefined,
      onClose: () => () => undefined,
      onPairingBurned: () => () => undefined,
    };

    let pageId = '';
    const { doc, user } = await renderWithDoc(<CanvasSyncPanel />, {
      setup: (opened) => {
        pageId = opened.getPages()[0]!.id;
        bindActivePage(opened);
        // A pairing already in the document, so building the bridge restores it
        // and subscribes it to this page — which is what makes the orphan
        // possible at all.
        canvasSyncRecordsFor(opened).write(pairingRecordKey(pageId, 'figma'), storedPairing(pageId));
      },
    });

    const start = screen.getByRole('button', { name: 'Start canvas sync' });
    await user.click(start);
    expect((await screen.findByRole('alert')).textContent).toContain('already in use');
    await user.click(start);

    const before = JSON.stringify([...canvasSyncRecordsFor(doc).read()]);
    // A person goes on drawing. A session left alive would hear it through the
    // scene-graph observer it registered, and answer by persisting — through a
    // writer nobody holds a reference to.
    await doc.atomic('Draw', () => {
      doc.getPage(pageId)!.sceneGraph.addNode({
        id: 'drawn-1',
        type: 'rect',
        name: 'Drawn',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        },
      });
    });
    await bridge.settle();

    expect(JSON.stringify([...canvasSyncRecordsFor(doc).read()])).toBe(before);
  });
});
