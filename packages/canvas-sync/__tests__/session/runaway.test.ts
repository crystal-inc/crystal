/**
 * A client that keeps answering and never actually makes the thing.
 *
 * The loop the duplication guard prevents, driven deliberately. Its failure mode
 * is what makes this ticket urgent rather than tidy: CRY-173 mutation-tested the
 * guard away and got `JavaScript heap out of memory`, not a duplicate node and a
 * red assertion. A guard whose only failure is an exhausted machine tells whoever
 * hits it nothing at all, and in a real file the same loop is a page filling with
 * copies of one element until something gives.
 *
 * So the repetition is bounded, and reaching the bound is a CUT: the element is
 * named, the reason travels with it, and both surfaces say so. The bound answers
 * an OPERATIONAL question — has this loop run more times than any correct
 * settlement could need? — and is deliberately not a second opinion about
 * whether the element could cross, which the capability boundary owns.
 *
 * The client here is faithful to the protocol and dishonest about its file: it
 * names the write it answers, reports its whole file as the wire requires, and
 * that file never contains what it was asked to build. Nothing else is faked.
 */

import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@crystal/universal-plugin';
import {
  clientMessage,
  encodeFrame,
  type FileWriteBody,
  type HostMessage,
  type ObservedPage,
} from '../../src/protocol';
import { createMemorySyncRecordStore } from '../../src/record';
import { createCanvasSyncSession, type CanvasSyncPairingStatus } from '../../src/session/canvasSyncSession';
import { MAX_CREATE_ATTEMPTS } from '../../src/session/outstandingWrites';
import { lastWrite } from './_acknowledge';
import { documentNode, fakeDocument, type FakeDocument } from './_fakeDocument';

const CLIENT_PAGE = 'client-page-1';
const ONE_PAGE: readonly ObservedPage[] = [{ pageKey: CLIENT_PAGE, name: 'Cover', index: 0 }];
/** Generous enough that a loop which never ends is a failure, not a timeout. */
const ROUNDS = MAX_CREATE_ATTEMPTS + 5;

function stubborn(document: FakeDocument) {
  const pushed: HostMessage[] = [];
  /** The pages the client actually holds — it starts with its own, and may make more. */
  const heldPages: { pageKey: string; name: string; index: number }[] = [...ONE_PAGE];
  const sync = createCanvasSyncSession({
    document: document.port,
    host: { name: 'Crystal', version: '0.0.0' },
    registry: CAPABILITIES,
    capabilityHost: 'crystal',
    records: createMemorySyncRecordStore(),
    now: () => 100,
    send: (_connectionId, message) => pushed.push(message),
  });
  sync.open('c1', 'token-1');

  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  const writes = (): FileWriteBody[] =>
    pushed.flatMap((message) => (message.kind === 'file.write' ? [message.body] : []));

  const pair = async (): Promise<void> => {
    await sync.receive(
      'c1',
      encodeFrame(
        clientMessage('session.hello', 'h', {
          client: { name: 'probe', version: '1.0.0', capabilityHost: 'figma' },
        }),
      ),
    );
    // `merge` so neither side is rebuilt: this document's content is asked for
    // on the client, which is the direction the loop runs in, and no
    // confirmation stands between the pairing and the first write.
    const replies = await sync.receive(
      'c1',
      encodeFrame(
        clientMessage('file.pair', 'p', {
          fileKey: 'client-file',
          fileName: 'Cover',
          adopt: 'merge',
          pages: [...heldPages],
          nodes: [],
          dropped: [],
        }),
      ),
    );
    pushed.push(...replies);
    await settle();
  };

  /**
   * The client says it did as it was asked, and reports a file that says
   * otherwise.
   *
   * Faithful on the wire — it names the write it is answering, which is what
   * discharges the host's wait — and, for NODES, empty in fact, which is what
   * makes the next pass derive the same creation again.
   *
   * `pages` is what separates the two loops. A client that makes the pages it is
   * asked for and never the elements exercises the node bound; one that makes
   * neither never gets past the page, so the page bound is what fires and the
   * elements on it are cut with it. Both are real, and each needs the other out
   * of the way to be seen at all.
   */
  const answer = async (
    { pages = true, claimNodes = false }: { pages?: boolean; claimNodes?: boolean } = {},
  ): Promise<void> => {
    const write = lastWrite(pushed);
    const asked = pages
      ? (write?.body.pages ?? []).flatMap((operation) =>
          operation.kind === 'create-page' ? [{ ref: operation.ref, name: operation.name }] : [],
        )
      : [];
    for (const page of asked) {
      heldPages.push({ pageKey: `built-${page.ref}`, name: page.name, index: heldPages.length });
    }
    const replies = await sync.receive(
      'c1',
      encodeFrame(
        clientMessage('file.written', 'w', {
          fileKey: 'client-file',
          ...(write === undefined ? {} : { writeId: write.id }),
          observedAt: 200,
          applied: 0,
          created: claimNodes
            ? (write?.body.operations ?? []).flatMap((operation) =>
                operation.kind === 'create'
                  ? [{ ref: operation.ref, nodeKey: `claimed-${operation.ref}` }]
                  : [],
              )
            : [],
          createdPages: asked.map(({ ref }) => ({ ref, pageKey: `built-${ref}` })),
          rejected: [],
          rejectedPages: [],
          pages: [...heldPages],
          nodes: [],
          dropped: [],
        }),
      ),
    );
    pushed.push(...replies);
    await settle();
  };

  const pairing = (): CanvasSyncPairingStatus => sync.pairings()[0]!;

  return { sync, pushed, writes, settle, pair, answer, pairing };
}

describe('an element the client keeps failing to make', () => {
  it('does not believe a claimed creation absent from the reported file', async () => {
    const harness = stubborn(fakeDocument([documentNode('doc-a', { properties: { name: 'Hero' } })]));
    await harness.pair();
    for (let round = 0; round < ROUNDS; round += 1) await harness.answer({ claimNodes: true });

    const asked = harness
      .writes()
      .flatMap((body) => body.operations)
      .filter((operation) => operation.kind === 'create').length;
    expect(asked).toBe(MAX_CREATE_ATTEMPTS);
    expect(harness.pairing().rejected.find((entry) => entry.name === 'Hero')?.reason).toBe(
      'CreateAbandoned',
    );
  });

  it('is asked for a bounded number of times, and then named rather than asked again', async () => {
    const harness = stubborn(fakeDocument([documentNode('doc-a', { properties: { name: 'Hero' } })]));
    await harness.pair();
    for (let round = 0; round < ROUNDS; round += 1) await harness.answer();

    const asked = harness
      .writes()
      .flatMap((body) => body.operations)
      .filter((operation) => operation.kind === 'create').length;
    // Exactly the bound. Unbounded is the defect; asking fewer times than the
    // bound allows would mean the bound is not what stopped it.
    expect(asked).toBe(MAX_CREATE_ATTEMPTS);

    // And it is a CUT, in a designer's words, against the element it happened to.
    const cut = harness.pairing().rejected.find((entry) => entry.name === 'Hero');
    expect(cut?.reason).toBe('CreateAbandoned');
    expect(cut?.kind).toBe('rect');
    expect(cut?.detail).toContain(`${MAX_CREATE_ATTEMPTS} times`);
  });

  it('goes quiet once it has stopped asking', async () => {
    const harness = stubborn(fakeDocument([documentNode('doc-a', { properties: { name: 'Hero' } })]));
    await harness.pair();
    for (let round = 0; round < ROUNDS; round += 1) await harness.answer();
    const settled = harness.writes().length;

    await harness.answer();
    await harness.answer();

    expect(harness.writes().length).toBe(settled);
  });

  it('gives up on a PAGE the same way, and cuts what was on it BY NAME', async () => {
    // A page is the largest thing this feature can drop, so abandoning one is
    // not allowed to leave its content in silence: the elements on it would
    // otherwise be derived every pass and dropped at translation for want of a
    // page key that is never going to arrive. The page goes to the reconciler's
    // `unavailablePages` door, which is what names them.
    const document = fakeDocument([]);
    document.addPage('doc-explorations', 'Explorations');
    document.add(documentNode('doc-one', { pageId: 'doc-explorations', properties: { name: 'One' } }));
    const harness = stubborn(document);
    await harness.pair();
    for (let round = 0; round < ROUNDS; round += 1) await harness.answer({ pages: false });

    const cuts = harness.pairing().rejected;
    const page = cuts.find((entry) => entry.name === 'Explorations');
    expect(page?.kind).toBe('page');
    expect(page?.reason).toBe('UnavailablePage');
    expect(page?.detail).toContain(`${MAX_CREATE_ATTEMPTS} times`);
    // The element that was on it, named in its own right — not left to be
    // inferred from a page that stopped being mentioned.
    const element = cuts.find((entry) => entry.name === 'One');
    expect(element?.reason).toBe('UnavailablePage');
  });

  it('says the same thing on both surfaces', async () => {
    // The cut reaches the client on the reply to its own frame, so the panel a
    // designer is looking at while they are in the other tool says it too. Two
    // renderings of one loss are two accounts of what a pairing lost.
    const harness = stubborn(fakeDocument([documentNode('doc-a', { properties: { name: 'Hero' } })]));
    await harness.pair();
    for (let round = 0; round < ROUNDS; round += 1) await harness.answer();

    const told = harness.pushed
      .flatMap((message) => (message.kind === 'file.applied' ? message.body.rejected : []))
      .find((entry) => entry.name === 'Hero');
    expect(told?.reason).toBe('CreateAbandoned');
  });
});
