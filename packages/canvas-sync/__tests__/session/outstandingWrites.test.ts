/**
 * What a pairing has asked for and not yet heard about — as plain data.
 *
 * Every rule here is a rule about FRAMES, and the point of testing them apart
 * from the session is that each one can be stated at its hardest: two writes
 * outstanding at once, an answer to the second arriving with the first still
 * open, an answer naming a frame nobody sent, an answer naming nothing at all.
 * Driving those through a socket would need a client that misbehaves in four
 * different ways; here they are four literals.
 */

import { describe, expect, it } from 'vitest';
import {
  answerWrite,
  awaitingNode,
  awaitingPage,
  awaitWrite,
  createOutstandingWrites,
  exhausted,
  forgetOutstanding,
  MAX_CREATE_ATTEMPTS,
  MAX_OUTSTANDING_WRITES,
  noteCreated,
} from '../../src/session/outstandingWrites';

describe('a write that has gone out and not come back', () => {
  it('is waited on, per node and per page', () => {
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', ['sk-node'], ['sk-page']);

    expect(awaitingNode(state, 'sk-node')).toBe(true);
    expect(awaitingPage(state, 'sk-page')).toBe(true);
    // The two spaces are separate questions and a key belongs to one of them.
    expect(awaitingPage(state, 'sk-node')).toBe(false);
    expect(awaitingNode(state, 'sk-page')).toBe(false);
  });

  it('is discharged by the answer that names it', () => {
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', ['sk-node'], ['sk-page']);
    answerWrite(state, 'host-1');

    expect(awaitingNode(state, 'sk-node')).toBe(false);
    expect(awaitingPage(state, 'sk-page')).toBe(false);
  });

  it('is NOT discharged by an answer that names some other frame', () => {
    // A frame this pairing is not waiting on discharges nothing. The wait is
    // what stops a creation being asked for twice, so releasing it on the
    // strength of a name we do not recognise is the defect, not the safe side.
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', ['sk-node'], []);
    answerWrite(state, 'host-9');

    expect(awaitingNode(state, 'sk-node')).toBe(true);
  });

  it('is discharged by the answer to a LATER write, because it was never coming', () => {
    // The rule that keeps a lost frame temporary, and the whole of criterion 4.
    // The socket is ordered and the client answers each write with one report,
    // so a frame still outstanding when a later one is answered was declined or
    // never arrived — `applyWrite` returns without reporting when the frame
    // names a file it is not paired with. Waiting on it after that is how the
    // page half used to suppress a create for the life of the pairing.
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', [], ['sk-lost-page']);
    awaitWrite(state, 'host-2', ['sk-node'], []);
    answerWrite(state, 'host-2');

    expect(awaitingPage(state, 'sk-lost-page')).toBe(false);
    expect(awaitingNode(state, 'sk-node')).toBe(false);
  });

  it('leaves a LATER write outstanding when an earlier one is answered', () => {
    // The direction that must not be symmetric. `handleWritten` used to clear
    // the node half wholesale, so a second write outstanding was discharged by
    // the answer to the first — the opposite failure from the page half's, and
    // the tell that neither was tied to a frame.
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', ['sk-first'], []);
    awaitWrite(state, 'host-2', ['sk-second'], []);
    answerWrite(state, 'host-1');

    expect(awaitingNode(state, 'sk-first')).toBe(false);
    expect(awaitingNode(state, 'sk-second')).toBe(true);
  });

  it('discharges the OLDEST when the answer does not say which write it answers', () => {
    // A client built before the field says nothing, and the stated reading of
    // silence is one ordered socket, one report per write.
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', ['sk-first'], []);
    awaitWrite(state, 'host-2', ['sk-second'], []);
    answerWrite(state, undefined);

    expect(awaitingNode(state, 'sk-first')).toBe(false);
    expect(awaitingNode(state, 'sk-second')).toBe(true);
  });

  it('records nothing for a frame that asked for no creations', () => {
    // An ordinary frame of updates is not something to wait on: it names no
    // creation, so there is nothing a second pass could ask for twice.
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', [], []);
    answerWrite(state, undefined);

    expect(state.frames).toEqual([]);
  });
});

describe('the bound on outstanding writes', () => {
  it('keeps the wait from growing without limit, reaping the oldest', () => {
    const state = createOutstandingWrites();
    for (let frame = 1; frame <= MAX_OUTSTANDING_WRITES + 3; frame += 1) {
      awaitWrite(state, `host-${frame}`, [`sk-${frame}`], []);
    }

    expect(state.frames).toHaveLength(MAX_OUTSTANDING_WRITES);
    expect(state.nodes.size).toBe(MAX_OUTSTANDING_WRITES);
    // The three oldest are gone — presumed lost, which is the same reaping a
    // later answer would have done, taken early.
    expect(awaitingNode(state, 'sk-1')).toBe(false);
    expect(awaitingNode(state, 'sk-3')).toBe(false);
    expect(awaitingNode(state, 'sk-4')).toBe(true);
  });
});

describe('the bound on repeated asking', () => {
  it('is not reached by a creation that lands', () => {
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', ['sk-node'], []);
    noteCreated(state, 'sk-node');

    expect(exhausted(state, 'sk-node')).toBe(false);
    expect(state.attempts.has('sk-node')).toBe(false);
  });

  it('counts CONSECUTIVE attempts, so a success starts the count over', () => {
    // An element created, deleted by a person and created again is not a loop.
    // Without the reset this would be a lifetime quota, and a long-lived pairing
    // would eventually refuse to re-make something perfectly ordinary.
    const state = createOutstandingWrites();
    for (let attempt = 1; attempt < MAX_CREATE_ATTEMPTS; attempt += 1) {
      awaitWrite(state, `host-${attempt}`, ['sk-node'], []);
    }
    expect(exhausted(state, 'sk-node')).toBe(false);

    noteCreated(state, 'sk-node');
    awaitWrite(state, 'host-later', ['sk-node'], []);

    expect(state.attempts.get('sk-node')).toBe(1);
  });

  it('is reached when the same element has been asked for that many times', () => {
    const state = createOutstandingWrites();
    for (let attempt = 1; attempt <= MAX_CREATE_ATTEMPTS; attempt += 1) {
      awaitWrite(state, `host-${attempt}`, ['sk-node'], []);
    }

    expect(exhausted(state, 'sk-node')).toBe(true);
    // Only that element. A bound on one key is not an opinion about any other.
    expect(exhausted(state, 'sk-other')).toBe(false);
  });

  it('counts a PAGE the same way, in the same map', () => {
    // Page keys and node keys are minted from one counter, so no page key is
    // ever also a node key and one map is safe rather than lucky.
    const state = createOutstandingWrites();
    for (let attempt = 1; attempt <= MAX_CREATE_ATTEMPTS; attempt += 1) {
      awaitWrite(state, `host-${attempt}`, [], ['sk-page']);
    }

    expect(exhausted(state, 'sk-page')).toBe(true);
  });
});

describe('starting over', () => {
  it('forgets every wait and every count', () => {
    const state = createOutstandingWrites();
    awaitWrite(state, 'host-1', ['sk-node'], ['sk-page']);
    forgetOutstanding(state);

    expect(awaitingNode(state, 'sk-node')).toBe(false);
    expect(awaitingPage(state, 'sk-page')).toBe(false);
    expect(state.attempts.size).toBe(0);
    expect(state.frames).toEqual([]);
  });
});
