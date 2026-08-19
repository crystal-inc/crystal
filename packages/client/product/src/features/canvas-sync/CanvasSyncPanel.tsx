/**
 * The pairing surface: start the bridge, show the code, list what is paired.
 *
 * On a shell without a local bridge it says so and offers nothing, which is the
 * same choice the ACP chat path makes — a feature that cannot work here is
 * explained, never hidden and never presented as broken.
 */

import { Button } from '@repo/ui-kit/buttons/Button';
import { useCanvasSync } from './useCanvasSync';

export function CanvasSyncPanel() {
  const sync = useCanvasSync();

  if (!sync.available) {
    return (
      <div className='p-4 text-sm opacity-70'>
        Canvas sync connects to a design tool running on this machine, which the desktop app can do and
        the browser cannot. Open Crystal in the desktop app to use it.
      </div>
    );
  }

  return (
    <div className='flex flex-col gap-3 p-4 text-sm'>
      <p className='opacity-70'>
        Pair this page with a page in another design tool. The code is single use and expires shortly
        after it is shown.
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
                {sync.pairings.map((pairing) => (
                  <li key={pairing.sessionToken}>
                    <div>
                      {pairing.pageName} — {pairing.mappedNodes} in sync,{' '}
                      {pairing.connected ? 'connected' : 'disconnected'}
                    </div>
                    {/*
                      What sync cannot carry is CUT, and the designer is told
                      which element and why. Silence here would look exactly
                      like a page that came across whole.
                    */}
                    {pairing.rejected.length > 0 && (
                      <ul className='opacity-70'>
                        {pairing.rejected.map((cut) => (
                          <li key={cut.nodeKey}>
                            Not carried: {cut.name === '' ? cut.nodeKey : cut.name} ({cut.kind}) — {cut.detail}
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
                    {pairing.pendingClientOperations.length > 0 && (
                      <p className='opacity-70'>
                        {pairing.pendingClientOperations.length} change
                        {pairing.pendingClientOperations.length === 1 ? '' : 's'} the paired page has
                        not accepted yet.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {sync.error !== null && <p role='alert'>{sync.error}</p>}
    </div>
  );
}
