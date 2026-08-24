/**
 * What the session does differently while a hand is still moving.
 *
 * Four rules, and each of them is a rule about what a preview is NOT: it is not
 * an agreement, so the baseline does not move; it is not a fact, so nothing is
 * written into the record; it is not a commit, so the far side is told to hold
 * off; and it is not something anybody else will finish, so a pairing that loses
 * its connection puts it back.
 */

import { describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '@crystal/universal-plugin';
import {
  clientMessage,
  encodeFrame,
  type FileWriteBody,
  type HostMessage,
  type ObservedNode,
  type ObservedPage,
  type PageAdoption,
  type SyncWritePhase,
} from '../../src/protocol';
import type { SyncPropertyBag } from '../../src/properties';
import { createMemorySyncRecordStore } from '../../src/record';
import { createCanvasSyncSession, type CanvasSyncPairingStatus } from '../../src/session/canvasSyncSession';
import { acknowledgeLastWrite } from './_acknowledge';
import { confirmPending } from './_confirmAdoption';
import { documentNode, fakeDocument, type FakeDocument } from './_fakeDocument';

const CLIENT_PAGE = 'client-page-1';
const ONE_PAGE: readonly ObservedPage[] = [{ pageKey: CLIENT_PAGE, name: 'Cover', index: 0 }];
/** Short enough that a test states the interval it means rather than waiting. */
const TICK_MS = 20;

const observed = (nodeKey: string, properties: SyncPropertyBag = {}): ObservedNode => ({
  nodeKey,
  pageKey: CLIENT_PAGE,
  kind: 'rect',
  parentKey: null,
  index: 0,
  properties: { name: nodeKey, x: 0, y: 0, ...properties },
});

function gesturing(
  document: FakeDocument = fakeDocument([]),
  adopt: PageAdoption = 'client',
) {
  const pushed: HostMessage[] = [];
  /**
   * Every frame the client would actually have received — pushed OR returned in
   * a reply.
   *
   * `pushed` alone is not that. A write produced while ANSWERING a pair request
   * rides back with the answer rather than being pushed ahead of it, so the
   * first write of a pairing never appears there — and a fake client reading
   * only `pushed` would answer a frame it had not been sent. `writes()` still
   * reads `pushed`, deliberately, because what it measures is unprompted traffic.
   */
  const received: HostMessage[] = [];
  const store = createMemorySyncRecordStore();
  // The COUNT is the fact, not the contents: a record is written under one key,
  // so a store that grew by nothing could still have been written to twice a
  // second for the length of a drag.
  const written: string[] = [];
  const records = {
    read: () => store.read(),
    write: (key: string, record: unknown) => {
      written.push(key);
      store.write(key, record);
    },
    forget: (key: string) => store.forget(key),
  };
  let clock = 1_000;
  const sync = createCanvasSyncSession({
    document: document.port,
    host: { name: 'Crystal', version: '0.0.0' },
    registry: CAPABILITIES,
    capabilityHost: 'crystal',
    records,
    now: () => (clock += 1),
    liveTickMs: TICK_MS,
    send: (_connectionId, message) => {
      pushed.push(message);
      received.push(message);
    },
  });
  sync.open('c1', 'token-1');

  const writes = (): FileWriteBody[] =>
    pushed.flatMap((message) => (message.kind === 'file.write' ? [message.body] : []));
  const phases = (): SyncWritePhase[] => writes().map((body) => body.phase);

  /** Let every queued pass finish, and every live tick that is due fire. */
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 10; turn += 1) {
      await vi.advanceTimersByTimeAsync(TICK_MS * 2);
      for (let micro = 0; micro < 20; micro += 1) await Promise.resolve();
    }
  };

  const pair = async (nodes: readonly ObservedNode[]): Promise<void> => {
    await sync.receive(
      'c1',
      encodeFrame(clientMessage('session.hello', 'h', {
        client: { name: 'probe', version: '1.0.0', capabilityHost: 'figma' },
      })),
    );
    const replies = await sync.receive(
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
    // A mode that would remove content from this document is held until
    // somebody here confirms it. Every case below is about what happens AFTER a
    // pairing exists, so the question is answered through the real
    // `decideAdoption` rather than avoided by choosing a gentler mode.
    received.push(...(await confirmPending(sync, replies, pushed)));
    await settle();
  };

  const report = async (nodes: readonly ObservedNode[], phase: SyncWritePhase): Promise<void> => {
    await sync.receive(
      'c1',
      encodeFrame(clientMessage('file.state', 's', {
        fileKey: 'client-file',
        pages: ONE_PAGE,
        observedAt: (clock += 1),
        phase,
        nodes,
        dropped: [],
      })),
    );
    await settle();
  };

  /**
   * The client builds what the last write asked for and says so, naming it.
   *
   * A creation the session has asked for and not heard about is not asked for
   * again, and the frame that answers is what discharges that wait — so an
   * element only has a counterpart on the far side once this has run. Every case
   * about what a DRAG carries needs one, because a drag of an element the client
   * has not confirmed making has nothing to send but the create already in
   * flight, which is a different rule from the one being measured.
   */
  const acknowledge = async (held: readonly ObservedNode[] = []): Promise<void> => {
    await acknowledgeLastWrite(sync, received, {
      pages: ONE_PAGE,
      nodes: held,
      observedAt: (clock += 1),
    });
    await settle();
  };

  const pairing = (): CanvasSyncPairingStatus => sync.pairings()[0]!;

  return { sync, document, written, pushed, writes, phases, settle, pair, report, acknowledge, pairing };
}

describe('a gesture the client is making', () => {
  it('applies its ticks as previews and its end as one settle', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing();
      await harness.pair([observed('fig-1')]);
      const before = harness.document.commits.length;

      await harness.report([observed('fig-1', { x: 40 })], 'live');
      await harness.report([observed('fig-1', { x: 80 })], 'live');
      await harness.report([observed('fig-1', { x: 120 })], 'settle');

      const applied = harness.document.commits.slice(before);
      expect(applied.map((commit) => commit.phase)).toEqual(['live', 'live', 'settle']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not bank a preview as an agreement', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing();
      await harness.pair([observed('fig-1')]);

      await harness.report([observed('fig-1', { x: 40 })], 'live');
      // The whole gesture, in ONE operation, derived from where the element was
      // before the first tick. If the baseline had moved with the preview the
      // settle would carry only the last leg — and the undo entry it produces on
      // the far side would take back only that.
      await harness.report([observed('fig-1', { x: 120 })], 'settle');

      const settled = harness.document.commits.filter((commit) => commit.phase === 'settle');
      const last = settled[settled.length - 1]!;
      expect(last.operations).toHaveLength(1);
      expect(last.operations[0]).toMatchObject({ kind: 'update', properties: { x: 120 } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes nothing into the record while a hand is moving', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing();
      await harness.pair([observed('fig-1')]);
      const before = harness.written.length;

      for (let tick = 1; tick <= 20; tick += 1) {
        await harness.report([observed('fig-1', { x: tick * 5 })], 'live');
      }

      // A document keeps its history. A record written twice a second for as
      // long as somebody is dragging would grow the file for a fact that is not
      // even true yet — the two sides have settled nothing.
      expect(harness.written.length).toBe(before);

      // And the record is still WRITABLE — the rule is about the phase, not
      // about having gone quiet. A settle that changes what the pairing carries
      // reaches the document exactly as it always did.
      await harness.report([observed('fig-1', { x: 120 }), observed('fig-2')], 'settle');
      expect(harness.written.length).toBeGreaterThan(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts a preview back when the connection dies mid-gesture', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing();
      await harness.pair([observed('fig-1')]);

      await harness.report([observed('fig-1', { x: 40 })], 'live');
      expect(harness.document.abandoned).toBe(0);

      // The socket goes away with the pointer still down. Nobody will ever say
      // where it stopped, and what the document is holding is not on its undo
      // stack — so it goes back rather than staying as a change with no author.
      harness.sync.close('c1');
      expect(harness.document.abandoned).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts a preview back when the pairing is paused', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing();
      await harness.pair([observed('fig-1')]);
      await harness.report([observed('fig-1', { x: 40 })], 'live');

      // A pause applies nothing, and that has to include the one change already
      // half applied — or the pause would carry the very edit it was pressed to
      // stop.
      harness.sync.pause(harness.pairing().pairingId);
      expect(harness.document.abandoned).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts a preview back when the pairing is ended', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing();
      await harness.pair([observed('fig-1')]);
      await harness.report([observed('fig-1', { x: 40 })], 'live');

      harness.sync.unpair(harness.pairing().pairingId);
      expect(harness.document.abandoned).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('has nothing to put back when no gesture was ever applied', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing();
      await harness.pair([observed('fig-1')]);
      await harness.report([observed('fig-1', { x: 40 })], 'settle');

      // The ordinary case, and the reason abandoning is asked about rather than
      // done unconditionally: a settled pairing has no preview, and a port told
      // to put one back on every disconnection would be told a hundred times a
      // session for nothing.
      harness.sync.close('c1');
      expect(harness.document.abandoned).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a gesture this document's own user is making", () => {
  it('carries it to the client at a rate, not once per pointer move', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing(
        fakeDocument([documentNode('doc-a', { properties: { name: 'Hero', x: 0, y: 0 } })]),
        'document',
      );
      await harness.pair([observed('fig-1')]);
      // The far side builds the element the pairing asked for, so the drag below
      // has something to update rather than a create still in flight.
      await harness.acknowledge();
      const before = harness.writes().length;

      // Thirty frames of a held pointer inside one tick interval. Without the
      // ticker each one would read the document as it is being drawn and answer
      // the answer to the previous read — write, acknowledge, read, write, as
      // fast as the socket goes.
      for (let frame = 1; frame <= 30; frame += 1) harness.document.drag('doc-a', { x: frame });
      await vi.advanceTimersByTimeAsync(TICK_MS);
      for (let micro = 0; micro < 20; micro += 1) await Promise.resolve();

      const sent = harness.writes().length - before;
      expect(sent).toBeGreaterThan(0);
      expect(sent).toBeLessThan(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends nothing at all when no gesture preceded the settle', async () => {
    vi.useFakeTimers();
    try {
      const harness = gesturing();
      await harness.pair([observed('fig-1')]);
      await harness.settle();
      const before = harness.writes().length;

      // An empty settle is for CLOSING a gesture and nothing else. A pairing
      // that sent one on every quiet document change would be chatter, and the
      // client would answer each with a write report.
      harness.document.endDrag();
      await harness.settle();

      expect(harness.writes()).toHaveLength(before);
    } finally {
      vi.useRealTimers();
    }
  });
});
