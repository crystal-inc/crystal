/**
 * The gate on a first pairing: what may happen without being asked, and what
 * may not.
 *
 * This is the suite that does NOT use `confirmPending`. Every other one presses
 * the button so it can get on with what it is about; this one is about the
 * button, so it reads `proposals()` and decides for itself.
 *
 * The rule under test is one sentence: a mode that would REMOVE CONTENT from
 * the open Crystal document does not happen because a client asked for it. It
 * happens because somebody here said yes, having been shown what it costs.
 */

import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '@glaze/universal-plugin';
import {
  clientMessage,
  encodeFrame,
  type HostMessage,
  type ObservedNode,
  type ObservedPage,
  type PageAdoption,
} from '../../src/protocol';
import { createMemorySyncRecordStore } from '../../src/record';
import { createCanvasSyncSession, type CanvasSyncProposal } from '../../src/session';
import { documentNode, fakeDocument, type FakeDocument } from './_fakeDocument';

const HOST = { name: 'Crystal', version: '0.0.0' } as const;
const CLIENT_PAGE = 'client-page-1';
const ONE_PAGE: readonly ObservedPage[] = [{ pageKey: CLIENT_PAGE, name: 'Page 1', index: 0 }];

const observed = (nodeKey: string, name = nodeKey): ObservedNode => ({
  nodeKey,
  pageKey: CLIENT_PAGE,
  kind: 'rect',
  parentKey: null,
  index: 0,
  properties: { name, x: 0, y: 0, width: 100, height: 100 },
});

/** A Crystal document holding work — which is the case this gate exists for. */
const withWork = (): FakeDocument =>
  fakeDocument([
    documentNode('doc-a', { properties: { name: 'Hero', x: 0, y: 0, width: 100, height: 100 } }),
    documentNode('doc-b', { index: 1, properties: { name: 'Badge', x: 400, y: 0, width: 50, height: 50 } }),
  ]);

function session(document: FakeDocument) {
  const pushed: HostMessage[] = [];
  const proposed: (readonly CanvasSyncProposal[])[] = [];
  const sync = createCanvasSyncSession({
    document: document.port,
    host: HOST,
    registry: CAPABILITIES,
    capabilityHost: 'glaze',
    records: createMemorySyncRecordStore(),
    now: () => 100,
    send: (_connectionId, message) => {
      pushed.push(message);
    },
    onAdoptionProposed: (next) => {
      proposed.push(next);
    },
  });
  sync.open('c1', 'token-1');
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  return { sync, document, pushed, proposed, settle };
}

type Harness = ReturnType<typeof session>;

const pair = async (
  harness: Harness,
  adopt: PageAdoption,
  nodes: readonly ObservedNode[] = [observed('fig-1')],
): Promise<readonly HostMessage[]> => {
  await harness.sync.receive(
    'c1',
    encodeFrame(clientMessage('session.hello', 'h', {
      client: { name: 'probe', version: '1.0.0', capabilityHost: 'figma' },
    })),
  );
  return harness.sync.receive(
    'c1',
    encodeFrame(clientMessage('file.pair', 'p', {
      fileKey: 'client-file',
      fileName: 'Cover',
      adopt,
      pages: ONE_PAGE,
      nodes,
      dropped: [],
    })),
  );
};

const names = (harness: Harness): string[] =>
  harness.document.port.read().nodes.map((node) => String(node.properties.name));

describe('a merge needs nobody permission, and takes nothing away', () => {
  it('pairs straight away and leaves everything this document held', async () => {
    const harness = session(withWork());
    const replies = await pair(harness, 'merge');

    expect(replies[0]?.kind).toBe('file.paired');
    expect(harness.sync.proposals()).toEqual([]);
    // Both of this document's elements are still here, and the client's has
    // arrived beside them.
    expect(names(harness).sort()).toEqual(['Badge', 'Hero', 'fig-1']);
  });

  it('says what it did, in the same plan the panel shows', async () => {
    const harness = session(withWork());
    const replies = await pair(harness, 'merge');
    const paired = replies.find((reply) => reply.kind === 'file.paired');

    expect(paired?.kind === 'file.paired' && paired.body.plan).toMatchObject({
      mode: 'merge',
      document: { holds: 2, arriving: 1, removed: 0, removedPages: 0, overlapping: 0 },
      client: { holds: 1, arriving: 2, removed: 0, removedPages: 0 },
    });
    // And the pairing keeps it, so the question "where did this come from" has
    // an answer minutes later rather than only at the moment it happened.
    expect(harness.sync.pairings()[0]?.adoption).toMatchObject({ mode: 'merge' });
  });

  it('lands the arriving element on the page that arrived with it', async () => {
    const harness = session(withWork());
    await pair(harness, 'merge');
    const read = harness.document.port.read();
    const arrived = read.nodes.find((node) => node.properties.name === 'fig-1');
    const own = read.nodes.find((node) => node.properties.name === 'Hero');
    expect(arrived?.pageId).not.toBe(own?.pageId);
    expect(read.pages).toHaveLength(2);
  });
});

describe('a rebuild of a document that holds work is put to a person here', () => {
  it('answers file.proposed, writes nothing, and creates no pairing', async () => {
    const harness = session(withWork());
    const replies = await pair(harness, 'client');

    expect(replies.map((reply) => reply.kind)).toEqual(['file.proposed']);
    expect(harness.sync.pairings()).toEqual([]);
    // Not one write, in either direction. Declining is therefore a deletion
    // from a Map rather than an undo of something half-made.
    expect(harness.document.commits).toEqual([]);
    expect(harness.pushed).toEqual([]);
    expect(names(harness).sort()).toEqual(['Badge', 'Hero']);
  });

  it('offers every mode with both sides costed, not only the one that was asked for', async () => {
    const harness = session(withWork());
    const [reply] = await pair(harness, 'client');

    expect(reply?.kind === 'file.proposed' && reply.body.requested).toBe('client');
    const plans = reply?.kind === 'file.proposed' ? reply.body.plans : [];
    expect(plans.map((plan) => plan.mode)).toEqual(['merge', 'client', 'document']);
    // The sentence a person needs — "a rebuild removes two elements, a merge
    // removes none" — is two numbers, and both are here.
    expect(plans.find((plan) => plan.mode === 'client')?.document.removed).toBe(2);
    expect(plans.find((plan) => plan.mode === 'merge')?.document.removed).toBe(0);
    expect(plans.find((plan) => plan.mode === 'document')?.client.removed).toBe(1);
  });

  it('pushes the question at the panel rather than waiting to be asked', async () => {
    const harness = session(withWork());
    await pair(harness, 'client');
    expect(harness.proposed.at(-1)).toHaveLength(1);
    expect(harness.proposed.at(-1)?.[0]).toMatchObject({
      requested: 'client',
      fileName: 'Cover',
      documentName: harness.document.port.file()?.name,
    });
  });

  it('does the rebuild when somebody here confirms it', async () => {
    const harness = session(withWork());
    await pair(harness, 'client');
    const proposal = harness.sync.proposals()[0]!;

    await harness.sync.decideAdoption(proposal.proposalId, proposal.requested);
    await harness.settle();

    expect(names(harness)).toEqual(['fig-1']);
    expect(harness.sync.pairings()).toHaveLength(1);
    expect(harness.sync.proposals()).toEqual([]);
    // The answer reaches the client under the ORIGINAL correlation id, because
    // the frame it answers was replied to with `file.proposed` when it arrived.
    const paired = harness.pushed.find((message) => message.kind === 'file.paired');
    expect(paired?.id).toBe('p');
  });

  it('merges instead when that is what the person chooses', async () => {
    const harness = session(withWork());
    await pair(harness, 'client');
    const proposal = harness.sync.proposals()[0]!;

    await harness.sync.decideAdoption(proposal.proposalId, 'merge');
    await harness.settle();

    expect(names(harness).sort()).toEqual(['Badge', 'Hero', 'fig-1']);
    expect(harness.sync.pairings()[0]?.adoption).toMatchObject({ mode: 'merge' });
  });

  it('changes nothing when the person says no, and tells the client why', async () => {
    const harness = session(withWork());
    await pair(harness, 'client');
    const proposal = harness.sync.proposals()[0]!;

    await harness.sync.decideAdoption(proposal.proposalId, null);
    await harness.settle();

    expect(harness.sync.pairings()).toEqual([]);
    expect(harness.sync.proposals()).toEqual([]);
    expect(names(harness).sort()).toEqual(['Badge', 'Hero']);
    expect(harness.document.commits).toEqual([]);
    const refusal = harness.pushed.find((message) => message.kind === 'session.error');
    expect(refusal?.kind === 'session.error' && refusal.body.code).toBe('AdoptionDeclined');
    expect(refusal?.id).toBe('p');
  });

  it('does nothing at all when an id nobody proposed is answered', async () => {
    const harness = session(withWork());
    await pair(harness, 'client');

    await harness.sync.decideAdoption('proposal-nonsense', 'merge');
    await harness.sync.decideAdoption('proposal-nonsense', null);

    // The real one is untouched, and no pairing appeared from nowhere.
    expect(harness.sync.proposals()).toHaveLength(1);
    expect(harness.sync.pairings()).toEqual([]);
  });

  it('forgets the question when the connection that asked it goes', async () => {
    const harness = session(withWork());
    await pair(harness, 'client');
    expect(harness.sync.proposals()).toHaveLength(1);

    harness.sync.close('c1');

    // Nobody to pair with and nobody to answer — and the client's state, which
    // is what the pairing would have been built from, is a snapshot of a file
    // that is no longer being watched.
    expect(harness.sync.proposals()).toEqual([]);
    expect(harness.proposed.at(-1)).toEqual([]);
  });

  it('leaves an EXISTING pairing untouched while the question stands, and if it is declined', async () => {
    // A different client file wants this document. That replaces the pairing —
    // but only once it actually happens, so a proposal that is refused must
    // leave the pairing it would have replaced exactly as it was.
    const harness = session(withWork());
    await pair(harness, 'merge');
    const before = harness.sync.pairings()[0];
    expect(before?.fileKey).toBe('client-file');

    await harness.sync.receive(
      'c1',
      encodeFrame(clientMessage('file.pair', 'p2', {
        fileKey: 'another-file',
        fileName: 'Someone else',
        adopt: 'client',
        pages: ONE_PAGE,
        nodes: [observed('other-1')],
        dropped: [],
      })),
    );
    expect(harness.sync.pairings()[0]?.fileKey).toBe('client-file');

    await harness.sync.decideAdoption(harness.sync.proposals()[0]!.proposalId, null);
    expect(harness.sync.pairings()[0]?.fileKey).toBe('client-file');
  });
});

describe('a rebuild that takes nothing away is not a question', () => {
  it('rebuilds an EMPTY document without asking, which is the ordinary case', async () => {
    // The whole reason the gate turns on the consequence rather than the mode.
    // A new Crystal document is one empty `Page 1`: that page IS replaced, and
    // no work is lost, so nobody is asked. A gate on pages would put a prompt
    // on the most ordinary pairing there is.
    const harness = session(fakeDocument([]));
    const replies = await pair(harness, 'client');

    expect(replies[0]?.kind).toBe('file.paired');
    expect(harness.sync.proposals()).toEqual([]);
    expect(names(harness)).toEqual(['fig-1']);
  });

  it('rebuilds the CLIENT without asking here, because the person there chose it', async () => {
    // `document` adoption removes content from the client's file, not from
    // this one — and the person who chose it is on that side, looking at it.
    // Asking somebody here to confirm a loss they are not taking would be a
    // prompt with no information in it.
    const harness = session(withWork());
    const replies = await pair(harness, 'document');

    expect(replies[0]?.kind).toBe('file.paired');
    expect(harness.sync.proposals()).toEqual([]);
    expect(names(harness).sort()).toEqual(['Badge', 'Hero']);
  });
});

describe('a RESUME is never a question, whatever the client puts on the frame', () => {
  it('does not propose when a pairing already exists, even asking for a rebuild', async () => {
    // Re-adopting a pairing that exists is catastrophic rather than merely
    // destructive, so the session refuses to treat the frame as a first
    // pairing at all — which means it never reaches the gate.
    const harness = session(withWork());
    await pair(harness, 'merge');
    const before = names(harness).sort();

    const replies = await pair(harness, 'client');

    expect(replies[0]?.kind).toBe('file.paired');
    expect(harness.sync.proposals()).toEqual([]);
    expect(names(harness).sort()).toEqual(before);
    // And a resume reports no plan, because it adopted nothing, rebuilt
    // nothing and merged nothing.
    const paired = replies[0];
    expect(paired?.kind === 'file.paired' && paired.body.plan).toBeNull();
  });
});
