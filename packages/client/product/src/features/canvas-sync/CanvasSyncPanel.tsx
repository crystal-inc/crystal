/**
 * The pairing surface: start the bridge, show the code, and say — for each
 * pairing — whether anything is actually crossing right now.
 *
 * On a shell without a local bridge it reports the typed unavailability instead
 * of offering controls, which is the same choice the ACP chat path makes: a
 * feature that cannot work here is explained, never hidden and never presented
 * as broken.
 *
 * The status line is deliberately three separate facts rather than one word.
 * "Connected" says a socket is open; "paused" says a person stopped the flow;
 * "N not sent yet" says the two files differ. A single green light would be true
 * of a pairing that is connected, paused, and twelve edits behind.
 */

import {
  describeCut,
  describeUnreadableGroup,
  describeWriteRefusal,
  groupUnreadableValues,
} from '@repo/canvas-sync/protocol';
import { describeTarget } from '@repo/canvas-sync/record';
import type { CanvasSyncPairingStatus } from '@repo/canvas-sync/session';
import { devTrace } from '@repo/shared';
import { Button } from '@repo/ui-kit/buttons/Button';
import { openPairedFile } from './openPairedFile';
import { useCanvasSync } from './useCanvasSync';

/** What is happening to this pairing right now, in the order it matters. */
function pairingStatus(pairing: CanvasSyncPairingStatus): string {
  if (pairing.paused) return 'paused — nothing is crossing in either direction';
  if (!pairing.connected) return 'disconnected — waiting for the other tool';
  if (pairing.unsynchronizedNodes > 0) {
    return `${pairing.unsynchronizedNodes} element${pairing.unsynchronizedNodes === 1 ? '' : 's'} not sent yet`;
  }
  return pairing.synchronizedAt === null
    ? 'connected'
    : `in sync as of ${new Date(pairing.synchronizedAt).toLocaleTimeString()}`;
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
                        {pairing.mappedPages === 1 ? '' : 's'} in sync, {pairingStatus(pairing)}
                      </div>
                      <div className='flex gap-2'>
                        {/*
                          Getting back to the other side is one press. It is
                          offered only when the pairing actually knows where that
                          file is — a client only says so when its host will tell
                          it — because a button that opens nothing is worse than
                          no button, and worse than a slower one.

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
                      {pairing.cutProperties.length > 0 && (
                        <p className='opacity-70'>
                          Not carried on any element:{' '}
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
                            <li key={refusal.nodeKey}>{describeWriteRefusal(refusal)}</li>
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
