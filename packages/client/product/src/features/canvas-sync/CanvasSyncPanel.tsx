/**
 * The pairing surface: start the bridge, show the code, and say — for each
 * pairing — whether anything is actually crossing right now.
 *
 * On a shell without a local bridge it reports the typed unavailability instead
 * of offering controls, which is the same choice the ACP chat path makes: a
 * feature that cannot work here is explained, never hidden and never presented
 * as broken.
 *
 * It also carries the one thing here that is not about a pairing at all: a
 * pairing window cancelled because something was guessing at the code. That
 * arrives while nobody is looking, from an application the designer cannot see,
 * and its only other symptom is a code that stopped working — so the panel is
 * the only place it can be said.
 *
 * The status line is deliberately three separate facts rather than one word.
 * "Connected" says a socket is open; "paused" says a person stopped the flow;
 * "N not sent yet" says the two files differ. A single green light would be true
 * of a pairing that is connected, paused, and twelve edits behind.
 */

import {
  describeAdoptionChoice,
  describeAdoptionMode,
  describeAdoptionOverlap,
  describeAdoptionSide,
  describeArrivingPages,
  describeCut,
  describeUnreadableGroup,
  describeWriteRefusal,
  groupUnreadableValues,
} from '@repo/canvas-sync/protocol';
import { describeMissingFileLink, describeTarget } from '@repo/canvas-sync/record';
import { needsClientConsent, type AdoptionPlan } from '@repo/canvas-sync/reconcile';
import type {
  CanvasSyncPairingStatus,
  CanvasSyncProposal,
  CanvasSyncReturnRequest,
} from '@repo/canvas-sync/session';
import { devTrace } from '@repo/shared';
import { Button } from '@repo/ui-kit/buttons/Button';
import { openPairedFile } from './openPairedFile';
import { useCanvasSync } from './useCanvasSync';

/** What is happening to this pairing right now, in the order it matters. */
function pairingStatus(pairing: CanvasSyncPairingStatus): string {
  // FIRST, because while it holds nothing else here is the whole truth: the
  // socket may well be open — a client that returns on a stored token is
  // reconnected by the transport before it says a word — and yet nothing is
  // crossing, because nobody has said this file may be back. Reporting
  // "connected" there would contradict the question standing directly above it.
  //
  // Read off the pairing rather than worked out here from the standing
  // questions, which is what this used to do. That derivation was a second
  // opinion about a rule `@repo/canvas-sync` already owns, and it was narrower
  // than the rule: a question only exists once the client has ASKED, while the
  // carry stops the moment the socket returns. So a client that came back and
  // said nothing was described as "in sync" while nothing could cross it. The
  // session answers, and this reports the answer.
  if (pairing.awaitingPress) return 'waiting to be let back in — nothing is crossing in either direction';
  // Second, and it stays second: a pairing that is BOTH is stopped by the press
  // whatever the pause says, so resuming it would change the sentence above to
  // one that is no longer true. Which is exactly why the press has to be able
  // to speak here at all — pressing Resume on an unconfirmed socket carries
  // nothing, and a panel that fell back to "connected" would report a press
  // that did nothing as a press that worked.
  if (pairing.paused) return 'paused — nothing is crossing in either direction';
  if (!pairing.connected) return 'disconnected — waiting for the other tool';
  if (pairing.unsynchronizedNodes > 0) {
    return `${pairing.unsynchronizedNodes} element${pairing.unsynchronizedNodes === 1 ? '' : 's'} not sent yet`;
  }
  return pairing.synchronizedAt === null
    ? 'connected'
    : `in sync as of ${new Date(pairing.synchronizedAt).toLocaleTimeString()}`;
}

/**
 * One mode, as a person here reads it: what it does to each side, and where
 * arriving content lands.
 *
 * Both sides on every mode, because the asymmetry is the point — somebody
 * pressing a button here decides what happens to a file they cannot see. Worded
 * by `@repo/canvas-sync`, like every other sentence on this panel, so the plugin
 * and this cannot come to describe one decision in two ways.
 */
function AdoptionSummary({ plan }: { plan: AdoptionPlan }) {
  const lines = [
    describeAdoptionSide(plan, 'document', 'document'),
    describeAdoptionSide(plan, 'client', 'document'),
    describeArrivingPages(plan, 'document'),
    describeAdoptionOverlap(plan, 'document', 'document'),
  ].filter((line): line is string => line !== null);
  return (
    <ul className='opacity-70'>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * A first pairing that would take content away from THIS document, and has not.
 *
 * The whole of what this ticket was about. Until it existed the direction of a
 * first pairing was chosen entirely in the other tool while this panel said
 * nothing and asked nothing — so the person reading the pairing code out of
 * Crystal had no way to know their document was about to be rebuilt.
 *
 * Every mode is offered, not only the one that was asked for, because a person
 * told "this removes 214 elements" needs somewhere to go that is not "cancel".
 * Merging is that somewhere, it is listed first, and it deletes nothing.
 */
function AdoptionProposal({
  proposal,
  decide,
}: {
  proposal: CanvasSyncProposal;
  decide: (proposalId: string, mode: (typeof proposal.plans)[number]['mode'] | null) => void;
}) {
  const requested = proposal.plans.find((plan) => plan.mode === proposal.requested);
  return (
    <li>
      <p>
        <strong>{proposal.fileName}</strong> in {describeTarget(proposal.target)} wants to pair with{' '}
        {proposal.documentName}, and what it asked for would remove content from this document.
        Nothing has been changed yet.
      </p>
      {requested !== undefined && (
        <>
          <p>It asked for: {describeAdoptionMode(requested.mode, 'document')}.</p>
          <AdoptionSummary plan={requested} />
        </>
      )}
      {/*
        Why the last press did nothing. It stays beside the question rather than
        replacing it, because nothing was written and every other answer here
        still means what it did — including the one that deletes nothing.

        `role='alert'` because it appears in response to a press and is the only
        thing on screen saying that press had no effect.
      */}
      {proposal.refusal !== null && <p role='alert'>{proposal.refusal}</p>}
      <p className='opacity-70'>Choose how the two should meet:</p>
      <ul>
        {proposal.plans.map((plan) => (
          <li key={plan.mode}>
            {/*
              A mode that would rebuild the OTHER file is not this panel's to
              confirm — the person whose work goes is over there — so pressing
              it asks them. The label says so, because the one press whose
              effect is nothing would otherwise look exactly like the one press
              that destroys a file.

              Asked of `@repo/canvas-sync` rather than decided here, and by the
              same predicate the session refuses on: a panel that worked this
              out for itself would eventually work it out differently from the
              gate, and the difference would show up as a button that lies.
            */}
            <Button onClick={() => decide(proposal.proposalId, plan.mode)}>
              {describeAdoptionChoice(plan.mode, 'document', needsClientConsent(plan, proposal.requested))}
            </Button>
            <AdoptionSummary plan={plan} />
          </li>
        ))}
      </ul>
      {/*
        Its own answer rather than the absence of one. Closing the panel would
        leave the other tool waiting on a person who has gone, and a question
        that can only be answered yes is not a question.
      */}
      <Button onClick={() => decide(proposal.proposalId, null)}>Do not pair</Button>
    </li>
  );
}

/**
 * A file asking to come back to a pairing it has been in before.
 *
 * The press this whole exchange turns on. It replaced an automatic bind that
 * could only be trusted where the client could PROVE which file it was — which
 * needs a Figma capability the public Community build cannot have, so the
 * shortcut was off everywhere it would actually ship. A person answering is not
 * a fact a caller supplies, so it is both a tightening and something that works
 * on every build.
 *
 * It names the file and the document, because a yes/no about an unnamed thing is
 * not a decision anybody can take.
 */
function ReturnRequest({
  request,
  decide,
}: {
  request: CanvasSyncReturnRequest;
  decide: (requestId: string, allow: boolean) => void;
}) {
  return (
    <li>
      <p>
        <strong>{request.fileName}</strong> in {describeTarget(request.target)} has been paired with{' '}
        {request.documentName} before and wants to reconnect. Nothing is being carried until you
        allow it, and nothing will be rebuilt on either side.
      </p>
      {/*
        Why the last press did nothing. It stays beside the question rather than
        replacing it, exactly as an adoption refusal does — nothing was bound, so
        the other answer still means what it did.
      */}
      {request.refusal !== null && <p role='alert'>{request.refusal}</p>}
      <div className='flex gap-2'>
        <Button onClick={() => decide(request.requestId, true)}>Let {request.fileName} back in</Button>
        {/*
          Its own answer rather than the absence of one. Closing the panel would
          leave the other tool waiting on somebody who has gone.
        */}
        <Button onClick={() => decide(request.requestId, false)}>Not now</Button>
      </div>
    </li>
  );
}

export function CanvasSyncPanel() {
  const sync = useCanvasSync();

  if (sync.unavailable !== null) {
    return (
      <div className='p-4 text-sm opacity-70' role='status'>
        {sync.unavailable.detail}
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-3 p-4 text-sm'>
      <p className='opacity-70'>
        Pair this document with a file in another design tool. Every page carries, in both
        directions. The code is single use and expires shortly after it is shown.
      </p>

      {sync.port === null ? (
        <Button onClick={() => void sync.start()}>Start canvas sync</Button>
      ) : (
        <>
          <div className='flex gap-2'>
            <Button onClick={() => void sync.requestPairingCode()}>Show pairing code</Button>
            <Button onClick={() => void sync.stop()}>Stop</Button>
          </div>
          {sync.pairingCode !== null && (
            <div>
              <div className='font-mono text-2xl tracking-[0.2em]'>{sync.pairingCode.code}</div>
              <div className='opacity-60'>
                Valid for {Math.round(sync.pairingCode.expiresInMs / 1000)} seconds.
              </div>
            </div>
          )}
          {/*
            WHERE THE CODE WAS, because it is the answer to the question the
            code's absence raises — and because the shell burns every live code,
            so the two can never be on screen together.

            `role='alert'` rather than `status`: it arrives unprompted, in
            response to nothing the person did, and it is the only thing on this
            panel reporting that somebody is attacking them. Everything else here
            reports on work; this reports on an attempt to reach it.

            The three sentences are kept apart rather than run together. The
            first is the alarm, the second is what stops it being confused with a
            code that simply ran out of time, and the third is the only one that
            can be acted on — a person who reads nothing else should still find
            "show a new code" without hunting for it.
          */}
          {sync.pairingBurn !== null && (
            <div role='alert'>
              <p>
                <strong>{sync.pairingBurn.headline}</strong>
              </p>
              <p className='opacity-70'>{sync.pairingBurn.detail}</p>
              <p className='opacity-70'>{sync.pairingBurn.next}</p>
            </div>
          )}
          {/*
            FIRST, above the pairing list and above everything else, because
            while one of these is standing there is a client waiting on somebody
            here and a file that will be rebuilt if they say yes. It is also the
            one thing on this panel that is not a status: everything else
            reports, and this asks.
          */}
          {sync.proposals.length > 0 && (
            <section aria-label='Pairing needs confirmation'>
              <ul>
                {sync.proposals.map((proposal) => (
                  <AdoptionProposal
                    key={proposal.proposalId}
                    proposal={proposal}
                    decide={(proposalId, mode) => {
                      void sync.decideAdoption(proposalId, mode).catch((cause: unknown) => {
                        devTrace('canvas-sync.decide-failed', () => ({ proposalId, cause: String(cause) }));
                      });
                    }}
                  />
                ))}
              </ul>
            </section>
          )}
          {/*
            Beside the adoption questions and below them, because the two are
            not equally urgent: one decides whether a document is rebuilt, and
            this decides whether a file that was already paired gets back in.
            Both are questions rather than statuses, which is why they sit above
            the pairing list.
          */}
          {sync.returnRequests.length > 0 && (
            <section aria-label='File waiting to reconnect'>
              <ul>
                {sync.returnRequests.map((request) => (
                  <ReturnRequest
                    key={request.requestId}
                    request={request}
                    decide={(requestId, allow) => {
                      void sync.decideReturn(requestId, allow).catch((cause: unknown) => {
                        devTrace('canvas-sync.return-failed', () => ({ requestId, cause: String(cause) }));
                      });
                    }}
                  />
                ))}
              </ul>
            </section>
          )}
          <div>
            <Button onClick={sync.refresh}>Refresh status</Button>
            {sync.pairings.length === 0 ? (
              <p className='opacity-60'>Nothing paired yet.</p>
            ) : (
              <ul>
                {sync.pairings.map((pairing) => {
                  // Identical losses said ONCE. On a real page a refused blend
                  // mode is not an exception — a frame's default is one — and a
                  // line per element would bury the pairing's own status.
                  const unreadable = groupUnreadableValues(pairing.unreadableValues);
                  // Named here so the button below is guarded by the same value
                  // it uses. `pairing.fileLink` narrowed in the JSX would need an
                  // assertion to be read again inside the handler.
                  const link = pairing.fileLink;
                  return (
                    <li key={pairing.pairingId}>
                      <div>
                        {pairing.fileName} — {pairing.mappedNodes} element
                        {pairing.mappedNodes === 1 ? '' : 's'} across {pairing.mappedPages} page
                        {pairing.mappedPages === 1 ? '' : 's'} in sync,{' '}
                        {pairingStatus(pairing)}
                      </div>
                      <div className='flex gap-2'>
                        {/*
                          Getting back to the other side is one press. It is
                          offered only when the pairing actually knows where that
                          file is — a client only says so when its host will tell
                          it — because a button that opens nothing is worse than
                          no button, and worse than a slower one.

                          But an ABSENCE has to be spoken, which is what the
                          branch below is for. This used to be a bare
                          `link !== null &&`, so on the build this plugin will
                          actually ship as — the public Figma Community one,
                          which Figma will not tell which file it is in — the
                          control was simply not there, and a designer had no way
                          to tell that from Crystal having lost the address. The
                          sentence is `@repo/canvas-sync`'s, because the reason
                          is a fact about the destination rather than about this
                          panel.

                          The desktop application is tried first and the browser
                          is the fallback rather than the consolation; the order
                          and both URLs come from `@repo/canvas-sync`, which is
                          also the only thing that ever decided what they are.
                        */}
                        {link !== null && (
                          <Button
                            onClick={() => {
                              // Traced rather than left bare. `openPairedFile`
                              // does not throw, but `window.open` can — and the
                              // one press whose failure would be invisible is
                              // the one that hands off to another application.
                              void openPairedFile(link).catch((cause: unknown) => {
                                devTrace('canvas-sync.open-failed', () => ({
                                  target: link.target,
                                  cause: String(cause),
                                }));
                              });
                            }}
                          >
                            {/*
                              A name a person reads, not the host-profile
                              identifier the pairing is keyed by. The two are
                              `figma` and `Figma`, and only one of them belongs
                              in a sentence.
                            */}
                            Open {pairing.fileName} in {describeTarget(pairing.target)}
                          </Button>
                        )}
                        {link === null && (
                          <p className='opacity-60'>{describeMissingFileLink(pairing.target)}</p>
                        )}
                        {/*
                          Pausing is how a designer experiments in one tool without
                          polluting the other; unpairing is how they let the two
                          files diverge for good. Both are deliberate, so both are
                          a button rather than something that happens to them.
                        */}
                        {pairing.paused ? (
                          <Button onClick={() => void sync.resume(pairing.pairingId)}>Resume</Button>
                        ) : (
                          <Button onClick={() => sync.pause(pairing.pairingId)}>Pause</Button>
                        )}
                        <Button onClick={() => sync.unpair(pairing.pairingId)}>Unpair</Button>
                      </div>
                      {/*
                        What sync cannot carry is CUT, and the designer is told
                        which page or element and why. Silence here would look
                        exactly like a file that came across whole.
                      */}
                      {pairing.rejected.length > 0 && (
                        <ul className='opacity-70'>
                          {pairing.rejected.map((cut) => (
                            <li key={cut.nodeKey}>
                              {/*
                                A PAGE and an element are in ONE list, because a
                                designer asking what did not cross should have
                                one place to look — and a page cut comes first,
                                because it explains every element cut under it.

                                Worded by `@repo/canvas-sync`, like every other
                                loss on this panel, so the two surfaces cannot
                                come to describe one cut in two ways.
                              */}
                              {describeCut(cut)}
                            </li>
                          ))}
                        </ul>
                      )}
                      {/*
                        What the first pass DID when the two files met — what
                        arrived here, what arrived there, and whether any of it
                        landed on top of what was already here. Kept after the
                        pairing rather than shown once and lost, because it is
                        the answer to "where did all this come from", which is
                        asked minutes later rather than at the moment it happens.
                      */}
                      {pairing.adoption !== null && <AdoptionSummary plan={pairing.adoption} />}
                      {pairing.cutProperties.length > 0 && (
                        <p className='opacity-70'>
                          Not carried by this pairing:{' '}
                          {pairing.cutProperties.map((cut) => cut.property).join(', ')}.
                        </p>
                      )}
                      {/*
                        Its own list, beside the other two and not folded into
                        either, because it is a third fact. These elements DID
                        cross, so calling them "not carried" would be false; and
                        the property crosses on nearly every other element, so
                        folding it into the pairing-wide line above would say no
                        element carries its blend mode when almost all of them do.

                        The wording is `@repo/canvas-sync`'s, shared with the
                        plugin's own status line, so the two surfaces cannot come
                        to describe one loss in two ways.
                      */}
                      {unreadable.length > 0 && (
                        <ul className='opacity-70'>
                          {unreadable.map((group) => (
                            <li key={`${group.property}:${group.detail}`}>{describeUnreadableGroup(group)}</li>
                          ))}
                        </ul>
                      )}
                      {pairing.pendingClientOperations.length > 0 && (
                        <p className='opacity-70'>
                          {pairing.pendingClientOperations.length} change
                          {pairing.pendingClientOperations.length === 1 ? '' : 's'} the paired file has
                          not accepted yet.
                        </p>
                      )}
                      {/*
                        A fourth fact, and the one whose absence made a dead
                        direction look like a healthy one. The three lists above
                        answer "what cannot cross"; this answers "what crossed,
                        was asked for, and could not be applied over there" — in
                        the other tool's OWN words, because it is the only place
                        that knows which value it could not write.

                        Without it the count above is all a designer gets, and
                        "one change not accepted yet" reads as a delay rather
                        than as a refusal that will never clear on its own.

                        Worded by `@repo/canvas-sync`, shared with the plugin's
                        own status line, for the same reason the unreadable list
                        above is: one refusal described two ways on two surfaces
                        is its own kind of silence.
                      */}
                      {pairing.writeRefusals.length > 0 && (
                        <ul className='opacity-70'>
                          {pairing.writeRefusals.map((refusal) => (
                            <li key={refusal.nodeKey}>{describeWriteRefusal(refusal, 'document')}</li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      {sync.error !== null && <p role='alert'>{sync.error}</p>}
    </div>
  );
}
